from io import SEEK_END
from pathlib import Path
import hashlib
import hmac
import json
import logging
import re
import shutil
from struct import Struct
import uuid
from datetime import datetime
from typing import Literal
from zipfile import BadZipFile, ZIP_DEFLATED, ZIP_STORED, ZipFile
from fastapi import APIRouter, Depends, File, Form, UploadFile, HTTPException, Query
from openpyxl import load_workbook
from sqlalchemy.orm import Session
from sqlalchemy import func, or_, select
from sqlalchemy.exc import OperationalError

from app import config
from app.database import get_db
from app.services import area_service
from app.services.dataset_lifecycle import DatasetBusy, dataset_operation, lifecycle_enabled
from app.services.province_catalog import province_regions_from_sql
from app.models import ForecastResult
from app.models import DiseaseCode, DiseaseKnowledge, ImportLog, MonthlyStatistic, PatientRecord, User
from app.security import get_current_user, require_permission
from app.services.notification_service import notify_import_completed, write_import_notifications
from app.services.import_service import (
    ImportConflict,
    import_disease_codes,
    import_parent_guide_file,
    import_patient_file,
    import_province_regions_file,
    preview_parent_guide_file,
    preview_province_regions_file,
)
from app.services.import_job_state import (
    finish_import_job,
    get_import_job_status,
    start_import_job,
)

router = APIRouter(
    prefix="/api/import",
    tags=["Import"],
    dependencies=[Depends(require_permission("feature.data_import"))],
)

# Thư mục upload riêng cho từng loại file
logger = logging.getLogger(__name__)
MAX_WORKBOOK_BYTES = 64 * 1024 * 1024
MAX_WORKBOOK_EXPANDED_BYTES = 128 * 1024 * 1024
MAX_WORKBOOK_PART_BYTES = 96 * 1024 * 1024
MAX_WORKBOOK_PARTS = 256
MAX_WORKBOOK_DIRECTORY_BYTES = 256 * 1024
ZIP_END_RECORD = Struct("<4s4H2LH")
WORKBOOK_EXPANSION_ERROR = "Tệp Excel vượt giới hạn kích thước hoặc số thành phần sau giải nén."
INVALID_WORKBOOK = "Không đọc được cấu trúc workbook Excel."
UNCHANGED_IMPORT = "Dữ liệu nhập trùng với dữ liệu hiện tại."
UPLOAD_DIR = Path("uploads")
PREDICT_CURRENT_DIR = UPLOAD_DIR / "predict_current"
DISEASE_CODES_DIR = UPLOAD_DIR / "disease_codes"
PARENT_GUIDE_DIR = UPLOAD_DIR / "parent_guide"
PROVINCE_REGIONS_DIR = UPLOAD_DIR / "province_regions"
PROVINCE_REGIONS_EXCEL_DIR = PROVINCE_REGIONS_DIR / "excel"
TEMP_UPLOAD_DIR = UPLOAD_DIR / "_tmp"
PREDICT_CURRENT_META = PREDICT_CURRENT_DIR / "latest_import.json"

UPLOAD_DIR.mkdir(exist_ok=True)
PREDICT_CURRENT_DIR.mkdir(exist_ok=True)
DISEASE_CODES_DIR.mkdir(exist_ok=True)
PARENT_GUIDE_DIR.mkdir(exist_ok=True)
PROVINCE_REGIONS_DIR.mkdir(exist_ok=True)
PROVINCE_REGIONS_EXCEL_DIR.mkdir(exist_ok=True)
TEMP_UPLOAD_DIR.mkdir(exist_ok=True)


def _last_import(db, data_type):
    return db.query(ImportLog).filter_by(data_type=data_type).order_by(ImportLog.id.desc()).first()


def _safe_upload_name(upload_file: UploadFile) -> str:
    return Path(upload_file.filename or "upload.xlsx").name


def _is_excel_upload(upload_file: UploadFile) -> bool:
    return _safe_upload_name(upload_file).lower().endswith(".xlsx")


