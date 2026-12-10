# app/services/import_service.py
from collections import Counter
import json
from pathlib import Path
from typing import BinaryIO
from uuid import uuid4

from sqlalchemy import select, union
from sqlalchemy.orm import Session
import pandas as pd

from app.models import AreaProvince, DiseaseCode, DiseaseKnowledge, ForecastResult, ImportLog, MonthlyStatistic, PatientRecord
from app.services.data_processing_service import (
    DISEASE_CODE_REQUIRED_COLUMNS,
    load_disease_codes,
    process_patients,
    create_monthly_stats,
)
from app.services.area_service import attach_patient_areas, clear_area_lookup_caches, province_match_key
from app.services.dataset_lifecycle import database_utcnow, lifecycle_enabled
from app.services.dataset_versions import record_dataset_version
from app.services.province_catalog import province_regions_from_sql, replace_province_catalog, validate_province_catalog


class ImportConflict(ValueError):
    """The file would break relationships with data already in use."""

def _commit_import(db, before_commit):
    if before_commit is not None:
        db.flush()
        before_commit(db)
    db.commit()



def _keyed_impact(previous, incoming):
    added = incoming.keys() - previous.keys()
    removed = previous.keys() - incoming.keys()
    updated = {key for key in incoming.keys() & previous.keys() if incoming[key] != previous[key]}
    return {
        "current_rows": len(previous),
        "added_rows": len(added),
        "removed_rows": len(removed),
        "updated_rows": len(updated),
        "changed": bool(added or removed or updated),
    }


def is_missing(value):
    try:
        return pd.isna(value)
    except Exception:
        return value is None


def safe_text(value):
    if is_missing(value):
        return None
    value = str(value).strip()
    return value or None


def safe_datetime(value):
    if is_missing(value):
        return None

    if hasattr(value, "to_pydatetime"):
        return value.to_pydatetime()

    return value


def safe_float(value):
    if is_missing(value):
        return None
    return float(value)


def safe_int(value):
    if is_missing(value):
        return None
    return int(value)


def clear_data_type(db: Session, data_type: str, commit: bool = True):
    db.query(PatientRecord).filter(PatientRecord.data_type == data_type).delete(synchronize_session=False)
    db.query(MonthlyStatistic).filter(MonthlyStatistic.data_type == data_type).delete(synchronize_session=False)
    if commit:
        db.commit()


def _same_rows(db, model, rows, *, scope=()):
    """Compare business values while preserving the multiplicity of identical rows."""
    fields = list(rows[0])
    query = db.query(*(getattr(model, key) for key in fields)).filter(*scope)
    if query.count() != len(rows):
        return False
    incoming = (tuple(row[key] for key in fields) for row in rows)
    remaining = Counter(incoming)
    for stored in query.yield_per(1000):
        key = tuple(stored)
        if not remaining[key]:
            return False
        remaining[key] -= 1
    return not any(remaining.values())


def _row_to_code_dict(row) -> dict:
    def text_or_none(value):
        if is_missing(value):
            return None
        value = str(value).strip()
        return value if value else None

    icd_code = text_or_none(row.get("MAICD"))
    return {
        "icd_code": icd_code.upper() if icd_code else "",
        "disease_name": text_or_none(row.get("TENICD")),
        "group_id": text_or_none(row.get("IDNHOMICD")),
        "group_name": text_or_none(row.get("TENNHOMICD")),
        "report_group_code": text_or_none(row.get("MANHOMBAOCAO")),
        "english_name": text_or_none(row.get("TENTIENGANH")),
    }


