from collections import deque
from datetime import datetime
from ipaddress import IPv6Address, ip_address, ip_network
from threading import Lock
from time import monotonic
from fastapi import APIRouter, Depends, HTTPException, Request
from fastapi.security import OAuth2PasswordRequestForm
from pydantic import BaseModel, Field
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import LoginSession, User, UserProfile
from app.schemas import TokenResponse
from app.security import (
    create_access_token,
    get_current_session_id,
    get_current_user,
    get_user_permissions,
    hash_password,
    verify_password,
)

router = APIRouter(prefix="/api/auth", tags=["Auth"])

_LOGIN_WINDOW = 60
_LOGIN_ATTEMPTS = 10
_MAX_LOGIN_SOURCES = 4096
_login_attempts: dict[str, deque[float]] = {}
_login_attempts_lock = Lock()


def _login_source(request: Request) -> str:
    # Uvicorn resolves proxy headers only from its configured trusted proxies.
    host = _client_ip(request) or "unknown"
    try:
        address = ip_address(host)
    except ValueError:
        return host
    if isinstance(address, IPv6Address):
        if address.ipv4_mapped is not None:
            return str(address.ipv4_mapped)
        return str(ip_network(f"{address}/64", strict=False))
    return str(address)


def _reserve_login_attempt(source: str) -> tuple[str, float]:
    now = monotonic()
    cutoff = now - _LOGIN_WINDOW
    with _login_attempts_lock:
        if source not in _login_attempts and len(_login_attempts) >= _MAX_LOGIN_SOURCES:
            for key, attempts in list(_login_attempts.items()):
                if not attempts or attempts[-1] <= cutoff:
                    del _login_attempts[key]
            if len(_login_attempts) >= _MAX_LOGIN_SOURCES:
                source = "overflow"
        attempts = _login_attempts.setdefault(source, deque())
        while attempts and attempts[0] <= cutoff:
            attempts.popleft()
        if len(attempts) >= _LOGIN_ATTEMPTS:
            retry = max(1, int(attempts[0] + _LOGIN_WINDOW - now) + 1)
            raise HTTPException(429, "Thử đăng nhập quá nhiều lần. Vui lòng thử lại sau.",
                                headers={"Retry-After": str(retry)})
        attempts.append(now)
    return source, now


def _release_login_attempt(source: str, attempt: float) -> None:
    with _login_attempts_lock:
        attempts = _login_attempts.get(source)
        if attempts and attempt in attempts:
            attempts.remove(attempt)
            if not attempts:
                del _login_attempts[source]


def _locked_account(db: Session, user_id: int):
    # Serialize SQL Server session creation with password changes on this account.
    query = select(User.password_hash, User.is_active).where(User.id == user_id)
    query = query.with_hint(User, "WITH (UPDLOCK, ROWLOCK)", dialect_name="mssql")
    return db.execute(query).one_or_none()



class ChangePasswordPayload(BaseModel):
    current_password: str = Field(..., min_length=1)
    new_password: str = Field(..., min_length=6)


class UpdateProfilePayload(BaseModel):
    full_name: str | None = None
    birth_date: str | None = None
    gender: str | None = None
    position: str | None = None


def _serialize_user(db: Session, user: User) -> dict:
    profile = db.query(UserProfile).filter(UserProfile.user_id == user.id).first()
    return {
        "id": user.id,
        "username": user.username,
        "full_name": user.full_name,
        "role": user.role,
        "is_active": user.is_active,
        "permissions": get_user_permissions(db, user),
        "birth_date": profile.birth_date if profile else None,
        "gender": profile.gender if profile else None,
        "position": profile.position if profile else None,
    }


def _client_ip(request: Request) -> str | None:
    return request.client.host if request.client else None


def _user_agent(request: Request) -> str | None:
    ua = request.headers.get("user-agent")
    if not ua:
        return None
    return ua[:500]


def _serialize_session(session: LoginSession, current_sid: int | None) -> dict:
    return {
        "id": session.id,
        "ip_address": session.ip_address,
        "user_agent": session.user_agent,
        "created_at": session.created_at.isoformat() if session.created_at else None,
        "last_seen_at": session.last_seen_at.isoformat() if session.last_seen_at else None,
        "is_current": current_sid is not None and current_sid == session.id,
        "revoked_at": session.revoked_at.isoformat() if session.revoked_at else None,
    }


