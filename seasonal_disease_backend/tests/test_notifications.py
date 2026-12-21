"""Notification behavior on synthetic in-memory data only. No app lifespan/real SQL."""
from datetime import datetime
from io import BytesIO
from pathlib import Path
import hashlib
from threading import Event
from time import monotonic, sleep
from unittest.mock import Mock

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from openpyxl import Workbook
from pydantic import ValidationError
from sqlalchemy import create_engine, event, func, select
from sqlalchemy.dialects import mssql
from sqlalchemy.orm import Session, sessionmaker
from sqlalchemy.pool import StaticPool
from sqlalchemy.schema import CreateIndex, CreateTable

from app import database, security
from app.models import User, LoginSession, UserPermission, UserProfile, DiseaseCode
from app.notification_models import (
    Notification, SCHEMA_VERSION, SCHEMA_CHECKSUM, PERMISSIONS_SCHEMA_VERSION, PERMISSIONS_SCHEMA_CHECKSUM,
)
from app.notification_schemas import NotificationCreate
from app.services.notification_service import (
    NotificationService, notify_completed, notify_import_completed, notify_permissions_changed,
)
from app.routers import notifications


@pytest.fixture(scope="module")
def workbook_upload():
    contents = BytesIO()
    workbook = Workbook()
    workbook.active.append(["QA fixture"])
    workbook.save(contents)
    return contents.getvalue()


@pytest.fixture
def sandbox(monkeypatch):
    def forbidden(*args, **kwargs):
        raise AssertionError("Real database access forbidden")
    event.listen(database.engine, "do_connect", forbidden)
    monkeypatch.setattr(security, "SECRET_KEY", "isolated-notifications-test-signing-key-2026")
    engine = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    @event.listens_for(engine, "connect")
    def fk(connection, _):
        connection.execute("PRAGMA foreign_keys=ON")
    for model in (User, LoginSession, UserPermission, UserProfile, DiseaseCode, Notification):
        model.__table__.create(engine)
    factory = sessionmaker(bind=engine, autoflush=False)
    with factory() as db:
        db.add_all([User(id=1, username="account-a", role="staff", password_hash="unused"),
                    User(id=2, username="account-b", role="admin", password_hash="unused")])
        db.flush()
        db.add_all([LoginSession(id=1, user_id=1), LoginSession(id=2, user_id=2)])
        db.add_all([UserPermission(user_id=1, permission_code="feature.data_import"),
                    UserPermission(user_id=1, permission_code="feature.forecast")])
        db.add(DiseaseCode(icd_code="TEST", disease_name="Synthetic catalogue"))
        db.commit()
    app = FastAPI()
    app.include_router(notifications.router)
    def get_db():
        with factory() as db:
            yield db
    app.dependency_overrides[database.get_db] = get_db
    tokens = {uid: {"Authorization": "Bearer " + security.create_access_token({"sub": name, "sid": uid})}
              for uid, name in [(1, "account-a"), (2, "account-b")]}
    try:
        with TestClient(app) as client:
            yield engine, factory, client, tokens
    finally:
        engine.dispose()
        event.remove(database.engine, "do_connect", forbidden)


def payload(key=None):
    return NotificationCreate(type="import_completed", title="Nhập hoàn tất", message="Đã lưu dữ liệu.", event_key=key)


def add(factory, owner=1, key=None):
    with factory() as db:
        NotificationService(db, owner).create(payload(key))
        db.commit()
        return db.scalar(select(func.max(Notification.id)).where(Notification.user_id == owner))


def test_owner_scope_counts_and_stable_pagination(sandbox):
    _, factory, client, tokens = sandbox
    ids = [add(factory), add(factory), add(factory, 2)]
    now = datetime(2026, 1, 1)
    with factory() as db:
        for row in db.scalars(select(Notification)):
            row.created_at = now
        db.commit()
    result = client.get("/api/notifications?limit=1", headers=tokens[1]).json()
    assert result["total"] == 2 and result["items"][0]["id"] == ids[1]
    assert "user_id" not in result["items"][0] and "event_key" not in result["items"][0]
    assert result["items"][0]["created_at"].endswith("+00:00")
    page = client.get("/api/notifications?offset=1&limit=1", headers=tokens[1]).json()
    assert page["items"][0]["id"] == ids[0]
    assert client.get("/api/notifications/unread-count", headers=tokens[1]).json() == {"unread_count": 2}
    assert client.get("/api/notifications", headers=tokens[2]).json()["total"] == 1


