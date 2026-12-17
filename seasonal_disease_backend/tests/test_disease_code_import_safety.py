"""Catalog replacement validation and rollback; patient unknown-ICD contract."""
from datetime import datetime
from io import BytesIO
from pathlib import Path

import pandas as pd
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, inspect, select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.database import Base
from app.models import DiseaseCode, DiseaseKnowledge, ImportLog, MonthlyStatistic, PatientRecord
from app.services import import_service
from app.services.data_processing_service import load_disease_codes


@pytest.fixture
def db():
    engine = create_engine("sqlite:///:memory:", connect_args={"check_same_thread": False}, poolclass=StaticPool)
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        session.add_all([
            DiseaseCode(icd_code="A09", disease_name="Old disease", group_name="Old intestinal group"),
            DiseaseCode(icd_code="J18", disease_name="Old respiratory disease", group_name="Old respiratory group"),
        ])
        session.commit()
        yield session
    engine.dispose()


def workbook(tmp_path, rows, sheet="DS-MaBenh"):
    path = tmp_path / "input.xlsx"
    pd.DataFrame(rows).to_excel(path, sheet_name=sheet, index=False)
    return str(path)


def codes(db):
    return list(db.execute(select(
        DiseaseCode.icd_code, DiseaseCode.disease_name, DiseaseCode.group_name,
        DiseaseCode.group_id, DiseaseCode.report_group_code, DiseaseCode.english_name,
    ).order_by(DiseaseCode.icd_code)).all())


def valid_row(**changes):
    return {"MAICD": "A09", "TENICD": "New disease", "TENNHOMICD": "New intestinal group", **changes}


@pytest.mark.parametrize("sheet", ["DS-MaBenh", "DS_MaBenh", "MaBenh"])
def test_valid_catalog_preserves_sheet_aliases_header_trim_and_dedupe(db, tmp_path, sheet):
    path = workbook(tmp_path, [valid_row(), valid_row(MAICD=" a09 ")], sheet)
    frame = pd.read_excel(path, sheet_name=sheet)
    frame.columns = [f" {column} " for column in frame.columns]
    frame.to_excel(path, sheet_name=sheet, index=False)
    import_service.import_disease_codes(db, path)
    import_service.import_disease_codes(db, path)
    assert codes(db) == [("A09", "New disease", "New intestinal group", None, None, None)]


def test_conflicting_icd_duplicate_is_rejected(db, tmp_path):
    before = codes(db)
    path = workbook(tmp_path, [valid_row(), valid_row(MAICD=" a09 ", TENICD="Conflicting name")])
    with pytest.raises(import_service.ImportConflict, match="ánh xạ"):
        import_service.import_disease_codes(db, path)
    assert codes(db) == before


def test_optional_catalog_metadata_is_preserved(db, tmp_path):
    path = workbook(tmp_path, [valid_row(IDNHOMICD="17", MANHOMBAOCAO="A09", TENTIENGANH="Intestinal group")])
    import_service.import_disease_codes(db, path)
    assert codes(db)[0][3:] == ("17", "A09", "Intestinal group")


def test_parent_guide_rename_preserves_rows_but_report_code_change_is_imported(db, tmp_path):
    row = {
        "TENNHOMICD": "Synthetic group",
        "TRIEUCHUNGTHUONGGAP": "Synthetic test field",
        "DAUHIEUCANDIKHAM": None,
        "CACHPHONGBENH": None,
        "MANHOMBAOCAO": "A09",
    }
    path = workbook(tmp_path, [row], "HuongDan-PhuHuynh")
    assert import_service.import_parent_guide_file(db, path, "original.xlsx")["changed"]

    repeated = import_service.import_parent_guide_file(db, path, "renamed.xlsx")
    assert not repeated["changed"] and repeated["saved_rows"] == 0
    assert db.scalar(select(DiseaseKnowledge.source)) == "Excel: original.xlsx; MANHOMBAOCAO=A09"
    assert db.query(ImportLog).count() == 1

    path = workbook(tmp_path, [{**row, "MANHOMBAOCAO": "A10"}], "HuongDan-PhuHuynh")
    assert import_service.import_parent_guide_file(db, path, "renamed.xlsx")["changed"]
    assert db.scalar(select(DiseaseKnowledge.source)) == "Excel: renamed.xlsx; MANHOMBAOCAO=A10"
    Path(path).unlink()


