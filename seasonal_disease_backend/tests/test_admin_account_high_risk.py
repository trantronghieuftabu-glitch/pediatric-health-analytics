"""Real Admin/Auth routers, synthetic accounts and SQLite memory only."""
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event
from sqlalchemy.orm import sessionmaker
from sqlalchemy.pool import StaticPool

from app import database, security
from app.models import LoginSession, User, UserPermission, UserProfile
from app.routers import admin, auth

PASSWORD = "isolated-fixture-password"


@pytest.fixture()
def sandbox(monkeypatch):
    def block_real_database(*_args, **_kwargs):
        raise AssertionError("Real Graduation database access is forbidden")

    event.listen(database.engine, "do_connect", block_real_database)
    monkeypatch.setattr(security, "SECRET_KEY", "isolated-test-signing-key-not-a-real-credential-2026")
    # Windows asyncio needs a private loopback socketpair. No external/service I/O.
    import socket
    original_connect = socket.socket.connect

    def guarded_connect(sock, address):
        assert address[0] in {"127.0.0.1", "::1"} and address[1] not in {8000, 5173, 11434}
        return original_connect(sock, address)

    monkeypatch.setattr(socket.socket, "connect", guarded_connect)
    engine = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    factory = sessionmaker(bind=engine, autoflush=False)
    for model in (User, UserPermission, UserProfile, LoginSession):
        model.__table__.create(engine)
    with factory() as db:
        password_hash = security.hash_password(PASSWORD)
        accounts = [
            (1, "admin", "admin", []),
            (2, "staff", "staff", ["feature.dashboard"]),
            (3, "restricted", "admin", ["admin.assign_permissions"]),
            (4, "other", "staff", ["feature.dashboard"]),
            (5, "explicit", "admin", ["admin.create_user", "admin.reset_password"]),
        ]
        for uid, username, role, grants in accounts:
            db.add(User(id=uid, username=username, role=role, password_hash=password_hash, is_active=True))
            db.flush()
            db.add_all(UserPermission(user_id=uid, permission_code=code) for code in grants)
        db.commit()
    app = FastAPI()
    app.include_router(admin.router)
    app.include_router(auth.router)

    def isolated_db():
        with factory() as db:
            yield db

    app.dependency_overrides[database.get_db] = isolated_db
    try:
        with TestClient(app, raise_server_exceptions=False) as client:
            yield client, factory
    finally:
        engine.dispose()
        event.remove(database.engine, "do_connect", block_real_database)


def headers(username="admin"):
    return {"Authorization": "Bearer " + security.create_access_token({"sub": username})}


def login(client, username="staff", password=PASSWORD):
    response = client.post("/api/auth/login", data={"username": username, "password": password})
    assert response.status_code == 200
    return {"Authorization": "Bearer " + response.json()["access_token"]}


def bulk(**overrides):
    return {"username_prefix": "fixture", "count": 2, "password": PASSWORD, "role": "staff",
            "permissions": ["feature.dashboard"], "full_name_prefix": "Fixture", "position": "Test only", **overrides}


def counts(factory):
    with factory() as db:
        return tuple(db.query(model).count() for model in (User, UserPermission, UserProfile))


def test_create_permission_does_not_authorize_initial_grants_or_admin_role(sandbox):
    client, factory = sandbox
    path = "/api/admin/users"
    staff = {"username": "new-staff", "password": PASSWORD, "role": "staff", "permissions": []}
    before = counts(factory)
    for overrides in (
        {"permissions": ["feature.parent_disease_references"]},
        {"role": "admin", "permissions": ["admin.assign_permissions"]},
    ):
        response = client.post(path, headers=headers("explicit"), json={**staff, **overrides})
        assert response.status_code == 403
        assert counts(factory) == before

    response = client.post(path, headers=headers("explicit"), json=staff)
    assert response.status_code == 200
    assert response.json()["permissions"] == []