def test_read_is_idempotent_and_admin_cannot_read_staff_notice(sandbox):
    _, factory, client, tokens = sandbox
    nid = add(factory)
    path = f"/api/notifications/{nid}/read"
    assert client.post(path, headers=tokens[2]).status_code == 404
    assert client.post("/api/notifications/999/read", headers=tokens[2]).status_code == 404
    assert client.post(path, headers=tokens[1]).json() == {"changed": 1}
    with factory() as db:
        first_read = db.get(Notification, nid).read_at
    assert client.post(path, headers=tokens[1]).json() == {"changed": 0}
    with factory() as db:
        assert db.get(Notification, nid).read_at == first_read
    assert client.get("/api/notifications/unread-count", headers=tokens[1]).json()["unread_count"] == 0


def test_read_all_and_clear_only_affect_owner(sandbox):
    _, factory, client, tokens = sandbox
    add(factory); add(factory); other = add(factory, 2)
    assert client.post("/api/notifications/read-all", headers=tokens[1]).json() == {"changed": 2}
    assert client.post("/api/notifications/read-all", headers=tokens[1]).json() == {"changed": 0}
    assert client.delete("/api/notifications", headers=tokens[1]).json() == {"changed": 2}
    assert client.delete("/api/notifications", headers=tokens[1]).json() == {"changed": 0}
    with factory() as db:
        assert db.get(Notification, other).read_at is None


def test_same_event_deduplicates_per_owner_but_null_events_are_distinct(sandbox):
    engine, factory, _, _ = sandbox
    assert notify_completed(engine, 1, "forecast", "forecast:stable-job")
    assert notify_completed(engine, 1, "forecast", "forecast:stable-job")
    assert notify_completed(engine, 2, "forecast", "forecast:stable-job")
    add(factory); add(factory)
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(Notification)) == 4


@pytest.mark.parametrize("fields", [
    {"title": " "}, {"message": ""}, {"title": "x" * 201}, {"event_key": ""},
    {"event_key": "x" * 151}, {"type": "client_invented"}, {"title": "<script>"},
    {"target_path": "https://outside.invalid"}, {"user_id": 2},
])
def test_invalid_internal_payload_rejected(fields):
    with pytest.raises(ValidationError):
        NotificationCreate.model_validate({**payload().model_dump(), **fields})


@pytest.mark.parametrize("query", ["limit=0", "limit=101", "offset=-1", "offset=1000001"])
def test_invalid_api_pagination(sandbox, query):
    _, _, client, tokens = sandbox
    assert client.get("/api/notifications?" + query, headers=tokens[1]).status_code == 422


def test_read_auth_does_not_touch_or_commit_session(sandbox):
    engine, factory, client, tokens = sandbox
    add(factory)
    with factory() as db:
        before = db.get(LoginSession, 1).last_seen_at
    statements = []
    def observe(_conn, _cursor, sql, *_args):
        statements.append(sql.strip().upper())
    event.listen(engine, "before_cursor_execute", observe)
    try:
        assert client.get("/api/notifications", headers=tokens[1]).status_code == 200
        assert client.get("/api/notifications/unread-count", headers=tokens[1]).status_code == 200
    finally:
        event.remove(engine, "before_cursor_execute", observe)
    assert all(sql.startswith("SELECT") for sql in statements)
    with factory() as db:
        assert db.get(LoginSession, 1).last_seen_at == before


def test_missing_schema_is_safe_and_creation_failure_preserves_committed_business(sandbox, caplog):
    engine, factory, client, tokens = sandbox
    with factory() as db:
        db.add(User(id=3, username="committed-business", role="staff", password_hash="unused"))
        db.commit()
    # Simulate unavailable storage without changing real schema or Database.
    with engine.begin() as connection:
        connection.exec_driver_sql("DROP TABLE notifications")
    assert not notify_completed(engine, 1, "forecast", "forecast:finished")
    assert "Notification was not saved" in caplog.text
    response = client.get("/api/notifications", headers=tokens[1])
    assert response.status_code == 503
    assert response.json()["detail"]["code"] == "NOTIFICATIONS_UNAVAILABLE"
    assert "SELECT" not in response.text and "notifications.id" not in response.text
    with factory() as db:
        assert db.get(User, 3).username == "committed-business"


def test_notification_fk_does_not_block_existing_user_deletion(sandbox):
    _, factory, _, _ = sandbox
    add(factory)
    with factory() as db:
        db.query(LoginSession).filter(LoginSession.user_id == 1).delete()
        db.delete(db.get(User, 1)); db.commit()
        assert db.scalar(select(func.count()).select_from(Notification)) == 0


def test_authentication_and_session_boundaries(sandbox):
    _, factory, client, tokens = sandbox
    assert client.get("/api/notifications").status_code == 401
    assert client.post("/api/notifications", json={"title": "untrusted"}, headers=tokens[1]).status_code == 405
    with factory() as db:
        db.get(LoginSession, 1).revoked_at = datetime.utcnow(); db.commit()
    assert client.get("/api/notifications", headers=tokens[1]).status_code == 401