def _code_dicts_from_dataframe(disease_codes: pd.DataFrame) -> list[dict]:
    """Chuyển DS-MaBenh thành list dict để bulk insert nhanh hơn."""
    if disease_codes is None or disease_codes.empty:
        return []

    # Validate every nonblank row before deduplication or destructive replacement.
    # Optional catalog metadata remains optional; an incomplete ICD/name/group is not.
    codes = disease_codes.copy().replace(r"^\s*$", pd.NA, regex=True).dropna(how="all")
    missing = [column for column in DISEASE_CODE_REQUIRED_COLUMNS if column not in codes.columns]
    if missing:
        raise ValueError(f"File DS-MaBenh thiếu cột bắt buộc: {', '.join(missing)}. Dữ liệu cũ được giữ nguyên.")
    for index, row in codes.iterrows():
        empty = [column for column in DISEASE_CODE_REQUIRED_COLUMNS if not safe_text(row[column])]
        if empty:
            raise ValueError(
                f"File DS-MaBenh dòng {index + 2} thiếu giá trị bắt buộc: {', '.join(empty)}. "
                "Dữ liệu cũ được giữ nguyên."
            )
    codes["MAICD"] = codes["MAICD"].astype("string").str.strip().str.upper()
    codes = codes.dropna(subset=["MAICD"])
    codes = codes[codes["MAICD"] != ""]
    by_code = {}
    name_by_group = {}
    group_by_name = {}
    for index, row in codes.iterrows():
        item = _row_to_code_dict(row)
        code, group_id, group_name = item["icd_code"], item["group_id"], item["group_name"]
        if code in by_code and by_code[code] != item:
            raise ImportConflict(f"Dòng {index + 2}: một mã ICD có nhiều ánh xạ khác nhau.")
        by_code[code] = item
        if group_id:
            name = group_name.casefold()
            if name_by_group.setdefault(group_id.casefold(), name) != name or group_by_name.setdefault(name, group_id.casefold()) != group_id.casefold():
                raise ImportConflict(f"Dòng {index + 2}: tên và ID nhóm bệnh không ánh xạ duy nhất.")

    return list(by_code.values())


def _codes_to_dataframe(codes) -> pd.DataFrame:
    return pd.DataFrame([
        {
            "MAICD": c.icd_code,
            "TENICD": c.disease_name,
            "IDNHOMICD": c.group_id,
            "TENNHOMICD": c.group_name,
            "MANHOMBAOCAO": c.report_group_code,
            "TENTIENGANH": c.english_name,
        }
        for c in codes
    ])


def import_disease_codes(db: Session, file_path: str, *, source_file=None, imported_by=None, inspect_only=False, before_commit=None):
    """
    Import DS-MaBenh do nhân viên y tế/admin cung cấp.
    Bảng này dùng để map ICD khi import DS-BenhNhan người dùng.
    """
    disease_codes = load_disease_codes(file_path)
    rows = _code_dicts_from_dataframe(disease_codes)

    if not rows:
        raise ValueError("File DS-MaBenh không có mã bệnh hợp lệ.")

    stored = {item.icd_code: item for item in db.query(DiseaseCode)}
    fields = list(rows[0])
    previous = {key: {field: getattr(item, field) for field in fields} for key, item in stored.items()}
    incoming = {row["icd_code"]: row for row in rows}
    impact = _keyed_impact(previous, incoming)
    total = len(disease_codes.dropna(how="all"))
    result = {
        "total_codes": len(rows), "total_rows": total, "valid_rows": total,
        "invalid_rows": 0, "duplicate_rows": total - len(rows), **impact,
    }
    if not impact["changed"]:
        return result
    changed_ids = {
        key for key, row in previous.items()
        if key not in incoming or any(row[field] != incoming[key][field] for field in ("group_name", "group_id", "report_group_code"))
    }
    added_ids = incoming.keys() - previous.keys()
    used = set(db.scalars(union(*(select(column) for column in (
        PatientRecord.main_icd, PatientRecord.icd_admission, PatientRecord.icd_discharge
    )))))
    if (changed_ids | added_ids) & used:
        raise ImportConflict("Danh mục thay đổi định danh hoặc xóa mã ICD đang có lượt khám. Cần chuyển đổi có kiểm soát.")
    current_groups = {row["group_name"] for row in previous.values()}
    new_groups = {row["group_name"] for row in rows}
    result["new_group_count"] = len(new_groups - current_groups)
    retired_groups = current_groups - new_groups
    related = set(db.scalars(union(
        select(DiseaseKnowledge.disease_group), select(ForecastResult.disease_group),
        select(PatientRecord.disease_group)
    )))
    related_keys = {name.casefold() for name in related if name}
    if any(name and name.casefold() in related_keys for name in retired_groups):
        raise ImportConflict("Danh mục làm mất liên kết của nhóm bệnh đang có lượt khám, hướng dẫn hoặc dự báo.")
    renamed = {
        key for key in incoming.keys() & previous.keys()
        if incoming[key]["disease_name"] != previous[key]["disease_name"]
    }
    result["dependent_rows"] = sum(
        db.query(PatientRecord).filter(PatientRecord.main_icd == key, PatientRecord.data_type == "predict_current").count()
        for key in renamed
    )
    if inspect_only:
        return result
    try:
        for key in stored.keys() - incoming.keys():
            db.delete(stored[key])
        for key in incoming.keys() & stored.keys():
            for field in fields:
                if incoming[key][field] != previous[key][field]:
                    setattr(stored[key], field, incoming[key][field])
        db.bulk_insert_mappings(DiseaseCode, [incoming[key] for key in sorted(added_ids)])
        for key in renamed:
            db.query(PatientRecord).filter(PatientRecord.main_icd == key, PatientRecord.data_type == "predict_current").update(
                {PatientRecord.disease_name: incoming[key]["disease_name"]}, synchronize_session=False
            )
        db.add(ImportLog(file_name=source_file or Path(file_path).name, data_type="disease_codes",
                         total_rows=total, valid_rows=total, invalid_rows=0, imported_by=imported_by))
        _commit_import(db, before_commit)
    except Exception:
        db.rollback()
        raise

    return result