def _validate_upload(file: UploadFile) -> None:
    if not _is_excel_upload(file):
        raise HTTPException(400, "Chỉ hỗ trợ file .xlsx.")
    size = file.size
    if size is None:
        size = file.file.seek(0, SEEK_END)
        file.file.seek(0)
    if size > MAX_WORKBOOK_BYTES:
        raise HTTPException(413, "Tệp Excel vượt giới hạn 64 MiB.")
    try:
        # Check the ZIP directory before ZipFile allocates one object per entry.
        tail_size = min(size, ZIP_END_RECORD.size + 65535)
        file.file.seek(size - tail_size)
        tail = file.file.read(tail_size)
        start = tail.rfind(b"PK\x05\x06")
        if start < 0 or len(tail) - start < ZIP_END_RECORD.size:
            raise BadZipFile
        _, disk, directory_disk, disk_parts, parts, directory_size, directory_offset, comment_size = (
            ZIP_END_RECORD.unpack_from(tail, start)
        )
        if parts > MAX_WORKBOOK_PARTS or directory_size > MAX_WORKBOOK_DIRECTORY_BYTES:
            raise HTTPException(413, WORKBOOK_EXPANSION_ERROR)
        if (disk or directory_disk or disk_parts != parts or tail[max(0, start - 20):start - 16] == b"PK\x06\x07"
                or directory_offset + directory_size != size - tail_size + start
                or start + ZIP_END_RECORD.size + comment_size != len(tail)):
            raise BadZipFile
        with ZipFile(file.file) as archive:
            entries = archive.infolist()
            if len(entries) != parts or len(entries) != len({entry.filename for entry in entries}):
                raise BadZipFile
            if any(entry.compress_type not in (ZIP_STORED, ZIP_DEFLATED) or entry.flag_bits & 1 for entry in entries):
                raise BadZipFile
            if (sum(entry.file_size for entry in entries) > MAX_WORKBOOK_EXPANDED_BYTES
                    or any(entry.file_size > MAX_WORKBOOK_PART_BYTES for entry in entries)):
                raise HTTPException(413, WORKBOOK_EXPANSION_ERROR)
    except BadZipFile:
        raise HTTPException(400, INVALID_WORKBOOK) from None
    finally:
        file.file.seek(0)


def save_file_temp(upload_file: UploadFile) -> Path:
    """Stage auxiliary workbooks only after checking for patient data."""
    upload_file.file.seek(0)
    try:
        workbook = load_workbook(upload_file.file, read_only=True, data_only=True)
        try:
            for sheet in workbook.worksheets:
                headers = next(sheet.iter_rows(max_row=1, values_only=True), ())
                names = {re.sub(r"[\s_.-]+", "_", str(header).strip().casefold()) for header in headers}
                if (
                    sheet.title.strip().casefold() in {"ds-benhnhan", "ds_benhnhan", "benhnhan"}
                    or names & {
                        "date_of_birth", "dateofbirth", "birth_date", "birthdate",
                        "dob", "patient_dob", "ngày_sinh", "ngay_sinh", "ngaysinh",
                    }
                ):
                    raise HTTPException(
                        status_code=400,
                        detail="Tệp danh mục phải tách riêng khỏi dữ liệu bệnh viện. Hãy bỏ trang bệnh nhân và cột ngày sinh.",
                    )
        finally:
            workbook.close()
    except HTTPException:
        raise
    except Exception:
        raise HTTPException(status_code=400, detail=INVALID_WORKBOOK) from None

    safe_name = _safe_upload_name(upload_file)
    suffix = Path(safe_name).suffix or ".upload"
    temp_path = TEMP_UPLOAD_DIR / f"{uuid.uuid4().hex}{suffix}"
    upload_file.file.seek(0)
    try:
        with open(temp_path, "wb") as f:
            shutil.copyfileobj(upload_file.file, f)
    except OSError:
        cleanup_temp_file(temp_path)
        raise
    return temp_path