def test_pending_state_is_not_flushed_by_reads(sandbox, monkeypatch):
    _, factory, _, _ = sandbox
    with factory() as db:
        db.add(User(username="pending", role="staff", password_hash="unused"))
        monkeypatch.setattr(db, "flush", Mock(side_effect=AssertionError("Unexpected flush")))
        monkeypatch.setattr(db, "commit", Mock(side_effect=AssertionError("Unexpected commit")))
        assert NotificationService(db, 1).list()["total"] == 0
        assert NotificationService(db, 1).unread_count() == 0


def test_optional_schema_readiness_preserves_baseline_without_migration():
    from app.parent_display_models import V027_VERSION
    from app.data_lifecycle_models import V028_VERSION
    from app.schema_readiness import require_sqlserver_schema
    from app.sqlserver_contract import CHECKSUM, PATIENT_MONTH_AGE_VERSION, PATIENT_MONTH_AGE_CHECKSUM
    for installed, permissions_installed, patient_marker, dob_width, error in (
        (False, False, None, 8, None),
        (True, False, None, 8, None),
        (True, True, None, 8, None),
        (True, True, PATIENT_MONTH_AGE_CHECKSUM, None, None),
        (True, True, PATIENT_MONTH_AGE_CHECKSUM, 8, "v026 marker or patient schema"),
        (True, True, "wrong", None, "v026 marker or patient schema"),
        (True, True, None, None, "missing its v026 marker"),
    ):
        connection = Mock()
        connection.execute.return_value.first.return_value = (CHECKSUM,)
        def scalar(statement, params=None):
            sql = str(statement)
            if params and params.get("version") == SCHEMA_VERSION:
                return SCHEMA_CHECKSUM if installed else None
            if params and params.get("version") == PERMISSIONS_SCHEMA_VERSION:
                return PERMISSIONS_SCHEMA_CHECKSUM if permissions_installed else None
            if params and params.get("version") == PATIENT_MONTH_AGE_VERSION:
                return patient_marker
            if params and params.get("version") in {V027_VERSION, V028_VERSION}:
                return None
            if "COL_LENGTH" in sql: return dob_width
            if "graduation_sqlite_import_v1" in sql: return 1
            if "sys.tables" in sql: return 45 if installed else 44
            if "DB_NAME" in sql: return "synthetic"
            return 0
        connection.scalar.side_effect = scalar
        engine = Mock(); engine.connect.return_value.__enter__ = Mock(return_value=connection)
        engine.connect.return_value.__exit__ = Mock(return_value=False)
        if error:
            with pytest.raises(RuntimeError, match=error):
                require_sqlserver_schema(engine)

        else:
            assert require_sqlserver_schema(engine) == "synthetic"
            with pytest.raises(RuntimeError, match="migration v028 is required"):
                require_sqlserver_schema(engine, require_v028=True)


def test_mssql_ddl_and_frozen_baseline_preserved():
    root = Path(__file__).resolve().parents[1]
    from app.sqlserver_contract import CHECKSUM
    assert hashlib.sha256((root / "migrations/sqlserver_baseline_v1.sql").read_bytes()).hexdigest() == CHECKSUM
    # SQLAlchemy stores constraints in sets; their render order is not byte-stable.
    # The frozen artifact is authoritative; compare generated schema membership.
    from migrations.sqlserver_baseline import target_metadata
    from app.schema_registry import application_metadata
    assert len(target_metadata().tables) == 43
    assert "notifications" not in target_metadata().tables
    assert "notifications" not in application_metadata().tables  # Existing SQLite transfer tools keep v1 inventory.
    ddl = str(CreateTable(Notification.__table__).compile(dialect=mssql.dialect()))
    indexes = "\n".join(str(CreateIndex(i).compile(dialect=mssql.dialect())) for i in Notification.__table__.indexes)
    assert "NVARCHAR" in ddl and "DATETIME2(6)" in ddl and "ON DELETE CASCADE" in ddl
    assert "event_key IS NOT NULL" in indexes and "created_at DESC" in indexes
    sql = (root / "migrations/v024_notifications.sql").read_text(encoding="utf-8")
    assert SCHEMA_VERSION in sql and SCHEMA_CHECKSUM in sql and "SET XACT_ABORT ON" in sql
    ddl_section = sql.split("-- BEGIN NOTIFICATION DDL\n", 1)[1].split("        -- END NOTIFICATION DDL", 1)[0]
    assert hashlib.sha256(ddl_section.encode()).hexdigest() == SCHEMA_CHECKSUM
    assert Notification.__table__.info["requires_explicit_migration"] is True


