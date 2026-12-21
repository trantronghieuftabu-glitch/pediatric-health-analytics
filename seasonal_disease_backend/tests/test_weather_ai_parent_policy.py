"""5C isolated DB/auth/CAS/migration coverage; no local runtime DB or inference."""
from contextlib import contextmanager
from datetime import datetime, timedelta

from fastapi import FastAPI
from fastapi.testclient import TestClient
import pandas as pd
from pydantic import ValidationError
import pytest
from sqlalchemy import create_engine, event, func, inspect, select
from sqlalchemy.dialects import mssql
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session
from sqlalchemy.schema import CreateIndex, CreateTable

from app.database import Base, get_db
from app.models import DiseaseCode, DiseaseKnowledge, LoginSession, User, UserPermission
from app.routers import admin as admin_routes, auth as auth_routes, weather_ai_parent_policies as routes
from app.security import create_access_token, hash_password, user_has_permission
from app.services.weather_ai_count_catalog import COUNT_POLICY_BUNDLE, load_count_policy_catalog
from app.services.weather_ai_count_runtime import CountRuntimeError
from app.permissions import LEGACY_PARENT_MANAGEMENT as POLICY_PERMISSION
from app.services.weather_ai_parent_policy_service import PolicyAuthorizationError, PolicyConflictError, PolicyStorageError, PolicyValidationError, WeatherAIParentPolicyService
from app.weather_ai_parent_policy_models import WeatherAIParentDiseasePolicy as Policy, WeatherAIParentDiseasePolicyEvent as AuditEvent
from app.weather_ai_parent_policy_schemas import ParentPolicyUpdate
from migrations.v021_weather_ai_parent_policy import upgrade
from test_parent_trusted_reference_curation_service import offline_and_no_generation  # noqa: F401 - strict autouse network/provider/Auto guards

BASE = "/api/admin/weather-ai/parent-eligibility"
NEW_TABLES = {Policy.__tablename__, AuditEvent.__tablename__}


def make_engine(path):
    engine = create_engine(f"sqlite:///{path.as_posix()}", connect_args={"check_same_thread": False})
    @event.listens_for(engine, "connect")
    def fk(connection, _record): connection.execute("PRAGMA foreign_keys=ON")
    return engine


@pytest.fixture(scope="module")
def catalog():
    return load_count_policy_catalog()


@pytest.fixture(autouse=True)
def no_policy_inference(monkeypatch):
    import lightgbm as lgb
    def forbidden(*args, **kwargs): pytest.fail("Governance API must not run model inference/SHAP")
    monkeypatch.setattr(lgb.Booster, "predict", forbidden)


@pytest.fixture
def db(tmp_path):
    engine = make_engine(tmp_path / "policy.db")
    Base.metadata.create_all(engine)
    with Session(engine, expire_on_commit=False) as session:
        session.add_all([
            User(id=1, username="legacy", password_hash="fixture", role="admin", is_active=True),
            User(id=2, username="authorized", password_hash="fixture", role="admin", is_active=True),
            User(id=3, username="restricted", password_hash="fixture", role="admin", is_active=True),
            User(id=4, username="staff", password_hash="fixture", role="staff", is_active=True),
            User(id=5, username="inactive", password_hash="fixture", role="admin", is_active=False),
        ])
        session.add_all([
            UserPermission(user_id=2, permission_code=POLICY_PERMISSION),
            UserPermission(user_id=3, permission_code="admin.create_user"),
            UserPermission(user_id=4, permission_code=POLICY_PERMISSION),  # role still denies
            LoginSession(id=1, user_id=2, last_seen_at=datetime(2020, 1, 1)),
            LoginSession(id=2, user_id=2, revoked_at=datetime(2020, 1, 1)),
            LoginSession(id=3, user_id=4),
        ])
        session.commit()
        yield session
    engine.dispose()


@pytest.fixture
def service(db, catalog):
    return WeatherAIParentPolicyService(db, catalog)


@pytest.fixture
def client(db):
    app = FastAPI()  # no production lifespan
    app.include_router(routes.router)
    app.include_router(admin_routes.router)
    app.include_router(auth_routes.router)
    from app.routers import public
    app.include_router(public.router)
    app.dependency_overrides[get_db] = lambda: db
    with TestClient(app) as client:
        yield client


def auth(username="authorized", **claims):
    return {"Authorization": "Bearer " + create_access_token({"sub": username, **claims})}