@pytest.mark.parametrize("missing", ["TENICD", "TENNHOMICD", "MAICD", "both_names"])
def test_missing_required_columns_cannot_replace_catalog(db, tmp_path, missing):
    before = codes(db)
    row = valid_row()
    for column in (["TENICD", "TENNHOMICD"] if missing == "both_names" else [missing]):
        del row[column]
    path = workbook(tmp_path, [row])
    writes = []
    def track_write(connection, cursor, statement, parameters, context, executemany):
        if statement.lstrip().upper().startswith(("DELETE", "INSERT", "UPDATE")):
            writes.append(statement)
    event.listen(db.bind, "before_cursor_execute", track_write)
    try:
        with pytest.raises(ValueError, match="thiếu cột bắt buộc"):
            import_service.import_disease_codes(db, path)
        assert codes(db) == before
        assert writes == []
    finally:
        event.remove(db.bind, "before_cursor_execute", track_write)


@pytest.mark.parametrize("column", ["MAICD", "TENICD", "TENNHOMICD"])
@pytest.mark.parametrize("value", [None, "", "   "])
def test_missing_required_row_values_reject_entire_catalog(db, tmp_path, column, value):
    before = codes(db)
    path = workbook(tmp_path, [valid_row(MAICD="J18"), valid_row(**{column: value})])
    with pytest.raises(ValueError, match=f"dòng 3.*{column}"):
        import_service.import_disease_codes(db, path)
    assert codes(db) == before


def test_incomplete_duplicate_cannot_be_hidden_by_last_valid_row(db, tmp_path):
    before = codes(db)
    path = workbook(tmp_path, [valid_row(TENNHOMICD=None), valid_row()])
    with pytest.raises(ValueError, match="dòng 2.*TENNHOMICD"):
        import_service.import_disease_codes(db, path)
    assert codes(db) == before


def test_empty_catalog_cannot_clear_existing_mapping(db, tmp_path):
    before = codes(db)
    frame = pd.DataFrame(columns=["MAICD", "TENICD", "TENNHOMICD"])
    path = tmp_path / "empty.xlsx"
    frame.to_excel(path, sheet_name="DS-MaBenh", index=False)
    with pytest.raises(ValueError, match="không có mã bệnh hợp lệ"):
        import_service.import_disease_codes(db, str(path))
    assert codes(db) == before


def test_blank_spacer_rows_are_allowed(db, tmp_path):
    path = workbook(tmp_path, [valid_row(), {"MAICD": " ", "TENICD": " ", "TENNHOMICD": " "}, valid_row(MAICD="J18")])
    import_service.import_disease_codes(db, path)
    assert [row[0] for row in codes(db)] == ["A09", "J18"]


@pytest.mark.parametrize("failure", ["partial_insert", "commit"])
def test_database_failure_rolls_back_delete_and_partial_replacement(db, tmp_path, monkeypatch, failure):
    before = codes(db)
    path = workbook(tmp_path, [valid_row(MAICD="X99"), valid_row(MAICD="Z99")])
    if failure == "partial_insert":
        insert = db.bulk_insert_mappings
        def fail_after_first(model, rows):
            insert(model, rows[:1])
            assert db.scalar(select(DiseaseCode.icd_code)) == "X99"
            # Real database constraint failure after deletion and one successful insert.
            insert(model, rows[:1])
        monkeypatch.setattr(db, "bulk_insert_mappings", fail_after_first)
    else:
        monkeypatch.setattr(db, "commit", lambda: (_ for _ in ()).throw(RuntimeError("simulated commit failure")))
    with pytest.raises(IntegrityError if failure == "partial_insert" else RuntimeError):
        import_service.import_disease_codes(db, path)
    assert codes(db) == before
    assert not db.in_transaction() or db.is_active


@pytest.mark.parametrize("bad_row", [
    {"MAICD": "A09"},
    valid_row(TENNHOMICD=" "),
])
def test_upload_returns_controlled_error_and_preserves_mapping_and_workbook(db, tmp_path, monkeypatch, bad_row):
    monkeypatch.chdir(tmp_path)
    from app.database import get_db
    from app.models import User
    from app.routers import import_data
    from app.security import get_current_user
    from app.services import import_job_state

    uploads = tmp_path / "uploads"
    temp_dir = uploads / "_tmp"
    codes_dir = uploads / "disease_codes"
    temp_dir.mkdir(parents=True, exist_ok=True)
    codes_dir.mkdir(parents=True, exist_ok=True)
    old_file = codes_dir / "old.xlsx"
    old_file.write_bytes(b"previous workbook")
    monkeypatch.setattr(import_data, "TEMP_UPLOAD_DIR", temp_dir)
    monkeypatch.setattr(import_data, "DISEASE_CODES_DIR", codes_dir)
    monkeypatch.setattr(import_job_state, "_active_job", None)
    monkeypatch.setattr(import_job_state, "_last_finished_job", None)
    app = FastAPI()
    app.include_router(import_data.router)
    user = User(username="test-admin", role="admin", is_active=True)
    app.dependency_overrides[get_db] = lambda: db
    app.dependency_overrides[get_current_user] = lambda: user
    app.dependency_overrides[import_data.router.dependencies[0].dependency] = lambda: user
    before = codes(db)
    path = workbook(tmp_path, [bad_row])
    with TestClient(app) as client:
        response = client.post("/api/import/disease-codes/preview", files={"file": ("new.xlsx", Path(path).read_bytes(), "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet")})
    assert response.status_code == 400
    assert "chưa hợp lệ" in response.json()["detail"]
    assert codes(db) == before
    assert old_file.read_bytes() == b"previous workbook"
    assert list(temp_dir.iterdir()) == []