@pytest.mark.parametrize("path,function_name", [
    ("predict-current", "import_patient_file"), ("disease-codes", "import_disease_codes"),
    ("parent-guide", "import_parent_guide_file"), ("province-regions", "import_province_regions_file"),
])
@pytest.mark.parametrize("succeeds", [True, False])
def test_import_emits_only_after_completed_business(sandbox, monkeypatch, tmp_path, path, function_name, succeeds, workbook_upload):
    _, factory, _, tokens = sandbox
    monkeypatch.chdir(tmp_path)  # Import router's historical mkdir is confined to TEMP.
    from app.routers import import_data
    monkeypatch.setattr(import_data, "_preview_signature", lambda *_: "fixture-token")
    monkeypatch.setattr(import_data, "save_file_temp", lambda _: tmp_path / "synthetic.xlsx")
    monkeypatch.setattr(import_data, "replace_single_file_from_path", lambda *args: "synthetic.xlsx")
    monkeypatch.setattr(import_data, "record_predict_current_import", lambda *_: None)
    def business(*args, **kwargs):
        if not succeeds:
            raise ValueError("Synthetic validation failure")
        db = kwargs.get("db", args[0] if args else None)
        db.add(User(id=3, username="business-saved", role="staff", password_hash="unused"))
        db.commit()
        db.expunge_all()  # Notification delivery must not refresh the expired actor.
        return {"total_codes": 1, "changed": True} if path == "disease-codes" else {"saved_rows": 1, "monthly_rows": 1, "changed": True}
    monkeypatch.setattr(import_data, function_name, business)
    app = FastAPI(); app.include_router(import_data.router)
    def db_override():
        with factory() as db: yield db
    app.dependency_overrides[database.get_db] = db_override
    with TestClient(app) as client:
        result = client.post("/api/import/" + path, headers=tokens[1],
                             files={"file": ("synthetic.xlsx", workbook_upload, "application/octet-stream")},
                             data={"preview_token": "fixture-token", "confirm_replacement": "true"})
    assert result.status_code == (200 if succeeds else 400)
    with factory() as db:
        notices = db.scalars(select(Notification)).all()
        assert len(notices) == (3 if succeeds else 0)
        if succeeds:
            assert db.get(User, 3) and {n.user_id for n in notices} == {1, 2, 3}
            assert notices[0].type == "import_completed"
            assert "synthetic.xlsx" not in notices[0].message


@pytest.mark.parametrize("succeeds", [True, False])
def test_forecast_emits_without_loading_or_changing_model(sandbox, monkeypatch, succeeds):
    _, factory, _, tokens = sandbox
    from app.routers import forecast
    def business(db, **kwargs):
        if not succeeds: raise ValueError("Synthetic forecast failure")
        db.add(User(id=3, username="forecast-saved", role="staff", password_hash="unused"))
        db.commit()
        db.expunge_all()
        return {"rows": 1}
    monkeypatch.setattr(forecast, "run_forecast", business)
    app = FastAPI(); app.include_router(forecast.router)
    def db_override():
        with factory() as db: yield db
    app.dependency_overrides[database.get_db] = db_override
    with TestClient(app) as client:
        result = client.post("/api/forecast/run", headers=tokens[1])
        assert result.status_code == 202
        assert wait_for_forecast(client, tokens[1])["status"] == ("completed" if succeeds else "failed")
    with factory() as db:
        notices = db.scalars(select(Notification)).all()
        assert len(notices) == (1 if succeeds else 0)
        if succeeds: assert notices[0].type == "forecast_completed" and notices[0].user_id == 1


def test_unexpected_forecast_failure_does_not_expose_diagnostics_or_notify(sandbox, monkeypatch):
    _, factory, client, tokens = sandbox
    from app.routers import forecast

    def fail(**_kwargs):
        raise RuntimeError("private-path-marker")

    monkeypatch.setattr(forecast, "run_forecast", fail)
    client.app.include_router(forecast.router)
    result = client.post("/api/forecast/run", headers=tokens[1])
    assert result.status_code == 202
    status = wait_for_forecast(client, tokens[1])
    assert status == {"id": result.json()["id"], "status": "failed", "owned": True}
    with factory() as db:
        assert not db.scalars(select(Notification)).all()


def wait_for_forecast(client, headers):
    deadline = monotonic() + 5
    while monotonic() < deadline:
        status = client.get("/api/forecast/job-status", headers=headers).json()
        if status["status"] in ("completed", "failed"):
            return status
        sleep(0.01)
    raise AssertionError("Forecast job did not finish")