PARENT_GUIDE_SHEET_CANDIDATES = ["HuongDan-PhuHuynh", "HuongDan_PhuHuynh", "DiseaseKnowledge", "Sheet1"]
PARENT_GUIDE_REQUIRED_COLUMNS = [
    "TENNHOMICD",
    "TRIEUCHUNGTHUONGGAP",
    "DAUHIEUCANDIKHAM",
    "CACHPHONGBENH",
]

PROVINCE_REGION_SHEET_CANDIDATES = ["DS-TinhThanh-Mien", "DS_TinhThanh_Mien", "ProvinceRegions", "Sheet1"]
PROVINCE_REGION_REQUIRED_COLUMNS = ["province_code", "province_name", "mien_code", "mien"]
PROVINCE_REGION_OPTIONAL_COLUMNS = ["aliases"]
PROVINCE_REGION_CODES = {"north", "central", "south"}


def _load_parent_guide_dataframe(file_path: str) -> tuple[pd.DataFrame, str, list[str]]:
    with pd.ExcelFile(file_path) as xls:
        sheet_name = next((name for name in PARENT_GUIDE_SHEET_CANDIDATES if name in xls.sheet_names), None)
        if sheet_name is None:
            sheet_name = xls.sheet_names[0] if xls.sheet_names else None
        if not sheet_name:
            raise ValueError("File Excel không có sheet dữ liệu.")

        df = pd.read_excel(xls, sheet_name=sheet_name)
    df.columns = [str(c).strip() for c in df.columns]
    missing = [c for c in PARENT_GUIDE_REQUIRED_COLUMNS if c not in df.columns]
    return df, sheet_name, missing


def _parent_guide_rows_from_dataframe(df: pd.DataFrame, source_file: str) -> list[dict]:
    rows: list[dict] = []
    if df.empty:
        return rows

    work = df.copy().replace(r"^\s*$", pd.NA, regex=True)
    work = work.dropna(subset=["TENNHOMICD"])

    for _, row in work.iterrows():
        disease_group = safe_text(row.get("TENNHOMICD"))
        if not disease_group:
            continue
        symptoms = safe_text(row.get("TRIEUCHUNGTHUONGGAP"))
        warning_signs = safe_text(row.get("DAUHIEUCANDIKHAM"))
        prevention = safe_text(row.get("CACHPHONGBENH"))
        if not symptoms and not warning_signs and not prevention:
            continue

        group_id = safe_text(row.get("IDNHOMICD"))
        report_group_code = safe_text(row.get("MANHOMBAOCAO"))
        source_parts = [f"Excel: {source_file}"]
        if group_id:
            source_parts.append(f"IDNHOMICD={group_id}")
        if report_group_code:
            source_parts.append(f"MANHOMBAOCAO={report_group_code}")

        rows.append({
            "disease_group": disease_group,
            "title": disease_group,
            "description": None,
            "symptoms": symptoms,
            "warning_signs": warning_signs,
            "prevention": prevention,
            "source": "; ".join(source_parts),
        })

    deduped: dict[str, dict] = {}
    groups_by_id = {}
    groups_by_report = {}
    for row in rows:
        key = row["disease_group"].casefold()
        if key in deduped and deduped[key] != row:
            raise ImportConflict("Một nhóm có nhiều nội dung hướng dẫn hoặc định danh khác nhau.")
        group_id, report_code = _parent_guide_source_values(row["source"])
        if group_id and groups_by_id.setdefault(group_id.casefold(), key) != key:
            raise ImportConflict("ID nhóm trong hướng dẫn không ánh xạ duy nhất.")
        if report_code and groups_by_report.setdefault(report_code.casefold(), key) != key:
            raise ImportConflict("Mã nhóm báo cáo trong hướng dẫn không ánh xạ duy nhất.")
        deduped[key] = row
    return list(deduped.values())