def payload(enabled=True, version=0, reason="  Quyết định do Admin nhập  "):
    return ParentPolicyUpdate(enabled=enabled, expected_version=version, reason=reason)


def counts(db):
    return tuple(db.scalar(select(func.count()).select_from(model)) for model in (Policy, AuditEvent))


@contextmanager
def strict_read_only(db, monkeypatch):
    calls = {"flush": 0, "commit": 0}
    def no_flush(*_args, **_kwargs):
        calls["flush"] += 1
        raise AssertionError("Read attempted flush")
    def no_commit(*_args, **_kwargs):
        calls["commit"] += 1
        raise AssertionError("Read attempted commit")
    statements = []
    def track(_conn, _cursor, sql, *_args):
        statements.append(sql)
        assert sql.lstrip().upper().startswith("SELECT"), sql
    with monkeypatch.context() as patch:
        patch.setattr(db, "flush", no_flush)
        patch.setattr(db, "commit", no_commit)
        event.listen(db.bind, "before_cursor_execute", track)
        try: yield calls, statements
        finally: event.remove(db.bind, "before_cursor_execute", track)
    assert calls == {"flush": 0, "commit": 0}


def test_read_missing_all221_enabled_no_insert_or_autoflush(service, db, monkeypatch):
    db.add(DiseaseCode(icd_code="PENDING", disease_name="unrelated"))
    with strict_read_only(db, monkeypatch):
        result = service.list_policies()
        one = service.get_policy("169")
        assert result.total == len(result.items) == 221
        assert all(item.enabled and item.policy_version == 0 and not item.explicit_policy for item in result.items)
        assert one.enabled and one.policy_version == 0 and not one.explicit_policy
        assert service.history("169").events == []
        assert len(service.get_parent_eligibility_snapshot().enabled_ids) == 221
    db.rollback()
    assert counts(db) == (0, 0)


def test_missing_policy_can_be_hidden_first_and_reenabled_with_cas_history(service, db):
    assert service.get_policy("169").enabled
    hidden = service.set_policy("169", payload(False), actor_id=2)
    assert not hidden.enabled and hidden.explicit_policy and hidden.policy_version == 1
    assert "169" not in service.get_parent_eligibility_snapshot().enabled_ids
    shown = service.set_policy("169", payload(True, 1), actor_id=2)
    assert shown.enabled and shown.policy_version == 2
    assert len(service.get_parent_eligibility_snapshot().enabled_ids) == 221
    assert [(e.old_enabled, e.new_enabled) for e in service.history("169").events] == [(None, False), (False, True)]
    assert counts(db) == (1, 2)  # no default-policy seed


@pytest.mark.parametrize("operation", ["list_policies", "get_parent_eligibility_snapshot"])
def test_default_visible_never_converts_storage_failure_into_missing_policy(service, monkeypatch, operation):
    def fail(*args): raise SQLAlchemyError("private storage failure")
    monkeypatch.setattr(service.repository, "list_states", fail)
    with pytest.raises(PolicyStorageError): getattr(service, operation)()


def test_cas_create_update_disable_reason_history_actor(service, db):
    first = service.set_policy("169", payload(), actor_id=2)
    assert first.enabled and first.policy_version == 1 and first.explicit_policy
    assert first.reason == "Quyết định do Admin nhập" and first.created_by == first.updated_by == 2
    second = service.set_policy("169", payload(True, 1, "Lý do mới"), actor_id=1)
    assert second.policy_version == 2 and second.created_by == 2 and second.updated_by == 1
    third = service.set_policy("169", payload(False, 2, "Tạm ngừng"), actor_id=2)
    history = service.history("169").events
    assert not third.enabled and third.policy_version == 3
    assert [(e.old_enabled, e.new_enabled, e.old_version, e.new_version, e.actor_user_id) for e in history] == [(None, True, 0, 1, 2), (True, True, 1, 2, 1), (True, False, 2, 3, 2)]
    assert counts(db) == (1, 3)