def test_patient_import_keeps_unknown_icd_fallback_and_reimport_contract(db, tmp_path):
    path = workbook(tmp_path, [
        {"icdNV": code, "icdxuatvien": code, "check_in_date": "2026-01-02", "date_of_birth": "2023-01-02", "gender": "Nam", "month": 36}
        for code in ["A09", "X99"]
    ], sheet="DS-BenhNhan")
    before = codes(db)
    first_ids = None
    for changed in (True, False):
        result = import_service.import_patient_file(db, path, "predict_current", "patients.xlsx")
        assert result["processed_patient_rows"] == 2
        assert result["changed"] is changed
        assert result["saved_patient_records"] == (2 if changed else 0)
        ids = list(db.scalars(select(PatientRecord.id).order_by(PatientRecord.id)))
        if changed:
            first_ids = ids
        else:
            assert ids == first_ids
        patients = list(db.execute(select(PatientRecord.main_icd, PatientRecord.disease_group).order_by(PatientRecord.main_icd)))
        assert patients == [("A09", "Old intestinal group"), ("X99", "Không rõ nhóm bệnh")]
        assert sorted(db.scalars(select(MonthlyStatistic.disease_group))) == ["Không rõ nhóm bệnh", "Old intestinal group"]
        assert codes(db) == before
    assert db.query(ImportLog).count() == 1


def test_original_workbook_schema_still_loads():
    path = Path(__file__).resolve().parents[2] / "Train_5" / "train_history.xlsx"
    if not path.is_file():
        pytest.skip("Original training workbook is distributed separately")
    frame = load_disease_codes(str(path))
    assert len(frame) == 12230
    assert frame[["MAICD", "TENICD", "TENNHOMICD"]].notna().all().all()


@pytest.fixture
def patient_import_client(db, tmp_path, monkeypatch):
    monkeypatch.chdir(tmp_path)
    from app.database import get_db
    from app.models import User
    from app.routers import dashboard, import_data, reports
    from app.security import get_current_user
    from app.services import import_job_state

    predict_dir = tmp_path / "predict_current"
    predict_dir.mkdir()
    monkeypatch.setattr(import_data, "PREDICT_CURRENT_DIR", predict_dir)
    monkeypatch.setattr(import_data, "PREDICT_CURRENT_META", predict_dir / "latest_import.json")
    temp_dir = tmp_path / "temporary_uploads"
    temp_dir.mkdir()
    monkeypatch.setattr(import_data, "TEMP_UPLOAD_DIR", temp_dir)
    monkeypatch.setattr(import_job_state, "_active_job", None)
    monkeypatch.setattr(import_job_state, "_last_finished_job", None)
    user = User(id=1, username="qa-admin", role="admin", password_hash="unused", is_active=True)
    db.add(user)
    db.commit()
    app = FastAPI()
    for module in (import_data, reports, dashboard):
        app.include_router(module.router)
    app.dependency_overrides[get_db] = lambda: db
    app.dependency_overrides[get_current_user] = lambda: user
    with TestClient(app) as client:
        yield client, predict_dir, temp_dir