def test_forecast_accepts_once_and_keeps_status_after_client_disconnect(sandbox, monkeypatch):
    _, _, client, tokens = sandbox
    from app.routers import forecast
    release = Event()

    def business(**_kwargs):
        assert release.wait(5)

    monkeypatch.setattr(forecast, "run_forecast", business)
    client.app.include_router(forecast.router)
    assert client.get("/api/forecast/job-status").status_code == 401
    assert client.get("/api/forecast/job-status", headers=tokens[1]).json() == {"status": "idle"}
    first = client.post("/api/forecast/run", headers=tokens[1])
    assert first.status_code == 202
    try:
        with TestClient(client.app) as second:
            shared = second.get("/api/forecast/job-status", headers=tokens[2]).json()
            assert shared == {"id": first.json()["id"], "status": "running", "owned": False}
            assert second.post("/api/forecast/run", headers=tokens[2]).status_code == 409
    finally:
        release.set()
    assert wait_for_forecast(client, tokens[1])["status"] == "completed"


@pytest.fixture
def shared_accounts(sandbox):
    engine, factory, client, tokens = sandbox
    with factory() as db:
        db.get(User, 1).full_name = "Staff C"
        db.get(User, 2).full_name = "Admin A"
        db.add_all([
            User(id=3, username="admin-b", full_name="Admin B", role="admin", password_hash="unused"),
            User(id=4, username="disabled-staff", role="staff", password_hash="unused", is_active=False),
            User(id=5, username="outside-role", role="other", password_hash="unused"),
            User(id=6, username="disabled-admin", role="admin", password_hash="unused", is_active=False),
        ])
        db.commit()
    from app.routers import admin
    client.app.include_router(admin.router)
    return engine, factory, client, tokens


@pytest.mark.parametrize("kind", ["patient", "disease-codes", "parent-guide", "province-regions", "pubmed", "providers"])
def test_import_shared_recipients_dedupe_and_private_actions(shared_accounts, kind):
    engine, factory, client, tokens = shared_accounts
    assert notify_import_completed(engine, 2, kind, "import:first")
    assert notify_import_completed(engine, 2, kind, "import:first")  # Retry same event.
    assert notify_import_completed(engine, 2, kind, "import:second")  # Independent import.
    with factory() as db:
        rows = db.scalars(select(Notification)).all()
        assert len(rows) == 6 and {n.user_id for n in rows} == {1, 2, 3}
        assert all("Quản trị viên Admin A" in n.message and "thành công" in n.message for n in rows)
        assert all(n.created_at is not None and n.read_at is None for n in rows)
        actor_notice = next(n.id for n in rows if n.user_id == 2)
    assert client.post(f"/api/notifications/{actor_notice}/read", headers=tokens[2]).json() == {"changed": 1}
    with factory() as db:
        assert all(n.read_at is None for n in db.scalars(select(Notification).where(Notification.user_id != 2)))
        # Admin B deletes only their own copies.
        assert NotificationService(db, 3).clear() == 2
        db.commit()
        assert db.scalar(select(func.count()).select_from(Notification)) == 4
    assert client.get("/api/notifications", headers=tokens[1]).json()["total"] == 2


def test_shared_import_transaction_is_atomic_and_failure_preserves_business(shared_accounts, monkeypatch, caplog):
    engine, factory, _, _ = shared_accounts
    with factory() as db:
        db.add(User(id=7, username="committed-marker", role="other", password_hash="unused"))
        db.commit()
    original = NotificationService.create
    def fail_second(self, value):
        if self.user_id == 2:
            raise RuntimeError("sensitive diagnostic must never enter log")
        return original(self, value)
    monkeypatch.setattr(NotificationService, "create", fail_second)
    assert not notify_import_completed(engine, 2, "patient", "import:atomic")
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(Notification)) == 0
        assert db.get(User, 7) is not None
    assert "sensitive diagnostic" not in caplog.text


def test_import_actor_without_display_name_is_identifiable_without_disclosing_email(shared_accounts):
    engine, factory, _, _ = shared_accounts
    with factory() as db:
        actor = db.get(User, 2)
        actor.full_name = None
        actor.username = "synthetic-private@example.invalid"
        db.commit()
    assert notify_import_completed(engine, 2, "patient", "import:unnamed-actor")
    with factory() as db:
        assert all("tài khoản #2" in n.message and "@" not in n.message for n in db.scalars(select(Notification)))