def replace_single_file_from_path(source_path: Path, target_dir: Path, filename: str) -> str:
    """Thay file dang luu bang file da duoc validate/import thanh cong."""
    target_dir.mkdir(parents=True, exist_ok=True)
    target_path = target_dir / Path(filename).name
    staged_path = target_dir / f".{target_path.name}.{uuid.uuid4().hex}.tmp"
    try:
        shutil.copy2(source_path, staged_path)
        staged_path.replace(target_path)
    finally:
        if staged_path.exists():
            staged_path.unlink(missing_ok=True)

    for old_file in target_dir.iterdir():
        if old_file.is_file() and old_file != target_path:
            old_file.unlink()
    return str(target_path)


def record_predict_current_import(filename: str) -> None:
    """Ghi ten file DS-BenhNhan vua import, khong giu lai file Excel goc."""
    PREDICT_CURRENT_DIR.mkdir(parents=True, exist_ok=True)

    payload = {
        "uploaded_file": Path(filename).name,
        "imported_at": datetime.utcnow().isoformat(),
    }
    staged_path = PREDICT_CURRENT_DIR / f".{PREDICT_CURRENT_META.name}.{uuid.uuid4().hex}.tmp"
    staged_path.write_text(json.dumps(payload, ensure_ascii=False, indent=2), encoding="utf-8")
    staged_path.replace(PREDICT_CURRENT_META)


def read_predict_current_import_meta() -> dict:
    try:
        return json.loads(PREDICT_CURRENT_META.read_text(encoding="utf-8"))
    except Exception:
        return {}


def cleanup_temp_file(file_path: Path | None) -> None:
    if not file_path:
        return
    try:
        file_path.unlink(missing_ok=True)
    except Exception:
        pass


@router.get("/job-status")
def import_job_status(
    current_user: User = Depends(get_current_user),
):
    return get_import_job_status()


ImportKind = Literal["predict-current", "disease-codes", "parent-guide", "province-regions"]
IMPORT_NAMES = {
    "predict-current": ("patient", "DS-BenhNhan"),
    "disease-codes": ("disease-codes", "DS-MaBenh"),
    "parent-guide": ("parent-guide", "Hướng dẫn phụ huynh"),
    "province-regions": ("province-regions", "Phân miền tỉnh/thành"),
}


def _file_digest(file):
    file.seek(0)
    digest = hashlib.file_digest(file, "sha256").hexdigest()
    file.seek(0)
    return digest


def _preview_signature(db, kind, file, actor_id):
    revision = db.scalar(select(func.max(ImportLog.id)))
    forecast = db.scalar(select(func.max(ForecastResult.id)))
    versioned = lifecycle_enabled(db)
    region = None
    if not versioned:
        try:
            region = hashlib.sha256(area_service.PROVINCE_REGIONS_JSON.read_bytes()).hexdigest()
        except FileNotFoundError:
            pass
    message = json.dumps([kind, actor_id, _safe_upload_name(file), _file_digest(file.file),
                          revision, forecast, region, versioned], separators=(",", ":"))
    return hmac.new(config.SECRET_KEY.encode(), message.encode(), "sha256").hexdigest()


def _run_import(db, file, kind, username, *, inspect_only, before_commit=None):
    name = _safe_upload_name(file)
    options = {"before_commit": before_commit} if before_commit is not None else {}
    if kind == "predict-current":
        return import_patient_file(db=db, file_path=file.file, data_type="predict_current",
                                   source_file=name, imported_by=username, inspect_only=inspect_only, **options)
    temp_path = save_file_temp(file)
    try:
        if kind == "disease-codes":
            result = import_disease_codes(db, str(temp_path), source_file=name, imported_by=username,
                                          inspect_only=inspect_only, **options)
            archive = DISEASE_CODES_DIR
        elif kind == "parent-guide":
            result = import_parent_guide_file(db, str(temp_path), name, username, inspect_only=inspect_only, **options)
            if inspect_only:
                result = {**preview_parent_guide_file(str(temp_path)), **result}
            archive = PARENT_GUIDE_DIR
        else:
            result = import_province_regions_file(db, str(temp_path), name,
                str(area_service.PROVINCE_REGIONS_JSON), username, inspect_only=inspect_only, **options)
            if inspect_only:
                result = {**preview_province_regions_file(str(temp_path)), **result}
            archive = PROVINCE_REGIONS_EXCEL_DIR
        if not inspect_only and result.get("changed") and not result.get("incomplete"):
            try:
                replace_single_file_from_path(temp_path, archive, name)
            except OSError:
                logger.warning("Catalog import committed; optional workbook archive could not be updated.")
                result["warning"] = "Dữ liệu đã được cập nhật. Không thể cập nhật bản Excel lưu kèm."
        return result
    finally:
        cleanup_temp_file(temp_path)