@pytest.mark.parametrize("actor,expected", [(None, 401), ("staff", 403), ("restricted", 403), ("admin", 200), ("explicit", 403)])
def test_bulk_authority_and_persisted_accounts(sandbox, actor, expected):
    client, factory = sandbox
    before = counts(factory)
    response = client.post("/api/admin/users/bulk", headers=headers(actor) if actor else {}, json=bulk())
    assert response.status_code == expected
    if expected != 200:
        assert counts(factory) == before
        return
    assert [row["username"] for row in response.json()["created"]] == ["fixture001", "fixture002"]
    with factory() as db:
        created = db.query(User).filter(User.username.like("fixture%")).order_by(User.username).all()
        assert len(created) == 2
        for user in created:
            assert user.role == "staff" and user.is_active
            assert security.verify_password(PASSWORD, user.password_hash)
            assert security.get_user_permissions(db, user) == ["feature.dashboard"]
            assert db.query(UserProfile).filter_by(user_id=user.id).one().position == "Test only"


@pytest.mark.parametrize("invalid", [
    {"username_prefix": "   "}, {"count": 0}, {"count": 501}, {"count": 1.5},
    {"password": "short"}, {"role": "invented"}, {"permissions": []},
    {"permissions": ["unknown.permission"]}, {"permissions": ["admin.reset_password"]},
])
def test_invalid_bulk_leaves_no_users_profiles_or_grants(sandbox, invalid):
    client, factory = sandbox
    before = counts(factory)
    response = client.post("/api/admin/users/bulk", headers=headers(), json=bulk(**invalid))
    assert response.status_code in {400, 422}
    assert counts(factory) == before


def test_repeated_bulk_is_rejected_without_duplicate_accounts(sandbox):
    client, factory = sandbox
    assert client.post("/api/admin/users/bulk", headers=headers(), json=bulk()).status_code == 200
    before = counts(factory)
    assert client.post("/api/admin/users/bulk", headers=headers(), json=bulk()).status_code == 400
    assert counts(factory) == before


def test_late_username_collision_rolls_back_entire_batch(sandbox):
    client, factory = sandbox
    with factory() as db:
        db.add(User(username="fixture002", password_hash="synthetic-unused", role="staff", is_active=True))
        db.commit()
    before = counts(factory)
    assert client.post("/api/admin/users/bulk", headers=headers(), json=bulk()).status_code == 400
    assert counts(factory) == before
    with factory() as db:
        assert db.query(User).filter_by(username="fixture001").first() is None


def test_database_commit_failure_rolls_back_batch(sandbox, monkeypatch):
    client, factory = sandbox
    before = counts(factory)

    def fail_commit(_session):
        raise RuntimeError("isolated commit failure")

    monkeypatch.setattr(factory.class_, "commit", fail_commit)
    assert client.post("/api/admin/users/bulk", headers=headers(), json=bulk()).status_code == 500
    assert counts(factory) == before


@pytest.mark.parametrize("actor,expected", [(None, 401), ("staff", 403), ("restricted", 403), ("admin", 200), ("explicit", 200)])
def test_reset_authority_password_and_session_invalidation(sandbox, actor, expected):
    client, factory = sandbox
    old_a, old_b = login(client), login(client)
    with factory() as db:
        old_hash = db.get(User, 2).password_hash
        old_grants = security.get_user_permissions(db, db.get(User, 2))
    response = client.post("/api/admin/users/2/reset-password", headers=headers(actor) if actor else {}, json={"password": "new-fixture-password"})
    assert response.status_code == expected
    with factory() as db:
        user = db.get(User, 2)
        assert user.role == "staff" and security.get_user_permissions(db, user) == old_grants
        if expected == 200:
            assert security.verify_password("new-fixture-password", user.password_hash)
            assert all(row.revoked_at is not None for row in db.query(LoginSession).filter_by(user_id=2))
        else:
            assert user.password_hash == old_hash
    if expected == 200:
        assert client.get("/api/auth/me", headers=old_a).status_code == 401
        assert client.get("/api/auth/me", headers=old_b).status_code == 401
        assert client.post("/api/auth/login", data={"username": "staff", "password": PASSWORD}).status_code == 401
        assert client.get("/api/auth/me", headers=login(client, password="new-fixture-password")).status_code == 200