@pytest.mark.parametrize(("fields", "months", "group"), [
    ({"month_age": 0}, 0, "Dưới 1 tuổi"),
    ({"month_age": 36, "month": 1, "date_of_birth": datetime(2025, 12, 2)}, 36, "1-5 tuổi"),
    ({"month": 36, "date_of_birth": "DOB-CELL-SENTINEL"}, 36, "1-5 tuổi"),
    ({"date_of_birth": datetime(2023, 1, 2)}, None, "Không rõ"),
    ({"month_age": -1, "month": 36, "date_of_birth": datetime(2023, 1, 2)}, None, "Không rõ"),
])
def test_patient_upload_ignores_birth_date(db, patient_import_client, fields, months, group, caplog):
    client, predict_dir, temp_dir = patient_import_client
    existing = predict_dir / "legacy.xlsx"
    existing.write_bytes(b"pre-existing workbook")
    data = BytesIO()
    pd.DataFrame([{
        "icdNV": "A09", "icdxuatvien": "A09", "check_in_date": datetime(2026, 1, 2),
        "gender": "Nam", **fields,
    }]).to_excel(data, sheet_name="DS-BenhNhan", index=False)

    files = {"file": ("synthetic.xlsx", data.getvalue())}
    preview = client.post("/api/import/predict-current/preview", files=files)
    assert preview.status_code == 200, preview.text
    response = client.post("/api/import/predict-current", files=files,
                           data={"preview_token": preview.json()["preview_token"], "confirm_replacement": "true"})
    assert response.status_code == 200, response.text
    assert response.json()["result"]["saved_patient_records"] == 1
    assert "date_of_birth" not in {column["name"] for column in inspect(db.connection()).get_columns("patient_records")}
    assert db.execute(select(PatientRecord.month_age, PatientRecord.age_group)).one() == (months, group)
    assert db.execute(select(MonthlyStatistic.age_group, MonthlyStatistic.case_count)).one() == (group, 1)
    assert existing.read_bytes() == b"pre-existing workbook"
    assert set(p.name for p in predict_dir.iterdir()) == {"legacy.xlsx", "latest_import.json"}
    assert list(temp_dir.iterdir()) == []
    assert db.query(ImportLog).one().file_name == "synthetic.xlsx"

    report = client.get("/api/reports/by-age-months")
    dashboard = client.get("/api/dashboard/overview")
    assert report.status_code == dashboard.status_code == 200
    assert sum(b["total"] for b in report.json()["buckets"]) == int(months is not None)
    assert dashboard.json()["total_records"] == dashboard.json()["total_cases_from_monthly_statistics"] == 1
    for payload in [response.text, report.text, dashboard.text, client.get("/api/import/job-status").text, caplog.text]:
        assert "date_of_birth" not in payload and "DOB-CELL-SENTINEL" not in payload


@pytest.mark.parametrize("route", ["disease-codes/preview", "parent-guide/preview", "province-regions/preview"])
def test_auxiliary_upload_rejects_workbook_that_could_archive_birth_dates(db, patient_import_client, route):
    client, _, temp_dir = patient_import_client
    before = codes(db)
    data = BytesIO()
    with pd.ExcelWriter(data, engine="openpyxl") as writer:
        pd.DataFrame([valid_row()]).to_excel(writer, sheet_name="DS-MaBenh", index=False)
        pd.DataFrame([{" Patient DOB ": "BIRTH-DATE-SENTINEL"}]).to_excel(writer, sheet_name="Extra", index=False)
    response = client.post("/api/import/" + route, files={"file": ("combined.xlsx", data.getvalue())})
    assert response.status_code == 400
    assert "tách riêng" in response.json()["detail"]
    assert "BIRTH-DATE-SENTINEL" not in response.text
    assert list(temp_dir.iterdir()) == []
    assert codes(db) == before


def test_patient_import_failure_does_not_publish_raw_details(db, patient_import_client, monkeypatch, caplog):
    from app.routers import import_data

    client, predict_dir, temp_dir = patient_import_client
    db.add(PatientRecord(data_type="predict_current", main_icd="A09", month_age=12))
    db.commit()

    def fail(*args, **kwargs):
        raise ValueError("date_of_birth=QA-RAW-SENTINEL")

    monkeypatch.setattr(import_data, "import_patient_file", fail)
    monkeypatch.setattr(import_data, "_preview_signature", lambda *_: "fixture-token")
    data = BytesIO()
    pd.DataFrame([{"QA": "fixture"}]).to_excel(data, index=False)
    response = client.post("/api/import/predict-current", files={"file": ("synthetic.xlsx", data.getvalue())},
                           data={"preview_token": "fixture-token", "confirm_replacement": "true"})
    assert response.status_code == 400
    status = client.get("/api/import/job-status").json()["last_finished"]
    assert status["status"] == "failed"
    for payload in (response.text, status["error"], caplog.text):
        assert "QA-RAW-SENTINEL" not in payload and "date_of_birth" not in payload
    assert db.query(PatientRecord).one().month_age == 12
    assert list(predict_dir.iterdir()) == list(temp_dir.iterdir()) == []