@pytest.mark.parametrize("reason", [None, "", " \n\t ", "  Optional reason  ", "x" * 1000])
def test_hide_optional_reason_records_null_or_trimmed_reason_with_cas_history(client, db, reason):
    body = {"enabled": False, "expected_version": 0}
    if reason is not None:
        body["reason"] = reason
    expected = reason.strip() or None if isinstance(reason, str) else None
    response = client.patch(BASE + "/169", headers=auth(), json=body)
    assert response.status_code == 200, response.text
    assert response.json()["reason"] == expected and response.json()["policy_version"] == 1
    event = client.get(BASE + "/169/history", headers=auth()).json()["events"][0]
    assert event["reason"] == expected and event["actor_user_id"] == 2 and event["created_at"]
    assert (event["old_version"], event["new_version"], event["new_enabled"]) == (0, 1, False)
    assert client.patch(BASE + "/169", headers=auth(), json=body).status_code == 409
    assert counts(db) == (1, 1)
    restored = client.patch(BASE + "/169", headers=auth(), json={"enabled": True, "expected_version": 1, "reason": "Restore"})
    assert restored.status_code == 200 and restored.json()["policy_version"] == 2
    assert client.get(BASE + "/169/history", headers=auth()).json()["events"][0] == event


@pytest.mark.parametrize("reason", [None, "x" * 1001, 123])
def test_optional_hide_reason_still_rejects_invalid_values(client, db, reason):
    if reason is None:
        # Enabling remains explicit and requires a nonempty reason.
        body = {"enabled": True, "expected_version": 0, "reason": None}
    else:
        body = {"enabled": False, "expected_version": 0, "reason": reason}
    assert client.patch(BASE + "/169", headers=auth(), json=body).status_code == 422
    assert counts(db) == (0, 0)


def test_explicit_json_null_hide_reason(client, db):
    response = client.patch(BASE + "/169", headers=auth(), json={"enabled": False, "expected_version": 0, "reason": None})
    assert response.status_code == 200 and response.json()["reason"] is None
    assert client.get(BASE + "/169/history", headers=auth()).json()["events"][0]["reason"] is None
    assert counts(db) == (1, 1)


@pytest.mark.parametrize("not_upgraded", [Policy.__tablename__, AuditEvent.__tablename__])
def test_missing_optional_reason_schema_has_specific_503_before_any_write(client, db, monkeypatch, not_upgraded):
    from app.services import weather_ai_parent_policy_service as policy_module
    class ExistingSchema:
        def get_columns(self, table):
            return [{"name": "reason", "nullable": table != not_upgraded}]
    monkeypatch.setattr(policy_module, "inspect", lambda *_: ExistingSchema())
    response = client.patch(BASE + "/169", headers=auth(), json={"enabled": False, "expected_version": 0, "reason": None})
    assert response.status_code == 503
    assert response.json()["detail"]["code"] == "COUNT_POLICY_SCHEMA_UPGRADE_REQUIRED"
    assert counts(db) == (0, 0)
    # An actual reason does not require the new nullable-column capability.
    assert client.patch(BASE + "/169", headers=auth(), json={"enabled": False, "expected_version": 0, "reason": "Named decision"}).status_code == 200


@pytest.mark.parametrize("stale", [0, 1, 9])
def test_cas_stale_no_changes_or_extra_event(service, db, stale):
    service.set_policy("169", payload(), actor_id=2)
    service.set_policy("169", payload(False, 1), actor_id=2)
    before = service.get_policy("169").model_dump()
    with pytest.raises(PolicyConflictError): service.set_policy("169", payload(True, stale), actor_id=2)
    assert service.get_policy("169").model_dump() == before and counts(db) == (1, 2)


@pytest.mark.parametrize("version", [1, 100])
def test_cas_absent_nonzero_version_conflict(service, db, version):
    with pytest.raises(PolicyConflictError): service.set_policy("169", payload(True, version), actor_id=2)
    assert counts(db) == (0, 0)


@pytest.mark.parametrize("initial", [True, False])
def test_cas_competing_transactions_do_not_overwrite(service, db, catalog, monkeypatch, initial):
    # Pause A after its read; independent transaction B commits before A's SQL.
    # Both insert-unique and conditional UPDATE races use real database writes.
    if not initial: service.set_policy("169", payload(), actor_id=2)
    method = "create" if initial else "compare_and_swap"
    original = getattr(service.repository, method)
    def interleave(*args, **kwargs):
        with Session(db.bind) as other:
            WeatherAIParentPolicyService(other, catalog).set_policy("169", payload(False, 0 if initial else 1, "Admin B won"), actor_id=1)
        return original(*args, **kwargs)
    monkeypatch.setattr(service.repository, method, interleave)
    with pytest.raises(PolicyConflictError):
        service.set_policy("169", payload(True, 0 if initial else 1, "Stale Admin A"), actor_id=2)
    result = service.get_policy("169")
    assert not result.enabled and result.reason == "Admin B won" and result.policy_version == (1 if initial else 2)
    assert counts(db) == (1, 1 if initial else 2)