def preview_parent_guide_file(file_path: str) -> dict:
    df, sheet_name, missing = _load_parent_guide_dataframe(file_path)
    sample_cols = [
        "IDNHOMICD",
        "TENNHOMICD",
        "MANHOMBAOCAO",
        "TRIEUCHUNGTHUONGGAP",
        "DAUHIEUCANDIKHAM",
        "CACHPHONGBENH",
    ]
    existing_sample_cols = [c for c in sample_cols if c in df.columns]

    rows = [] if missing else _parent_guide_rows_from_dataframe(df, "preview.xlsx")
    invalid_rows = int(len(df) - len(rows)) if not missing else len(df)

    return {
        "sheet": sheet_name,
        "columns": list(df.columns),
        "required_columns": PARENT_GUIDE_REQUIRED_COLUMNS,
        "missing_columns": missing,
        "total_rows": int(len(df)),
        "valid_rows": int(len(rows)),
        "invalid_rows": invalid_rows,
        "duplicate_groups_removed": int(max(0, len(df.dropna(subset=["TENNHOMICD"])) - len(rows))) if "TENNHOMICD" in df.columns and not missing else 0,
        "sample_rows": df.head(10)[existing_sample_cols].fillna("").astype(str).to_dict(orient="records"),
    }


def _parent_guide_source_values(source: str | None):
    if source and source.startswith("Excel: "):
        prefix, report_separator, report_code = source.rpartition("; MANHOMBAOCAO=")
        _, group_separator, group_id = (prefix or source).rpartition("; IDNHOMICD=")
        return group_id if group_separator else "", report_code if report_separator else ""
    return source


def import_parent_guide_file(db: Session, file_path: str, source_file: str, imported_by: str | None = None, *, inspect_only=False, before_commit=None) -> dict:
    df, sheet_name, missing = _load_parent_guide_dataframe(file_path)
    if missing:
        raise ValueError(f"File thiếu các cột bắt buộc: {missing}. Cột trong file: {list(df.columns)}")

    rows = _parent_guide_rows_from_dataframe(df, source_file)
    if not rows:
        raise ValueError("File không có dòng hướng dẫn phụ huynh hợp lệ.")

    def guide_value(s):
        return (s.title, s.description, s.symptoms, s.warning_signs, s.prevention, _parent_guide_source_values(s.source))

    stored = {s.disease_group.casefold(): s for s in db.query(DiseaseKnowledge).order_by(DiseaseKnowledge.id)}
    old_values = {key: guide_value(s) for key, s in stored.items()}
    new_values = {r["disease_group"].casefold(): (
        r["title"], r["description"], r["symptoms"], r["warning_signs"], r["prevention"], _parent_guide_source_values(r["source"])
    ) for r in rows}
    impact = _keyed_impact(old_values, new_values)
    lost = old_values.keys() - new_values.keys()
    catalog = db.query(DiseaseCode.group_name, DiseaseCode.group_id, DiseaseCode.report_group_code).distinct().all()
    identity_map = {}
    for name, group_id, report_code in catalog:
        if name:
            for prefix, value in (("id", group_id), ("report", report_code)):
                if value:
                    identity_map.setdefault((prefix, value.casefold()), set()).add(name.casefold())
    used_names = {name.casefold() for (name,) in db.query(PatientRecord.disease_group).distinct() if name}
    used_names.update(name.casefold() for name, _, _ in catalog if name)
    if lost & used_names:
        raise ImportConflict("Workbook thiếu nội dung hướng dẫn của nhóm đang sử dụng. Hãy giữ các nhóm cần tiếp tục hiển thị.")
    for key, value in new_values.items():
        group_id, report_code = value[-1]
        for prefix, code in (("id", group_id), ("report", report_code)):
            expected = identity_map.get((prefix, code.casefold())) if code else None
            if expected and key not in expected:
                raise ImportConflict("Tên nhóm hướng dẫn không khớp với ID hoặc mã báo cáo trong danh mục.")
    changed = impact["changed"] or list(old_values) != list(new_values)
    result = {
        "sheet": sheet_name,
        "source_file": source_file,
        "total_rows": len(df),
        "saved_rows": len(rows),
        "invalid_rows": max(0, len(df) - len(rows)),
        "valid_rows": len(rows),
        **impact,
        "changed": changed,
    }
    if inspect_only or not changed:
        return {**result, "saved_rows": 0}
    try:
        db.query(DiseaseKnowledge).delete(synchronize_session=False)
        db.bulk_insert_mappings(DiseaseKnowledge, rows)
        log = ImportLog(
            file_name=source_file,
            data_type="parent_guide",
            total_rows=len(df),
            valid_rows=len(rows),
            invalid_rows=max(0, len(df) - len(rows)),
            imported_by=imported_by,
        )
        db.add(log)
        _commit_import(db, before_commit)
    except Exception:
        db.rollback()
        raise

    return result