def _import_error(error):
    if isinstance(error, HTTPException):
        return error
    if isinstance(error, DatasetBusy):
        return HTTPException(409, "Đang có lần Import, xem trước hoặc Forecast khác. Vui lòng thử lại.")
    if isinstance(error, ImportConflict):
        return HTTPException(409, str(error))
    if isinstance(error, OperationalError):
        return HTTPException(503, "Kho dữ liệu tạm thời không truy cập được. Hãy kiểm tra trạng thái trước khi thử lại.")
    if isinstance(error, OSError):
        return HTTPException(503, "Không thể hoàn thành thao tác với tệp Import. Hãy kiểm tra trạng thái dữ liệu trước khi thử lại.")
    return HTTPException(400, "File hoặc cấu trúc dữ liệu chưa hợp lệ. Kiểm tra sheet và các cột bắt buộc.")


@router.post("/{kind}/preview")
def preview_import(
    kind: ImportKind, file: UploadFile = File(...),
    db: Session = Depends(get_db), current_user: User = Depends(get_current_user),
):
    _validate_upload(file)
    try:
        with dataset_operation(db):
            token = _preview_signature(db, kind, file, current_user.id)
            result = _run_import(db, file, kind, current_user.username, inspect_only=True)
    except Exception as error:
        raise _import_error(error) from None
    warnings = []
    if result.get("removed_rows"):
        warnings.append("Workbook này sẽ thay thế toàn bộ. Các dòng cũ không có trong file mới sẽ không còn trong bộ dữ liệu hiện hành.")
    if result.get("invalid_rows"):
        warnings.append("Các dòng không hợp lệ sẽ không được lưu.")
    if result.get("unmapped_icd_rows"):
        warnings.append("Một số lượt khám không ánh xạ được ICD và sẽ nằm trong nhóm Không rõ.")
    if result.get("unknown_province_rows"):
        warnings.append("Một số lượt khám chưa xác định được tỉnh.")
    if result.get("unknown_gender_rows"):
        warnings.append("Một số lượt khám có giới tính thiếu hoặc chưa chuẩn hóa.")
    if result.get("missing_forecast_periods"):
        warnings.append("Dữ liệu thiếu các kỳ liền trước kỳ dự báo: " + ", ".join(result["missing_forecast_periods"]))
    if result.get("new_group_count"):
        warnings.append("Danh mục có nhóm mới. Kiểm tra tương thích riêng với danh mục Extra Trees và Count V2.")
    if kind == "predict-current" and result.get("dependent_rows"):
        warnings.append("Kết quả Forecast đã lưu sẽ cần cập nhật nếu dữ liệu thay đổi.")
    return {**result, "missing_columns": [], "preview_token": token, "warnings": warnings}