@pytest.mark.parametrize("existing", [False, True])
@pytest.mark.parametrize("failure", ["event_constraint", "after_event_flush", "commit"])
def test_cas_policy_event_atomic_rollback(service, db, monkeypatch, existing, failure):
    if existing: service.set_policy("169", payload(), actor_id=2)
    before = service.get_policy("169").model_dump()
    if failure == "event_constraint":
        append = service.repository.append_event
        def fail(**values):
            values["actor_user_id"] = 999999
            append(**values)  # actual FK failure after policy SQL
        monkeypatch.setattr(service.repository, "append_event", fail)
    elif failure == "after_event_flush":
        append = service.repository.append_event
        def fail(**values):
            append(**values)
            raise SQLAlchemyError("injected after real event flush")
        monkeypatch.setattr(service.repository, "append_event", fail)
    else:
        monkeypatch.setattr(db, "commit", lambda: (_ for _ in ()).throw(SQLAlchemyError("commit failed")))
    with pytest.raises(PolicyStorageError): service.set_policy("169", payload(False, 1 if existing else 0), actor_id=2)
    assert service.get_policy("169").model_dump() == before and counts(db) == ((1, 1) if existing else (0, 0))


@pytest.mark.parametrize("method", ["list", "get", "snapshot", "history"])
def test_storage_failure_never_all_enabled(service, monkeypatch, method):
    name = {"list":"list_states", "get":"get_state", "snapshot":"list_states", "history":"history"}[method]
    monkeypatch.setattr(service.repository, name, lambda *args: (_ for _ in ()).throw(SQLAlchemyError("unavailable")))
    with pytest.raises(PolicyStorageError):
        {"list":service.list_policies, "get":lambda:service.get_policy("169"), "snapshot":service.get_parent_eligibility_snapshot, "history":lambda:service.history("169")}[method]()


def test_support_independent_from_eligibility(service, catalog):
    low = next(item for item in catalog.diseases if item.support.support_group == "very_low_support")
    high = next(item for item in catalog.diseases if item.support.support_group == "very_high_support")
    assert service.get_policy(high.disease_group_id).enabled
    service.set_policy(low.disease_group_id, payload(), actor_id=2)
    service.set_policy(high.disease_group_id, payload(False), actor_id=2)
    assert set(service.get_parent_eligibility_snapshot().enabled_ids) == set(catalog.by_id) - {high.disease_group_id}
    assert service.get_policy(low.disease_group_id).support_group == "very_low_support"
    assert not service.get_policy(high.disease_group_id).enabled


def test_snapshot_revision_deterministic_fresh_each_read(service, db, catalog):
    empty = service.get_parent_eligibility_snapshot()
    assert empty == service.get_parent_eligibility_snapshot() and len(empty.enabled_ids) == 221
    service.set_policy("169", payload(), actor_id=2)
    enabled = service.get_parent_eligibility_snapshot()
    assert enabled.enabled_ids == empty.enabled_ids and enabled.revision != empty.revision
    with Session(db.bind) as other:
        WeatherAIParentPolicyService(other, catalog).set_policy("169", payload(False, 1), actor_id=1)
    disabled = service.get_parent_eligibility_snapshot()
    assert set(disabled.enabled_ids) == set(empty.enabled_ids) - {"169"} and disabled.revision != enabled.revision


def test_disease_code_actual_reimport_does_not_reset_policy(service, db, tmp_path):
    from app.services.import_service import import_disease_codes
    service.set_policy("169", payload(), actor_id=2)
    before = service.get_policy("169").model_dump()
    for codes in [("J18", "J18.9"), ("X99",)]:
        path = tmp_path / "DS-MaBenh.xlsx"
        pd.DataFrame([{"MAICD":code, "TENICD":"Tên đổi", "TENNHOMICD":"Tên nhóm khác", "IDNHOMICD":"169"} for code in codes]).to_excel(path, sheet_name="DS-MaBenh", index=False)
        import_disease_codes(db, str(path))
        assert service.get_policy("169").model_dump() == before and counts(db) == (1, 1)
    assert not any(fk.target_fullname.startswith("disease_codes") for table in (Policy.__table__, AuditEvent.__table__) for fk in table.foreign_keys)