@pytest.mark.parametrize("target,password,expected", [(2, "short", 400), (999, "long-enough", 404)])
def test_bad_reset_has_no_password_or_session_changes(sandbox, target, password, expected):
    client, factory = sandbox
    token = login(client)
    with factory() as db:
        original = db.get(User, 2).password_hash
    assert client.post(f"/api/admin/users/{target}/reset-password", headers=headers(), json={"password": password}).status_code == expected
    with factory() as db:
        assert db.get(User, 2).password_hash == original
    assert client.get("/api/auth/me", headers=token).status_code == 200


def test_reset_commit_failure_rolls_back_password_and_revocations(sandbox, monkeypatch):
    client, factory = sandbox
    token = login(client)
    with factory() as db:
        original = db.get(User, 2).password_hash

    def fail_commit(_session):
        raise RuntimeError("isolated reset commit failure")

    with monkeypatch.context() as isolated_patch:
        isolated_patch.setattr(factory.class_, "commit", fail_commit)
        response = client.post("/api/admin/users/2/reset-password", headers=headers(), json={"password": "new-fixture-password"})
        assert response.status_code == 500
    with factory() as db:
        assert db.get(User, 2).password_hash == original
        assert all(s.revoked_at is None for s in db.query(LoginSession).filter_by(user_id=2))
    assert client.get("/api/auth/me", headers=token).status_code == 200


def test_revoke_single_is_owned_idempotent_and_invalidates_the_token(sandbox):
    client, factory = sandbox
    current, victim, foreign = login(client), login(client), login(client, "other")
    # Identify by is_current rather than order, which last_seen updates can change.
    victim_id = next(s["id"] for s in client.get("/api/auth/sessions", headers=victim).json() if s["is_current"])
    foreign_id = next(s["id"] for s in client.get("/api/auth/sessions", headers=foreign).json() if s["is_current"])
    assert client.post(f"/api/auth/sessions/{foreign_id}/revoke", headers=current).status_code == 404
    assert client.post(f"/api/auth/sessions/{victim_id}/revoke", headers=current).status_code == 200
    with factory() as db:
        revoked_at = db.get(LoginSession, victim_id).revoked_at
        assert revoked_at is not None
    assert client.post(f"/api/auth/sessions/{victim_id}/revoke", headers=current).status_code == 200
    with factory() as db:
        assert db.get(LoginSession, victim_id).revoked_at == revoked_at
    assert client.get("/api/auth/me", headers=victim).status_code == 401
    assert client.get("/api/auth/me", headers=current).status_code == 200
    assert client.get("/api/auth/me", headers=foreign).status_code == 200


def test_revoke_others_preserves_current_and_foreign_sessions(sandbox):
    client, _factory = sandbox
    current, other_a, other_b, foreign = login(client), login(client), login(client), login(client, "other")
    assert client.post("/api/auth/sessions/revoke-others", headers=current).json() == {"revoked": 2}
    assert client.post("/api/auth/sessions/revoke-others", headers=current).json() == {"revoked": 0}
    for token in (other_a, other_b):
        assert client.get("/api/auth/me", headers=token).status_code == 401
    for token in (current, foreign):
        assert client.get("/api/auth/me", headers=token).status_code == 200


def test_revoked_admin_session_cannot_bulk_create_reset_or_revoke(sandbox):
    client, factory = sandbox
    token = login(client, "admin")
    sid = next(s["id"] for s in client.get("/api/auth/sessions", headers=token).json() if s["is_current"])
    assert client.post(f"/api/auth/sessions/{sid}/revoke", headers=token).status_code == 200
    before = counts(factory)
    assert client.post("/api/admin/users/bulk", headers=token, json=bulk()).status_code == 401
    assert client.post("/api/admin/users/2/reset-password", headers=token, json={"password": "unused-password"}).status_code == 401
    assert client.post("/api/auth/sessions/revoke-others", headers=token).status_code == 401
    assert counts(factory) == before