@router.post("/{kind}")
def confirm_import(
    kind: ImportKind, file: UploadFile = File(...), preview_token: str | None = Form(None),
    confirm_replacement: bool = Form(False),
    db: Session = Depends(get_db), current_user: User = Depends(get_current_user),
):
    _validate_upload(file)
    name = _safe_upload_name(file)
    actor_id, username = current_user.id, current_user.username
    job_kind, label = IMPORT_NAMES[kind]
    try:
        job = start_import_job(job_kind, label, name, username)
    except RuntimeError as error:
        raise HTTPException(409, str(error)) from None
    try:
        with dataset_operation(db):
            if not preview_token or not hmac.compare_digest(preview_token, _preview_signature(db, kind, file, actor_id)):
                raise HTTPException(409, "Workbook hoặc dữ liệu hiện hành đã thay đổi. Vui lòng xem trước lại.")
            if not confirm_replacement:
                raise HTTPException(409, "Cần xác nhận thay thế bộ dữ liệu hiện hành.")
            atomic = lifecycle_enabled(db)
            event_key = "import:" + job["id"]
            options = {"before_commit": lambda tx: write_import_notifications(tx, actor_id, job_kind, event_key)} if atomic else {}
            result = _run_import(db, file, kind, username, inspect_only=False, **options)
            if result.get("changed") and not result.get("incomplete"):
                if kind == "predict-current":
                    try:
                        record_predict_current_import(name)
                    except OSError:
                        logger.warning("Patient import committed; optional local metadata was not updated.")
                        result["warning"] = "Dữ liệu đã được cập nhật. Metadata tệp cục bộ chưa cập nhật."
                if not atomic:
                    notify_import_completed(db.get_bind(), actor_id, job_kind, event_key)
    except Exception as error:
        db.rollback()
        response = _import_error(error)
        finish_import_job(job["id"], success=False, error=response.detail)
        raise response from None
    finish_import_job(job["id"], success=not result.get("incomplete"), error=result.get("warning"))
    message = result.get("warning") or (UNCHANGED_IMPORT if result.get("changed") is False else "Import hoàn tất.")
    if kind == "disease-codes":
        return {"message": message, "file": name, **result}
    return {"message": message, "result": result}