@pytest.mark.parametrize("path,function_name", [
    ("predict-current", "import_patient_file"), ("disease-codes", "import_disease_codes"),
    ("parent-guide", "import_parent_guide_file"), ("province-regions", "import_province_regions_file"),
])
def test_empty_import_result_does_not_claim_data_was_imported(shared_accounts, monkeypatch, tmp_path, path, function_name, workbook_upload):
    _, factory, _, tokens = shared_accounts
    monkeypatch.chdir(tmp_path)
    from app.routers import import_data
    monkeypatch.setattr(import_data, "_preview_signature", lambda *_: "fixture-token")
    monkeypatch.setattr(import_data, "save_file_temp", lambda _: tmp_path / "synthetic.xlsx")
    monkeypatch.setattr(import_data, "replace_single_file_from_path", lambda *args: "synthetic.xlsx")
    monkeypatch.setattr(import_data, "record_predict_current_import", lambda *_: None)
    monkeypatch.setattr(import_data, function_name, lambda *args, **kwargs:
                        {"total_codes": 1, "changed": False} if path == "disease-codes" else {"saved_rows": 0, "monthly_rows": 0})
    app = FastAPI(); app.include_router(import_data.router)
    def db_override():
        with factory() as db: yield db
    app.dependency_overrides[database.get_db] = db_override
    with TestClient(app) as client:
        assert client.post("/api/import/" + path, headers=tokens[2],
                           files={"file": ("synthetic.xlsx", workbook_upload)},
                           data={"preview_token": "fixture-token", "confirm_replacement": "true"}).status_code == 200
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(Notification)) == 0


@pytest.mark.parametrize("path", ["parent-guide", "province-regions"])
def test_auxiliary_import_refuses_second_request_while_busy(shared_accounts, monkeypatch, path, workbook_upload):
    _, factory, _, tokens = shared_accounts
    from app.routers import import_data
    monkeypatch.setattr(import_data, "save_file_temp", lambda _: pytest.fail("Busy imports must not stage files"))
    app = FastAPI()
    app.include_router(import_data.router)

    def db_override():
        with factory() as db:
            yield db

    app.dependency_overrides[database.get_db] = db_override
    job = import_data.start_import_job(path, path, "already-running.xlsx", "synthetic actor")
    try:
        with TestClient(app) as client:
            result = client.post("/api/import/" + path, headers=tokens[2],
                                 files={"file": ("second.xlsx", workbook_upload)})
        assert result.status_code == 409
        assert "already-running.xlsx" in result.json()["detail"]
    finally:
        import_data.finish_import_job(job["id"], success=True)
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(Notification)) == 0


@pytest.mark.parametrize("path", ["parent-guide/preview", "province-regions/preview"])
def test_import_preview_never_notifies(shared_accounts, monkeypatch, tmp_path, path, workbook_upload):
    _, factory, _, tokens = shared_accounts
    monkeypatch.chdir(tmp_path)
    from app.routers import import_data
    monkeypatch.setattr(import_data, "_preview_signature", lambda *_: "fixture-token")
    monkeypatch.setattr(import_data, "_run_import", lambda *_, inspect_only: {"total_rows": 1} if inspect_only else pytest.fail("Preview called writer"))
    app = FastAPI(); app.include_router(import_data.router)
    def db_override():
        with factory() as db: yield db
    app.dependency_overrides[database.get_db] = db_override
    with TestClient(app) as client:
        assert client.post("/api/import/" + path, headers=tokens[2],
                           files={"file": ("synthetic.xlsx", workbook_upload)}).status_code == 200
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(Notification)) == 0


def test_forecast_stays_personal_with_three_active_accounts(shared_accounts):
    engine, factory, _, _ = shared_accounts
    assert notify_completed(engine, 2, "forecast", "forecast:private")
    with factory() as db:
        rows = db.scalars(select(Notification)).all()
        assert len(rows) == 1 and rows[0].user_id == 2 and rows[0].type == "forecast_completed"


@pytest.mark.parametrize("path,body,expected", [
    ("role", {"role": "admin"}, "Quản trị viên (Admin)"),
    ("permissions", {"permissions": ["feature.dashboard"]}, "Tổng quan"),
])
def test_account_change_notifies_only_affected_user(shared_accounts, path, body, expected):
    _, factory, client, tokens = shared_accounts
    result = client.patch(f"/api/admin/users/1/{path}", json=body, headers=tokens[2])
    assert result.status_code == 200
    with factory() as db:
        rows = db.scalars(select(Notification)).all()
        assert len(rows) == 1 and rows[0].user_id == 1
        assert rows[0].type == "permissions_changed"
        assert "Quản trị viên Admin A" in rows[0].message and expected in rows[0].message
        assert rows[0].target_path is None
    assert client.get("/api/notifications/unread-count", headers=tokens[1]).json() == {"unread_count": 1}
    assert client.get("/api/notifications", headers=tokens[2]).json()["total"] == 0


@pytest.mark.parametrize("user_id,path,body", [
    (1, "permissions", {"permissions": ["feature.forecast", "feature.data_import", "feature.forecast"]}),
    (3, "role", {"role": "admin"}),  # Reapplying the legacy Admin role is a no-op.
    (1, "active", {"is_active": False}),
])
def test_no_effective_permission_change_or_unrelated_update_does_not_notify(shared_accounts, user_id, path, body):
    _, factory, client, tokens = shared_accounts
    assert client.patch(f"/api/admin/users/{user_id}/{path}", json=body, headers=tokens[2]).status_code == 200
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(Notification)) == 0