@pytest.mark.parametrize("actor", [3, 4, 5, 999, "2"])
def test_service_actor_revalidates_permission_role_active(service, db, actor):
    with pytest.raises(PolicyAuthorizationError): service.set_policy("169", payload(), actor_id=actor)
    assert counts(db) == (0, 0)


@pytest.mark.parametrize("disease", ["999999", "0169", "", "J18", "Viêm phổi"])
def test_validation_exact_canonical_id(service, db, disease):
    with pytest.raises(PolicyValidationError): service.set_policy(disease, payload(), actor_id=2)
    assert counts(db) == (0, 0)


def test_validation_wrong_family_and_pending_mutation(service, db):
    with pytest.raises(PolicyValidationError): service.get_parent_eligibility_snapshot("v3")
    with pytest.raises(PolicyValidationError): service.set_policy("169", payload(), actor_id=2, model_family="v3")
    db.add(DiseaseCode(icd_code="UNRELATED"))
    with pytest.raises(PolicyValidationError): service.set_policy("169", payload(), actor_id=2)
    db.rollback()
    assert counts(db) == (0, 0)


@pytest.mark.parametrize("field,value", [("reason", ""), ("reason", "  \n\t"), ("reason", "x"*1001), ("reason", 123), ("expected_version", -1), ("expected_version", True), ("expected_version", "0"), ("enabled", "true"), ("actor_user_id", 1)])
def test_validation_strict_reason_version_boolean_actor(field, value):
    body = payload().model_dump(); body[field] = value
    with pytest.raises(ValidationError): ParentPolicyUpdate(**body)


@pytest.mark.parametrize("method,path", [("GET", ""), ("GET", "/169"), ("GET", "/169/history"), ("PATCH", "/169")])
@pytest.mark.parametrize("user,expected", [(None,401), ("staff",403), ("restricted",403), ("inactive",401), ("missing",401)])
def test_auth_every_route_boundary(client, db, method, path, user, expected):
    response = client.request(method, BASE+path, headers=auth(user) if user else {}, json=payload().model_dump() if method == "PATCH" else None)
    assert response.status_code == expected and counts(db) == (0, 0)


@pytest.mark.parametrize("user", ["legacy", "authorized"])
def test_auth_authorized_and_legacy_admin_semantics(client, db, user):
    listing = client.get(BASE, headers=auth(user))
    assert listing.status_code == 200 and listing.json()["total"] == 221
    response = client.patch(BASE+"/169", headers=auth(user), json=payload().model_dump())
    assert response.status_code == 200 and response.json()["policy_version"] == 1
    assert response.json()["updated_by"] == (1 if user == "legacy" else 2)
    assert counts(db) == (1, 1)


@pytest.mark.parametrize("claims", [{"sid":2}, {"sid":9999}, {"sid":3}, {"role":"admin"}])
def test_auth_revoked_missing_owner_and_role_spoof(client, db, claims):
    user = "staff" if "role" in claims else "authorized"
    expected = 403 if "role" in claims else 401
    assert client.patch(BASE+"/169", headers=auth(user, **claims), json=payload().model_dump()).status_code == expected
    assert counts(db) == (0, 0)


@pytest.mark.parametrize("token", ["malformed", "expired"])
def test_auth_invalid_expired_tokens(client, db, token):
    value = create_access_token({"sub":"authorized", "sid":1}, expires_delta=timedelta(seconds=-1)) if token == "expired" else "invalid.token.signature"
    assert client.get(BASE, headers={"Authorization":"Bearer "+value}).status_code == 401
    assert counts(db) == (0, 0)


def test_auth_get_sid_pending_state_zero_flush_commit_and_no_touch(client, db, monkeypatch):
    db.add(DiseaseCode(icd_code="PENDING"))
    with strict_read_only(db, monkeypatch) as (calls, statements):
        for suffix in ("", "/169", "/169/history"):
            assert client.get(BASE+suffix, headers=auth(sid=1)).status_code == 200
        with db.no_autoflush:
            assert db.scalar(select(LoginSession.last_seen_at).where(LoginSession.id == 1)) == datetime(2020,1,1)
    db.rollback()
    assert calls == {"flush":0,"commit":0} and statements and counts(db) == (0, 0)