def _load_province_region_dataframe(file_path: str) -> tuple[pd.DataFrame, str, list[str]]:
    with pd.ExcelFile(file_path) as xls:
        sheet_name = next((name for name in PROVINCE_REGION_SHEET_CANDIDATES if name in xls.sheet_names), None)
        if sheet_name is None:
            sheet_name = xls.sheet_names[0] if xls.sheet_names else None
        if not sheet_name:
            raise ValueError("File Excel không có sheet dữ liệu.")

        df = pd.read_excel(xls, sheet_name=sheet_name, dtype=str)
    df.columns = [str(c).strip() for c in df.columns]
    missing = [c for c in PROVINCE_REGION_REQUIRED_COLUMNS if c not in df.columns]
    return df, sheet_name, missing


def _province_region_rows_from_dataframe(df: pd.DataFrame) -> tuple[list[dict], int]:
    rows: list[dict] = []
    invalid_rows = 0
    if df.empty:
        return rows, invalid_rows

    work = df.copy().replace(r"^\s*$", pd.NA, regex=True)
    used_codes = {}
    used_names = {}

    for _, row in work.iterrows():
        province_name = safe_text(row.get("province_name"))
        region_code = safe_text(row.get("mien_code"))
        region_name = safe_text(row.get("mien"))
        province_code = safe_text(row.get("province_code"))
        if not province_code or not province_name or not region_code or not region_name or region_code not in PROVINCE_REGION_CODES:
            invalid_rows += 1
            continue

        aliases_raw = safe_text(row.get("aliases")) or ""
        aliases = [item.strip() for item in aliases_raw.split("|") if item.strip()]
        item = {
            "province_code": province_code,
            "province_name": province_name,
            "mien_code": region_code,
            "mien": region_name,
            "aliases": aliases,
        }
        if province_code in used_codes:
            if used_codes[province_code] != item:
                raise ImportConflict("Một mã tỉnh có nhiều tên, miền hoặc alias khác nhau.")
            invalid_rows += 1
            continue
        used_codes[province_code] = item
        for name in (province_name, *aliases):
            key = province_match_key(name)
            if not key or used_names.setdefault(key, province_code) != province_code:
                raise ImportConflict("Tên tỉnh hoặc alias chỉ được dùng cho một mã tỉnh.")
        rows.append(item)

    return rows, invalid_rows