@router.get("/parent-guide/status")
def get_parent_guide_status(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    total = db.query(DiseaseKnowledge).count()
    latest = _last_import(db, "parent_guide")
    files_in_dir = [f.name for f in PARENT_GUIDE_DIR.iterdir() if f.is_file()]
    return {
        "has_parent_guide": total > 0,
        "total_rows": total,
        "uploaded_file": latest.file_name if latest else next(iter(files_in_dir), None),
    }


@router.get("/parent-guide")
def list_parent_guide(
    search: str | None = Query(None),
    limit: int = Query(50, ge=1, le=500),
    offset: int = Query(0, ge=0),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    query = db.query(DiseaseKnowledge)
    if search:
        kw = f"%{search.strip()}%"
        query = query.filter(
            or_(
                DiseaseKnowledge.disease_group.ilike(kw),
                DiseaseKnowledge.symptoms.ilike(kw),
                DiseaseKnowledge.warning_signs.ilike(kw),
                DiseaseKnowledge.prevention.ilike(kw),
            )
        )

    total = query.count()
    rows = query.order_by(DiseaseKnowledge.disease_group.asc()).offset(offset).limit(limit).all()
    return {
        "total": total,
        "limit": limit,
        "offset": offset,
        "rows": [
            {
                "id": r.id,
                "disease_group": r.disease_group,
                "title": r.title,
                "symptoms": r.symptoms,
                "warning_signs": r.warning_signs,
                "prevention": r.prevention,
                "source": r.source,
            }
            for r in rows
        ],
    }


@router.get("/province-regions/status")
def get_province_regions_status(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    if lifecycle_enabled(db):
        regions = province_regions_from_sql(db)
        latest = _last_import(db, "province_regions")
        return {"has_province_regions": bool(regions), "total_rows": len(regions),
                "uploaded_file": latest.file_name if latest else None}
    uploaded_files = [
        f.name
        for f in PROVINCE_REGIONS_EXCEL_DIR.iterdir()
        if f.is_file() and f.suffix.lower() == ".xlsx"
    ]
    total_rows = 0
    if area_service.PROVINCE_REGIONS_JSON.exists():
        try:
            total_rows = len(json.loads(area_service.PROVINCE_REGIONS_JSON.read_text(encoding="utf-8")))
        except Exception:
            total_rows = 0

    latest = _last_import(db, "province_regions")
    return {
        "has_province_regions": area_service.PROVINCE_REGIONS_JSON.exists(),
        "total_rows": total_rows,
        "uploaded_file": latest.file_name if latest else next(iter(uploaded_files), None),
    }


@router.get("/disease-codes/status")
def get_disease_codes_status(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Kiểm tra trạng thái bảng mã bệnh trong hệ thống.
    """
    total = db.query(DiseaseCode).count()
    latest = _last_import(db, "disease_codes")

    # Kiểm tra file trong thư mục
    files_in_dir = [f.name for f in DISEASE_CODES_DIR.iterdir() if f.is_file()]

    # Lấy số nhóm bệnh phân biệt
    distinct_groups = db.query(DiseaseCode.group_name).distinct().count()

    return {
        "has_disease_codes": total > 0,
        "total_codes": total,
        "distinct_groups": distinct_groups,
        "uploaded_file": latest.file_name if latest else next(iter(files_in_dir), None),
    }


@router.get("/patient-data/status")
def get_patient_data_status(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Kiem tra trang thai du lieu DS-BenhNhan da import cho dashboard/du bao.
    """
    patient_rows = db.query(PatientRecord).filter(PatientRecord.data_type == "predict_current").count()
    monthly_rows = db.query(MonthlyStatistic).filter(MonthlyStatistic.data_type == "predict_current").count()
    periods = (
        db.query(MonthlyStatistic.period)
        .filter(MonthlyStatistic.data_type == "predict_current")
        .distinct()
        .count()
    )
    latest_log = _last_import(db, "predict_current")
    import_meta = read_predict_current_import_meta()

    return {
        "has_patient_data": patient_rows > 0 or monthly_rows > 0,
        "patient_rows": patient_rows,
        "monthly_rows": monthly_rows,
        "periods": periods,
        "uploaded_file": latest_log.file_name if latest_log else import_meta.get("uploaded_file"),
        "latest_import_file": latest_log.file_name if latest_log else import_meta.get("uploaded_file"),
        "latest_import_at": latest_log.created_at.isoformat() if latest_log else import_meta.get("imported_at"),
    }


@router.get("/disease-codes")
def list_disease_codes(
    search: str | None = Query(None, description="Tìm theo MAICD, tên bệnh, mã nhóm báo cáo hoặc tên nhóm bệnh"),
    limit: int = Query(50, ge=1, le=500),
    offset: int = Query(0, ge=0),
    only_missing_group: bool = Query(False, description="Chỉ xem mã bệnh thiếu nhóm bệnh"),
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    """
    Danh sách DS-MaBenh người dùng đã import. Dùng cho frontend tìm kiếm/kiểm tra mã bệnh.
    """
    query = db.query(DiseaseCode)

    if only_missing_group:
        query = query.filter(
            or_(
                DiseaseCode.group_id.is_(None),
                DiseaseCode.group_id == "",
                DiseaseCode.group_name.is_(None),
                DiseaseCode.group_name == "",
            )
        )

    if search:
        kw = f"%{search.strip()}%"
        query = query.filter(
            or_(
                DiseaseCode.icd_code.ilike(kw),
                DiseaseCode.disease_name.ilike(kw),
                DiseaseCode.group_id.ilike(kw),
                DiseaseCode.group_name.ilike(kw),
                DiseaseCode.report_group_code.ilike(kw),
                DiseaseCode.english_name.ilike(kw),
            )
        )

    total = query.count()
    rows = query.order_by(DiseaseCode.icd_code.asc()).offset(offset).limit(limit).all()

    missing_group_total = db.query(DiseaseCode).filter(
        or_(
            DiseaseCode.group_id.is_(None),
            DiseaseCode.group_id == "",
            DiseaseCode.group_name.is_(None),
            DiseaseCode.group_name == "",
        )
    ).count()

    return {
        "total": total,
        "limit": limit,
        "offset": offset,
        "missing_group_total": missing_group_total,
        "rows": [
            {
                "id": r.id,
                "icd_code": r.icd_code,
                "disease_name": r.disease_name,
                "group_id": r.group_id,
                "group_name": r.group_name,
                "report_group_code": r.report_group_code,
                "english_name": r.english_name,
                "missing_group": not bool((r.group_id or "").strip()) or not bool((r.group_name or "").strip()),
            }
            for r in rows
        ],
    }