def test_auth_mutation_keeps_existing_session_touch(client, db):
    assert client.patch(BASE+"/169", headers=auth(sid=1), json=payload().model_dump()).status_code == 200
    assert db.scalar(select(LoginSession.last_seen_at).where(LoginSession.id == 1)) > datetime(2020,1,1)


def test_api_conflict_validation_and_actor_not_client(client, db):
    body = payload().model_dump()
    assert client.patch(BASE+"/169", headers=auth(), json={**body,"actor_user_id":1}).status_code == 422
    assert client.patch(BASE+"/999999", headers=auth(), json=body).status_code == 422
    assert client.patch(BASE+"/169?model_family=v3", headers=auth(), json=body).status_code == 422
    assert counts(db) == (0, 0)
    assert client.patch(BASE+"/169", headers=auth(), json=body).status_code == 200
    assert client.patch(BASE+"/169", headers=auth(), json=body).status_code == 409
    assert counts(db) == (1, 1)


@pytest.mark.parametrize("failure", ["metadata", "storage"])
def test_api_catalog_or_db_failure_503_fail_closed(client, db, monkeypatch, failure):
    if failure == "metadata":
        monkeypatch.setattr(routes, "load_count_policy_catalog", lambda: (_ for _ in ()).throw(CountRuntimeError("COUNT_BUNDLE_MISSING")))
    else:
        monkeypatch.setattr(routes.WeatherAIParentPolicyService, "list_policies", lambda *args: (_ for _ in ()).throw(PolicyStorageError("secret DB path")))
    result = client.get(BASE, headers=auth())
    assert result.status_code == 503 and "secret" not in result.text and counts(db) == (0, 0)


def test_catalog_failure_does_not_affect_count_public_options(client, monkeypatch):
    from app.routers import public
    from app import config
    monkeypatch.setattr(config, "WEATHER_AI_COUNT_V2_PARENT_ENABLED", True)
    monkeypatch.setattr(routes, "load_count_policy_catalog", lambda: (_ for _ in ()).throw(CountRuntimeError("COUNT_BUNDLE_MISSING")))
    assert client.get(BASE, headers=auth()).status_code == 503
    response = client.get("/api/public/weather-options")
    assert response.status_code == 200 and response.json()["age_groups"] and response.json()["ranking_universe"] == 221


def test_catalog_pinned_metadata_only_without_native_or_research(tmp_path, monkeypatch):
    import lightgbm as lgb
    import shutil
    for name in ("manifest.json", "disease_catalog.json"): shutil.copyfile(COUNT_POLICY_BUNDLE/name, tmp_path/name)
    monkeypatch.setattr(lgb, "Booster", lambda *a, **kw: pytest.fail("Policy must not load native models"))
    value = load_count_policy_catalog(tmp_path)
    assert len(value.diseases) == len(value.by_id) == 221
    with pytest.raises(TypeError): value.by_id["arbitrary"] = value.diseases[0]
    assert len(list(tmp_path.iterdir())) == 2


@pytest.mark.parametrize("failure", ["missing", "manifest_tamper", "catalog_tamper", "catalog_missing"])
def test_catalog_missing_or_tampered_fails_closed(tmp_path, failure):
    import shutil
    if failure != "missing":
        for name in ("manifest.json", "disease_catalog.json"): shutil.copyfile(COUNT_POLICY_BUNDLE/name, tmp_path/name)
        if failure.endswith("tamper"):
            path = tmp_path/("manifest.json" if failure.startswith("manifest") else "disease_catalog.json")
            path.write_text("{}", encoding="utf-8")
        else: (tmp_path/"disease_catalog.json").unlink()
    with pytest.raises(CountRuntimeError): load_count_policy_catalog(tmp_path)


def test_account_permissions_catalog_and_restricted_admin_unchanged(client, db):
    assert client.get("/api/admin/permissions", headers=auth("legacy")).status_code == 200
    assert POLICY_PERMISSION in [p["code"] for p in client.get("/api/admin/permissions", headers=auth("legacy")).json()["permissions"]]
    assert not user_has_permission(db, db.get(User,3), POLICY_PERMISSION)
    assert client.get("/api/admin/users", headers=auth("staff")).status_code == 403
    assert client.patch("/api/admin/users/4/active", headers=auth("restricted"), json={"is_active":False}).status_code == 403
    assert client.patch("/api/admin/users/4/active", headers=auth("legacy"), json={"is_active":False}).status_code == 200
    assert not db.get(User,4).is_active