def test_same_role_preserves_explicit_permissions_and_sends_no_notification(shared_accounts):
    _, factory, client, tokens = shared_accounts
    with factory() as db:
        before = security.get_user_permissions(db, db.get(User, 1))
    response = client.patch("/api/admin/users/1/role", json={"role": "staff"}, headers=tokens[2])
    assert response.status_code == 200 and response.json()["permissions"] == before
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(Notification)) == 0


def test_self_permission_change_notifies_only_self(shared_accounts):
    _, factory, client, tokens = shared_accounts
    assert client.patch("/api/admin/users/2/permissions", json={"permissions": ["admin.assign_permissions"]}, headers=tokens[2]).status_code == 200
    with factory() as db:
        assert [n.user_id for n in db.scalars(select(Notification))] == [2]


@pytest.mark.parametrize("path,body,status", [
    ("role", {"role": "unknown"}, 400),
    ("permissions", {"permissions": ["invented.permission"]}, 400),
    ("permissions", {"permissions": ["admin.reset_password"]}, 400),
])
def test_rejected_permission_change_does_not_notify(shared_accounts, path, body, status):
    _, factory, client, tokens = shared_accounts
    assert client.patch(f"/api/admin/users/1/{path}", json=body, headers=tokens[2]).status_code == status
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(Notification)) == 0


def test_permission_business_commit_failure_never_notifies(shared_accounts, monkeypatch):
    _, factory, client, tokens = shared_accounts
    monkeypatch.setattr(factory.class_, "commit", Mock(side_effect=RuntimeError("synthetic commit failure")))
    with pytest.raises(RuntimeError, match="synthetic commit failure"):
        client.patch("/api/admin/users/1/role", json={"role": "admin"}, headers=tokens[2])
    with factory() as db:
        assert db.get(User, 1).role == "staff"
        assert db.scalar(select(func.count()).select_from(Notification)) == 0


def test_permission_notification_failure_does_not_rollback_account_change(shared_accounts, monkeypatch, caplog):
    _, factory, client, tokens = shared_accounts
    monkeypatch.setattr(NotificationService, "create", Mock(side_effect=RuntimeError("private sql diagnostic")))
    assert client.patch("/api/admin/users/1/role", json={"role": "admin"}, headers=tokens[2]).status_code == 200
    with factory() as db:
        assert db.get(User, 1).role == "admin"
        assert db.scalar(select(func.count()).select_from(Notification)) == 0
    assert "private sql diagnostic" not in caplog.text


def test_permission_event_retry_is_deduplicated(shared_accounts):
    engine, factory, _, _ = shared_accounts
    for _ in range(2):
        assert notify_permissions_changed(engine, 1, "Quản trị viên Admin A", old_role="staff", new_role="staff",
            old_permissions=[], new_permissions=["feature.dashboard"], event_key="permissions:one-event")
    with factory() as db:
        assert db.scalar(select(func.count()).select_from(Notification)) == 1


def test_v025_ddl_contract_and_missing_migration_behavior(sandbox, monkeypatch):
    root = Path(__file__).resolve().parents[1]
    sql = (root / "migrations/v025_notification_permissions.sql").read_text(encoding="utf-8")
    ddl = sql.split("-- BEGIN NOTIFICATION TYPE DDL\n", 1)[1].split("        -- END NOTIFICATION TYPE DDL", 1)[0]
    assert hashlib.sha256(ddl.encode()).hexdigest() == PERMISSIONS_SCHEMA_CHECKSUM
    assert "permissions_changed" in ddl and "CREATE TABLE" not in ddl
    assert sql.count(PERMISSIONS_SCHEMA_CHECKSUM) == 2 and SCHEMA_CHECKSUM in sql
    db = Mock()
    db.get_bind.return_value.dialect.name = "mssql"
    db.scalar.side_effect = [SCHEMA_CHECKSUM, None]
    from app.services.notification_service import NotificationSchemaRequired
    with pytest.raises(NotificationSchemaRequired, match="v025"):
        NotificationService(db, 1).create(NotificationCreate(type="permissions_changed", title="Quyền", message="Đã đổi"))
    db.add.assert_not_called()