def preview_province_regions_file(file_path: str) -> dict:
    df, sheet_name, missing = _load_province_region_dataframe(file_path)
    sample_cols = PROVINCE_REGION_REQUIRED_COLUMNS + PROVINCE_REGION_OPTIONAL_COLUMNS
    existing_sample_cols = [c for c in sample_cols if c in df.columns]
    rows: list[dict] = []
    invalid_rows = len(df)
    if not missing:
        rows, invalid_rows = _province_region_rows_from_dataframe(df)

    return {
        "sheet": sheet_name,
        "columns": list(df.columns),
        "required_columns": PROVINCE_REGION_REQUIRED_COLUMNS,
        "missing_columns": missing,
        "total_rows": int(len(df)),
        "valid_rows": int(len(rows)),
        "invalid_rows": int(invalid_rows),
        "sample_rows": df.head(10)[existing_sample_cols].fillna("").astype(str).to_dict(orient="records"),
    }


def import_province_regions_file(
    db: Session,
    file_path: str,
    source_file: str,
    output_json_path: str,
    imported_by: str | None = None,
    *,
    inspect_only: bool = False,
    before_commit=None,
) -> dict:
    df, sheet_name, missing = _load_province_region_dataframe(file_path)
    if missing:
        raise ValueError(f"File thiếu các cột bắt buộc: {missing}. Cột trong file: {list(df.columns)}")

    rows, invalid_rows = _province_region_rows_from_dataframe(df)
    if not rows:
        raise ValueError("File không có dòng phân miền tỉnh/thành hợp lệ.")

    output_path = Path(output_json_path)
    result = {
        "sheet": sheet_name,
        "source_file": source_file,
        "total_rows": len(df),
        "saved_rows": len(rows),
        "invalid_rows": invalid_rows,
        "valid_rows": len(rows),
    }
    if lifecycle_enabled(db):
        validate_province_catalog(db, rows)
        previous = {row["province_code"]: row for row in province_regions_from_sql(db)}
        incoming = {row["province_code"]: row for row in rows}
        result.update(_keyed_impact(previous, incoming))
        affected = [code for code in incoming if incoming[code] != previous.get(code)]
        result["dependent_rows"] = db.query(PatientRecord).filter(PatientRecord.province_code.in_(affected)).count()
        if inspect_only or not result["changed"]:
            return {**result, "saved_rows": 0}
        try:
            replace_province_catalog(db, rows)
            db.add(ImportLog(file_name=source_file, data_type="province_regions", total_rows=len(df),
                             valid_rows=len(rows), invalid_rows=invalid_rows, imported_by=imported_by,
                             created_at=database_utcnow(db)))
            _commit_import(db, before_commit)
        except Exception:
            db.rollback()
            raise
        return result

    try:
        previous_bytes = output_path.read_bytes()
        previous_rows = json.loads(previous_bytes)
    except FileNotFoundError:
        previous_bytes = None
        previous_rows = []
    old = {row["province_code"]: row for row in previous_rows}
    incoming = {row["province_code"]: row for row in rows}
    result.update(_keyed_impact(old, incoming))
    if not result["changed"]:
        return {**result, "saved_rows": 0}
    used = {code for (code,) in db.query(PatientRecord.province_code).distinct() if code}
    sql_provinces = {row.code: province_match_key(row.name) for row in db.query(AreaProvince)}
    for code in used:
        if code in old and code not in incoming:
            raise ImportConflict("Workbook bỏ mã tỉnh đang có lượt khám.")
        if code in old and province_match_key(old[code]["province_name"]) != province_match_key(incoming[code]["province_name"]):
            raise ImportConflict("Workbook đổi tên của mã tỉnh đang có lượt khám.")
        if any(key != code and province_match_key(item["province_name"]) == sql_provinces.get(code)
               for key, item in incoming.items()):
            raise ImportConflict("Workbook đổi mã của tỉnh đang có lượt khám.")
    affected = [code for code in old.keys() | incoming.keys() if old.get(code) != incoming.get(code)]
    result["dependent_rows"] = db.query(PatientRecord).filter(PatientRecord.province_code.in_(affected)).count()
    if inspect_only:
        return {**result, "saved_rows": 0}
    output_path.parent.mkdir(parents=True, exist_ok=True)
    temp_output_path = output_path.with_name(f".{output_path.name}.{uuid4().hex}.tmp")
    recovery_path = temp_output_path.with_suffix(".previous")
    published = False

    try:
        temp_output_path.write_text(json.dumps(rows, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
        if previous_bytes is not None:
            recovery_path.write_bytes(previous_bytes)
        log = ImportLog(
            file_name=source_file,
            data_type="province_regions",
            total_rows=len(df),
            valid_rows=len(rows),
            invalid_rows=invalid_rows,
            imported_by=imported_by,
        )
        db.add(log)
        db.flush()
        temp_output_path.replace(output_path)
        published = True
        db.commit()
    except Exception:
        db.rollback()
        if published:
            try:
                if previous_bytes is None:
                    output_path.unlink()
                else:
                    recovery_path.replace(output_path)
            except OSError:
                clear_area_lookup_caches()
                result.update(incomplete=True, warning="JSON đã được cập nhật nhưng không thể xác nhận nhật ký SQL hoặc phục hồi. Cần đối chiếu trạng thái trước khi nhập lại.")
                return result
        raise
    finally:
        for path in (temp_output_path, recovery_path):
            if not (path == recovery_path and published and result.get("incomplete")):
                try:
                    path.unlink(missing_ok=True)
                except OSError:
                    pass
    clear_area_lookup_caches()

    return result


def get_predict_disease_codes(db: Session) -> tuple[pd.DataFrame, str]:
    """
    Lấy DS-MaBenh người dùng đã import để xử lý DS-BenhNhan.
    Không fallback sang dữ liệu train của model để tránh trộn dữ liệu model và dữ liệu người dùng.
    """
    user_codes = db.query(DiseaseCode).all()
    if user_codes:
        return _codes_to_dataframe(user_codes), "user_disease_codes"

    raise ValueError(
        "Chưa có bảng mã bệnh (DS-MaBenh) trong hệ thống. "
        "Hãy import DS-MaBenh trước, sau đó mới import DS-BenhNhan."
    )


def _build_patient_rows(df: pd.DataFrame, data_type: str, source_file: str) -> list[dict]:
    patient_rows = []

    for _, row in df.iterrows():
        patient_rows.append({
            "data_type": data_type,
            "source_file": source_file,
            "icd_admission": safe_text(row.get("icdNV")),
            "icd_discharge": safe_text(row.get("icdxuatvien")),
            "main_icd": safe_text(row.get("main_icd")),
            "check_in_date": safe_datetime(row.get("check_in_date")),
            "age": safe_float(row.get("age")),
            "age_group": safe_text(row.get("age_group")),
            "month_age": safe_int(row.get("month_age")),
            "gender": safe_text(row.get("gender")),
            "province_code": safe_text(row.get("province_code")),
            "province_name": safe_text(row.get("province_name")),
            "district_code": safe_text(row.get("district_code")),
            "district_name": safe_text(row.get("district_name")),
            "ward_code": safe_text(row.get("ward_code")),
            "ward_name": safe_text(row.get("ward_name")),
            "year": safe_int(row.get("year")),
            "month": safe_int(row.get("month_num")),
            "period": safe_text(row.get("period")),
            "season": safe_text(row.get("season")),
            "disease_name": safe_text(row.get("disease_name")),
            "disease_group": safe_text(row.get("disease_group")),
        })

    return patient_rows


def _build_monthly_stat_rows(monthly_stats: pd.DataFrame, data_type: str) -> list[dict]:
    stat_rows = []

    for _, row in monthly_stats.iterrows():
        stat_rows.append({
            "data_type": data_type,
            "period": row["period"],
            "year": int(row["year"]),
            "month": int(row["month"]),
            "season": row["season"],
            "disease_group": row["disease_group"],
            "age_group": row["age_group"],
            "case_count": int(row["case_count"]),
        })

    return stat_rows


def _patient_impact(db, rows, data_type):
    query = db.query(PatientRecord).filter(PatientRecord.data_type == data_type)
    if not rows:
        current = query.count()
        return {"current_rows": current, "added_rows": 0, "removed_rows": current, "updated_rows": None}
    fields = [key for key in rows[0] if key != "source_file"]
    incoming = Counter(tuple(row[field] for field in fields) for row in rows)
    current = retained = 0
    for row in query.with_entities(*(getattr(PatientRecord, field) for field in fields)).yield_per(1000):
        current += 1
        key = tuple(row)
        if incoming[key]:
            retained += 1
            incoming[key] -= 1
    # Encounters have no stable external ID. Report unmatched rows without guessing which were edited.
    return {
        "current_rows": current, "added_rows": len(rows) - retained,
        "removed_rows": current - retained, "updated_rows": None,
    }


def import_patient_file(
    db: Session,
    file_path: str | BinaryIO,
    data_type: str,
    source_file: str,
    imported_by: str | None = None,
    import_codes: bool = False,
    save_patient_records: bool = True,
    *,
    inspect_only: bool = False,
    before_commit=None,
):
    """
    Import DS-BenhNhan người dùng để phân tích/dashboard/forecast.

    Lưu ý: train_history của model dự báo tháng tiếp theo KHÔNG import qua API nữa.
    Train data của model nằm cố định trong app/ml/seasonal_forecast_data/train_history.xlsx.
    """
    if import_codes or data_type == "train_history":
        raise ValueError(
            "Không import train_history qua API nữa. "
            "Dữ liệu train của model nằm cố định tại app/ml/seasonal_forecast_data/train_history.xlsx."
        )

    disease_codes, disease_codes_source = get_predict_disease_codes(db)

    # Parse/validate trước để file lỗi thì dữ liệu cũ không bị xoá.
    import_counts = {}
    df = process_patients(file_path, disease_codes, import_counts=import_counts)
    if df.empty:
        raise ValueError(
            "File không chứa dòng dữ liệu hợp lệ sau khi xử lý "
            "(thiếu ngày khám hoặc mã bệnh chính). Dữ liệu cũ được giữ nguyên."
        )
    source_df = df
    df = attach_patient_areas(db, source_df, persist=False)

    monthly_stats = create_monthly_stats(df)
    if monthly_stats.empty:
        raise ValueError("Không tạo được monthly_statistics từ file này. Dữ liệu cũ được giữ nguyên.")

    patient_rows = _build_patient_rows(df, data_type, source_file) if save_patient_records else []
    stat_rows = _build_monthly_stat_rows(monthly_stats, data_type)
    observed = set(df["period"])
    latest = pd.Period(max(observed), freq="M")
    forecast_window = {str(latest - offset) for offset in range(5)}

    result = {
        "data_type": data_type,
        "source_file": source_file,
        "disease_codes_source": disease_codes_source,
        "processed_patient_rows": len(df),
        "saved_patient_records": len(patient_rows),
        "monthly_rows": len(monthly_stats),
        "from_period": df["period"].min(),
        "to_period": df["period"].max(),
        "unknown_province_rows": int(df["province_code"].isna().sum()),
        "unknown_gender_rows": int((~df["gender"].str.casefold().isin({"nam", "nữ", "male", "female"})).sum()),
        "unmapped_icd_percent": round(100 * import_counts["unmapped_icd_rows"] / len(df), 2),
        "missing_forecast_periods": sorted(forecast_window - observed),
        **import_counts,
    }
    impact = _patient_impact(db, patient_rows, data_type)
    patients_match = not (impact["added_rows"] or impact["removed_rows"])
    changed = not (patients_match and _same_rows(db, MonthlyStatistic, stat_rows, scope=(MonthlyStatistic.data_type == data_type,)))
    result.update(impact, changed=changed, dependent_rows=db.query(ForecastResult).count() if changed else 0)
    if inspect_only or not changed:
        return {**result, "saved_patient_records": 0}
    try:
        if patient_rows:
            # Geography and encounter replacement commit together. The same input was resolved for preview without writes.
            attach_patient_areas(db, source_df)
        clear_data_type(db, data_type, commit=False)

        if patient_rows:
            db.bulk_insert_mappings(PatientRecord, patient_rows)

        if stat_rows:
            db.bulk_insert_mappings(MonthlyStatistic, stat_rows)

        log = ImportLog(
            file_name=source_file,
            data_type=data_type,
            total_rows=import_counts["total_rows"],
            valid_rows=import_counts["valid_rows"],
            invalid_rows=import_counts["invalid_rows"],
            imported_by=imported_by,
            created_at=database_utcnow(db),
        )
        db.add(log)
        if lifecycle_enabled(db):
            db.flush()
            record_dataset_version(db)
        _commit_import(db, before_commit)
    except Exception:
        db.rollback()
        raise

    return result