@router.post("/login", response_model=TokenResponse)
def login(
    request: Request,
    form_data: OAuth2PasswordRequestForm = Depends(),
    db: Session = Depends(get_db),
):
    source, attempt = _reserve_login_attempt(_login_source(request))
    user = db.query(User).filter(User.username == form_data.username).first()
    password_hash = user.password_hash if user else None

    if password_hash is None or not verify_password(form_data.password, password_hash):
        raise HTTPException(status_code=401, detail="Sai tên đăng nhập hoặc mật khẩu.")

    credentials = _locked_account(db, user.id)
    if credentials is None or credentials.password_hash != password_hash:
        raise HTTPException(401, "Sai tên đăng nhập hoặc mật khẩu.")
    if not credentials.is_active:
        raise HTTPException(status_code=403, detail="Tài khoản đã bị khóa.")

    session = LoginSession(
        user_id=user.id,
        ip_address=_client_ip(request),
        user_agent=_user_agent(request),
    )
    db.add(session)
    db.commit()
    db.refresh(session)

    token = create_access_token(
        data={
            "sub": user.username,
            "role": user.role,
            "sid": session.id,
        }
    )

    _release_login_attempt(source, attempt)
    return TokenResponse(access_token=token)


@router.get("/me")
def me(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    return _serialize_user(db, current_user)


@router.patch("/profile")
def update_profile(
    payload: UpdateProfilePayload,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    current_user.full_name = (payload.full_name or "").strip() or None
    profile = db.query(UserProfile).filter(UserProfile.user_id == current_user.id).first()
    if not profile:
        profile = UserProfile(user_id=current_user.id)
        db.add(profile)
    profile.birth_date = (payload.birth_date or "").strip() or None
    profile.gender = (payload.gender or "").strip() or None
    profile.position = (payload.position or "").strip() or None
    profile.updated_at = datetime.utcnow()
    db.commit()
    db.refresh(current_user)
    return _serialize_user(db, current_user)


@router.post("/change-password")
def change_password(
    payload: ChangePasswordPayload,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_sid: int | None = Depends(get_current_session_id),
):
    previous_hash = current_user.password_hash
    if not verify_password(payload.current_password, previous_hash):
        raise HTTPException(status_code=400, detail="Mật khẩu hiện tại không đúng.")

    if payload.current_password == payload.new_password:
        raise HTTPException(status_code=400, detail="Mật khẩu mới phải khác mật khẩu cũ.")

    new_hash = hash_password(payload.new_password)
    credentials = _locked_account(db, current_user.id)
    if credentials is None or not credentials.is_active or credentials.password_hash != previous_hash:
        raise HTTPException(409, "Thông tin đăng nhập vừa thay đổi. Vui lòng thử lại.")
    current_user.password_hash = new_hash
    _revoke_other_sessions(db, current_user.id, current_sid)
    db.commit()

    return {"message": "Đổi mật khẩu thành công."}


@router.get("/sessions")
def list_my_sessions(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_sid: int | None = Depends(get_current_session_id),
):
    sessions = (
        db.query(LoginSession)
        .filter(LoginSession.user_id == current_user.id)
        .order_by(LoginSession.last_seen_at.desc())
        .all()
    )
    return [_serialize_session(s, current_sid) for s in sessions]


@router.post("/sessions/{session_id}/revoke")
def revoke_my_session(
    session_id: int,
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
):
    session = (
        db.query(LoginSession)
        .filter(LoginSession.id == session_id, LoginSession.user_id == current_user.id)
        .first()
    )

    if not session:
        raise HTTPException(status_code=404, detail="Không tìm thấy session.")

    if session.revoked_at is None:
        session.revoked_at = datetime.utcnow()
        db.commit()

    return {"message": "Đã đăng xuất session."}


@router.post("/sessions/revoke-others")
def revoke_other_sessions(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user),
    current_sid: int | None = Depends(get_current_session_id),
):
    revoked = _revoke_other_sessions(db, current_user.id, current_sid)
    db.commit()
    return {"revoked": revoked}


def _revoke_other_sessions(db: Session, user_id: int, current_sid: int | None) -> int:
    statement = update(LoginSession).where(
        LoginSession.user_id == user_id, LoginSession.revoked_at.is_(None),
    )
    if current_sid is not None:
        statement = statement.where(LoginSession.id != current_sid)
    return db.execute(statement.values(revoked_at=datetime.utcnow())).rowcount