def test_login_rate_limit_is_temporary_and_not_account_based(sandbox, monkeypatch):
    client, _ = sandbox
    monkeypatch.setattr(auth, "_login_attempts", {})
    clock = [100.0]
    monkeypatch.setattr(auth, "monotonic", lambda: clock[0])
    for attempt in range(auth._LOGIN_ATTEMPTS):
        result = client.post("/api/auth/login",
            data={"username": f"unknown-{attempt}", "password": "wrong"},
            headers={"X-Forwarded-For": f"192.0.2.{attempt + 1}"})
        assert result.status_code == 401
    limited = client.post("/api/auth/login", data={"username": "staff", "password": PASSWORD})
    assert limited.status_code == 429 and int(limited.headers["Retry-After"]) > 0
    with monkeypatch.context() as source:
        source.setattr(auth, "_login_source", lambda _request: "192.0.2.60")
        assert login(client)
    clock[0] += auth._LOGIN_WINDOW + 1
    assert login(client)


def test_own_password_change_revokes_other_sessions_and_requires_fresh_password(sandbox):
    client, _ = sandbox
    current = login(client)
    other_session = login(client)
    another_user = login(client, "other")
    payload = {"current_password": PASSWORD, "new_password": "new-isolated-fixture-password"}
    assert client.post("/api/auth/change-password", headers=current, json=payload).status_code == 200
    assert client.get("/api/auth/me", headers=current).status_code == 200
    assert client.get("/api/auth/me", headers=other_session).status_code == 401
    assert client.get("/api/auth/me", headers=another_user).status_code == 200
    assert client.post("/api/auth/login", data={"username": "staff", "password": PASSWORD}).status_code == 401
    assert login(client, password=payload["new_password"])


def test_signed_token_without_expiry_is_rejected(sandbox):
    client, _ = sandbox
    from jose import jwt

    token = jwt.encode({"sub": "staff"}, security.SECRET_KEY, algorithm=security.ALGORITHM)
    assert client.get("/api/auth/me", headers={"Authorization": "Bearer " + token}).status_code == 401


def test_saving_same_role_keeps_custom_grants_without_notification(sandbox, monkeypatch):
    client, _ = sandbox

    def unexpected_notification(*args, **kwargs):
        pytest.fail("same-role save must not write an access event")

    monkeypatch.setattr(admin, "_commit_access_change", unexpected_notification)
    response = client.patch("/api/admin/users/2/role", json={"role": "staff"}, headers=headers())
    assert response.status_code == 200
    assert response.json()["permissions"] == ["feature.dashboard"]


def test_blocks_removal_of_only_active_admin_who_can_assign_permissions(sandbox):
    client, factory = sandbox
    with factory() as db:
        db.get(User, 3).is_active = False
        db.add_all(UserPermission(user_id=5, permission_code=code)
                   for code in ("admin.toggle_user", "admin.delete_user"))
        db.commit()
    assert client.patch("/api/admin/users/1/permissions", headers=headers(),
                        json={"permissions": ["admin.create_user"]}).status_code == 409
    assert client.patch("/api/admin/users/1/active", headers=headers("explicit"),
                        json={"is_active": False}).status_code == 409
    assert client.delete("/api/admin/users/1", headers=headers("explicit")).status_code == 409
    with factory() as db:
        assert db.get(User, 1).is_active


def test_create_user_trims_login_identity_and_rejects_short_password(sandbox):
    client, _ = sandbox
    body = {"username": "  deep-fixture  ", "password": PASSWORD, "role": "staff"}
    assert client.post("/api/admin/users", headers=headers(), json={**body, "password": "x"}).status_code == 400
    created = client.post("/api/admin/users", headers=headers(), json=body)
    assert created.status_code == 200 and created.json()["username"] == "deep-fixture"
    assert client.post("/api/admin/users", headers=headers(), json=body).status_code == 400
    assert login(client, "deep-fixture")