def test_account_actual_login_me_logout_revocation_still_works(client, db):
    db.get(User,2).password_hash = hash_password("fixture-password-only")
    db.commit()
    response = client.post("/api/auth/login", data={"username":"authorized","password":"fixture-password-only"})
    assert response.status_code == 200
    headers={"Authorization":"Bearer "+response.json()["access_token"]}
    assert client.get("/api/auth/me", headers=headers).status_code == 200
    assert client.get(BASE, headers=headers).status_code == 200
    sessions = client.get("/api/auth/sessions", headers=headers).json()
    session_id = next(item["id"] for item in sessions if item["is_current"])
    assert client.post(f"/api/auth/sessions/{session_id}/revoke", headers=headers).status_code == 200
    assert client.get(BASE, headers=headers).status_code == 401


def test_event_append_only_orm_contract(service, db):
    service.set_policy("169", payload(), actor_id=2)
    row = db.scalar(select(AuditEvent))
    row.reason = "tampered"
    with pytest.raises(ValueError, match="append-only"): db.flush()
    db.rollback()
    db.delete(db.scalar(select(AuditEvent)))
    with pytest.raises(ValueError, match="append-only"): db.flush()
    db.rollback()
    assert counts(db) == (1, 1)


@pytest.mark.parametrize("mutation", ["duplicate", "wrong_family", "version_zero", "blank_reason"])
def test_schema_constraints_enforced(service, db, mutation):
    service.set_policy("169", payload(), actor_id=2)
    original = db.scalar(select(Policy))
    values = dict(model_family="count_v2",disease_group_id="169",enabled=False,version=1,reason="Reason",created_by=2,updated_by=2)
    if mutation == "duplicate": db.add(Policy(**values))
    elif mutation == "wrong_family": original.model_family = "v3"
    elif mutation == "version_zero": original.version = 0
    else: original.reason = "   "
    with pytest.raises(IntegrityError): db.flush()
    db.rollback()
    assert service.get_policy("169").enabled and counts(db) == (1, 1)


def test_schema_server_default_is_false(db):
    # Deliberately bypass Python defaults to verify the actual SQL server default.
    db.connection().exec_driver_sql(
        "INSERT INTO weather_ai_parent_disease_policies (model_family,disease_group_id,reason,created_by,updated_by,created_at,updated_at) VALUES ('count_v2','169','SQL default check',2,2,CURRENT_TIMESTAMP,CURRENT_TIMESTAMP)"
    )
    row = db.execute(select(Policy.enabled,Policy.version)).one()
    assert row == (False,1)
    db.rollback()


def test_migration_fresh_repeat_indexes_constraints_no_seed(tmp_path):
    engine = make_engine(tmp_path/"fresh.db")
    upgrade(engine); upgrade(engine)
    assert set(inspect(engine).get_table_names()) == NEW_TABLES
    inspector = inspect(engine)
    assert {tuple(c["column_names"]) for c in inspector.get_unique_constraints(Policy.__tablename__)} == {("model_family", "disease_group_id")}
    assert {i["name"] for i in inspector.get_indexes(Policy.__tablename__)} == {"ix_weather_parent_policy_family_enabled"}
    assert {i["name"] for i in inspector.get_indexes(AuditEvent.__tablename__)} == {"ix_weather_parent_event_actor_time"}
    assert len(inspector.get_check_constraints(Policy.__tablename__)) >= 5
    with Session(engine) as db: assert counts(db) == (0,0)
    engine.dispose()


def test_migration_existing_schema_and_data_preserved(tmp_path):
    engine = make_engine(tmp_path/"existing.db")
    Base.metadata.create_all(engine, tables=[t for t in Base.metadata.sorted_tables if t.name not in NEW_TABLES])
    with Session(engine) as db:
        db.add_all([User(username="retained",password_hash="unused",role="admin"), DiseaseKnowledge(disease_group="Retained",title="Retained guide",symptoms="symptoms",prevention="care",warning_signs="warning"), DiseaseCode(icd_code="J18",group_id="169",disease_name="retained")])
        db.commit()
    def old_state():
        with engine.connect() as conn:
            return {t.name:conn.execute(select(t)).all() for t in Base.metadata.sorted_tables if t.name not in NEW_TABLES}
    before_tables = set(inspect(engine).get_table_names()); before = old_state()
    upgrade(engine); upgrade(engine)
    assert set(inspect(engine).get_table_names()) == before_tables | NEW_TABLES
    assert old_state() == before
    with Session(engine) as db: assert counts(db) == (0,0)
    engine.dispose()