@pytest.mark.parametrize("kind", ["pubmed", "providers"])
def test_reference_import_services_notify_after_real_commit_and_skip_reuse(shared_accounts, tmp_path, kind):
    """Real services/repositories, synthetic providers only; never calls the network."""
    engine, factory, _, _ = shared_accounts
    from app.database import Base
    from test_pubmed_api_service import article, FakePubMedClient, import_request as pubmed_request
    from test_medical_knowledge_multisource_import_fix_v1 import (
        FakeProvider, pubmed_record, pubmed_reference, import_request as reviewed_request,
    )
    from app.services.medical_evidence_provider import MedicalEvidenceProviderRegistry
    from app.services.medical_knowledge_pubmed_service import MedicalKnowledgePubMedService
    from app.services.medical_evidence_reviewed_service import MedicalEvidenceReviewedService
    Base.metadata.create_all(engine)
    with factory() as db:
        if kind == "pubmed":
            manifest = tmp_path / "synthetic-manifest.json"
            manifest.write_text('{"model_count":2,"disease_order":["1","4"]}', encoding="utf-8")
            service = MedicalKnowledgePubMedService(db, FakePubMedClient([article("12345678")]),
                                                   disease_manifest_path=manifest)
            run = lambda: service.import_pmids(pubmed_request("12345678"), added_by=2)
        else:
            registry = MedicalEvidenceProviderRegistry()
            registry.register(FakeProvider("PUBMED", [pubmed_record()]))
            service = MedicalEvidenceReviewedService(db, registry)
            service._validate_disease = lambda _: None
            run = lambda: service.import_sources(reviewed_request(pubmed_reference()), added_by=2)
        run()
        assert db.scalar(select(func.count()).select_from(Notification)) == 3
        run()  # Source/content/link already present: no misleading second notice.
        assert db.scalar(select(func.count()).select_from(Notification)) == 3
        assert {n.user_id for n in db.scalars(select(Notification))} == {1, 2, 3}


@pytest.mark.parametrize("permissions_checksum,base_checksum", [
    ("wrong", SCHEMA_CHECKSUM), (PERMISSIONS_SCHEMA_CHECKSUM, None),
])
def test_readiness_rejects_invalid_v025_or_missing_v024(permissions_checksum, base_checksum):
    from app.schema_readiness import require_sqlserver_schema
    from app.sqlserver_contract import CHECKSUM
    conn = Mock()
    conn.execute.return_value.first.return_value = (CHECKSUM,)
    def scalar(statement, params=None):
        if params:
            return {SCHEMA_VERSION: base_checksum, PERMISSIONS_SCHEMA_VERSION: permissions_checksum}[params['version']]
        return 1 if "graduation_sqlite_import_v1" in str(statement) else 0
    conn.scalar.side_effect = scalar
    engine = Mock()
    engine.connect.return_value.__enter__ = Mock(return_value=conn)
    engine.connect.return_value.__exit__ = Mock(return_value=False)
    with pytest.raises(RuntimeError, match="permission extension"):
        require_sqlserver_schema(engine)


def test_workbook_limit_applies_before_inspection_or_import_job(monkeypatch):
    from io import BytesIO
    from starlette.datastructures import UploadFile
    from fastapi import HTTPException
    from app.routers import import_data

    monkeypatch.setattr(import_data, "MAX_WORKBOOK_BYTES", 2)
    for route in (import_data.preview_import, import_data.confirm_import):
        with pytest.raises(HTTPException) as result:
            route("predict-current", UploadFile(BytesIO(b"abc"), filename="fixture.xlsx", size=3))
        assert result.value.status_code == 413


@pytest.mark.parametrize("limit", ["MAX_WORKBOOK_DIRECTORY_BYTES", "MAX_WORKBOOK_PARTS",
                                 "MAX_WORKBOOK_EXPANDED_BYTES", "MAX_WORKBOOK_PART_BYTES"])
def test_workbook_archive_limits_reject_before_reading_workbook_parts(monkeypatch, limit):
    from zipfile import ZipFile

    from fastapi import HTTPException
    from starlette.datastructures import UploadFile

    from app.routers import import_data

    contents = BytesIO()
    workbook = Workbook()
    workbook.active.append(["QA fixture"])
    workbook.save(contents)
    with ZipFile(contents) as archive:
        parts = archive.infolist()
    threshold = {
        "MAX_WORKBOOK_DIRECTORY_BYTES": 1,
        "MAX_WORKBOOK_PARTS": len(parts) - 1,
        "MAX_WORKBOOK_EXPANDED_BYTES": sum(part.file_size for part in parts) - 1,
        "MAX_WORKBOOK_PART_BYTES": max(part.file_size for part in parts) - 1,
    }[limit]
    monkeypatch.setattr(import_data, limit, threshold)

    def unexpected(*args, **kwargs):
        pytest.fail("Archive members must not be read before the resource checks")

    monkeypatch.setattr(ZipFile, "open", unexpected)
    for route in (import_data.preview_import, import_data.confirm_import):
        with pytest.raises(HTTPException) as result:
            route("predict-current", UploadFile(contents, filename="fixture.xlsx", size=contents.getbuffer().nbytes))
        assert result.value.status_code == 413
        assert contents.tell() == 0