def test_migration_connection_and_mid_ddl_rollback_or_safe_retry(tmp_path, monkeypatch):
    engine = make_engine(tmp_path/"failed.db")
    def fail(*args, **kwargs): raise SQLAlchemyError("mid-DDL fault")
    with monkeypatch.context() as patch:
        patch.setattr(AuditEvent.__table__, "create", fail)
        with pytest.raises(SQLAlchemyError): upgrade(engine)
    # SQLite legacy driver may retain CREATE TABLE after rollback; checkfirst retry
    # recovers empty additive state. Explicit caller BEGIN supports atomic DDL.
    assert set(inspect(engine).get_table_names()) <= NEW_TABLES
    with engine.begin() as connection:
        upgrade(connection)
        assert connection.in_transaction()
    with Session(engine) as db: assert counts(db) == (0,0)
    second = make_engine(tmp_path/"atomic-ddl.db")
    with second.connect() as connection:
        connection.exec_driver_sql("BEGIN")
        with monkeypatch.context() as patch:
            patch.setattr(AuditEvent.__table__, "create", fail)
            with pytest.raises(SQLAlchemyError): upgrade(connection)
        connection.rollback()
    assert inspect(second).get_table_names() == []
    engine.dispose(); second.dispose()


def test_migration_mssql_ddl_and_registration_without_database():
    for table in (Policy.__table__, AuditEvent.__table__):
        ddl = str(CreateTable(table).compile(dialect=mssql.dialect()))
        assert "CREATE TABLE" in ddl and "NO ACTION" in ddl and "NVARCHAR(1000)" in ddl
        for index in table.indexes: assert "CREATE INDEX" in str(CreateIndex(index).compile(dialect=mssql.dialect()))
    import app.main as main
    assert main.upgrade_weather_ai_parent_policy is upgrade
    paths = main.app.openapi()["paths"]
    assert BASE in paths and BASE+"/{disease_id}" in paths
    assert not any("eligibility" in path and path.startswith("/api/public/") for path in paths)
    assert "/api/public/parent-count-v2" in paths
    from app import config
    assert config.WEATHER_AI_COUNT_V2_PARENT_ENABLED is False
    assert "/api/public/parent-risk" in paths


def test_migration_actual_lifecycle_temp_database_repeat_preserves_policy(tmp_path, monkeypatch, catalog):
    from sqlalchemy.orm import sessionmaker
    import app.main as main
    engine = make_engine(tmp_path/"startup-only-temp.db")
    sessions = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)
    monkeypatch.setattr(main, "engine", engine)
    monkeypatch.setattr(main, "SessionLocal", sessions)
    monkeypatch.setattr(main, "WEATHER_AI_COUNT_V2_PARENT_ENABLED", False)
    monkeypatch.setattr(main, "recover_interrupted_auto_medical_knowledge_jobs", lambda: None)
    async def idle(stop): await stop.wait()
    monkeypatch.setattr(main, "run_auto_medical_knowledge_worker", idle)
    monkeypatch.setattr(main, "run_reference_discovery_worker", idle)
    calls = []
    def record(bind):
        assert bind is engine
        calls.append(True)
        upgrade(bind)
    monkeypatch.setattr(main, "upgrade_weather_ai_parent_policy", record)
    with TestClient(main.app) as client:
        assert client.get("/").status_code == 200
    with sessions() as db:
        assert counts(db) == (0,0)
        db.add(User(id=100, username="temp-admin", role="admin", password_hash="unused", is_active=True))
        db.add(DiseaseKnowledge(disease_group="Retained",title="Guide",symptoms="symptoms",prevention="care",warning_signs="warning"))
        db.commit()
        WeatherAIParentPolicyService(db,catalog).set_policy("169",payload(),actor_id=100)
    with TestClient(main.app) as client:
        assert client.get("/").status_code == 200
    assert len(calls) == 2
    with sessions() as db:
        assert counts(db) == (1,1)
        assert len(WeatherAIParentPolicyService(db,catalog).get_parent_eligibility_snapshot().enabled_ids) == 221
        assert db.scalar(select(DiseaseKnowledge.symptoms)) == "symptoms"
        assert db.get(User,100).is_active
    engine.dispose()
