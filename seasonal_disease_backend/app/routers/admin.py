from contextlib import contextmanager
from threading import Lock
from uuid import uuid4

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel
from sqlalchemy import exists, or_, select, text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import LoginSession, User, UserPermission, UserProfile
from app.permissions import ADMIN_PERMISSION_CODES, PERMISSION_CODES, feature_permission_codes, permission_dicts
from app.schemas import UserCreate, UserOut
from app.security import (
    get_user_permissions, hash_password, lock_account, require_admin, require_admin_permission,
    revoke_sessions, user_has_permission,
)
from app.services.dataset_lifecycle import lifecycle_enabled
from app.services.notification_service import actor_label, notify_permissions_changed, write_permissions_notification

router = APIRouter(prefix="/api/admin", tags=["Admin"])

DEFAULT_ROLES = ["admin", "staff"]
ASSIGN_PERMISSIONS = "admin.assign_permissions"
_local_admin_lock = Lock()

@contextmanager
def _admin_access_change(db, actor, permission):
    """Serialize decisions that can remove the last administrator with grants."""
    if db.get_bind().dialect.name != "mssql":
        with _local_admin_lock:
            _check_admin_permission(db, actor, permission)
            yield
        return
    result = db.execute(text(
        "DECLARE @had_nocount int = @@OPTIONS & 512; SET NOCOUNT ON; "
        "IF @@TRANCOUNT=0 BEGIN TRANSACTION; "
        "DECLARE @result int; EXEC @result=sys.sp_getapplock "
        "@Resource=N'graduation:account-administration', @LockMode=N'Exclusive', "
        "@LockOwner=N'Transaction', @LockTimeout=5000; "
        "IF @had_nocount=0 SET NOCOUNT OFF; SELECT @result;"
    )).scalar_one()
    if result < 0:
        raise HTTPException(409, "Đang có thay đổi quyền tài khoản. Vui lòng thử lại.")
    _check_admin_permission(db, actor, permission)
    yield


def _check_admin_permission(db, actor, permission):
    actor = db.scalar(select(User).where(User.id == actor.id).execution_options(populate_existing=True))
    if actor is None or not actor.is_active or actor.role != "admin" or not user_has_permission(db, actor, permission):
        raise HTTPException(403, "Tài khoản chưa được phân quyền để thực hiện chức năng này.")


def _protect_last_admin(db, user):
    if not user.is_active or user.role != "admin" or not user_has_permission(db, user, ASSIGN_PERMISSIONS):
        return
    grants = select(UserPermission.user_id).where(UserPermission.user_id == User.id)
    other = db.scalar(select(User.id).where(
        User.id != user.id, User.role == "admin", User.is_active.is_(True),
        or_(~exists(grants), exists(grants.where(UserPermission.permission_code == ASSIGN_PERMISSIONS))),
    ).limit(1))
    if other is None:
        raise HTTPException(409, "Phải giữ ít nhất một quản trị viên đang hoạt động có quyền phân quyền tài khoản.")


def _account_or_404(db, user_id):
    user = lock_account(db, user_id)
    if user is None:
        raise HTTPException(404, "Không tìm thấy tài khoản.")
    return user


def _username(value, maximum=100):
    name = value.strip()
    if not name or len(name) > maximum:
        raise HTTPException(400, f"Tên đăng nhập phải có từ 1 đến {maximum} ký tự.")
    return name


def _commit_access_change(db, user_id, actor, **change):
    atomic = lifecycle_enabled(db)
    event_key = "permissions:" + uuid4().hex
    if atomic:
        write_permissions_notification(db, user_id, actor, event_key=event_key, **change)
    db.commit()
    if not atomic:
        notify_permissions_changed(db.get_bind(), user_id, actor, event_key=event_key, **change)


def _validate_role(role: str) -> str:
    role = (role or "").strip()
    if role not in DEFAULT_ROLES:
        raise HTTPException(status_code=400, detail="Vai trò chỉ gồm admin hoặc staff.")
    return role


class UpdateRolePayload(BaseModel):
    role: str


class UpdateActivePayload(BaseModel):
    is_active: bool


class UpdatePermissionsPayload(BaseModel):
    permissions: list[str] = []


class ResetPasswordPayload(BaseModel):
    password: str


class BulkCreateUsersPayload(BaseModel):
    username_prefix: str
    count: int
    password: str
    role: str = "staff"
    permissions: list[str]
    full_name_prefix: str | None = None
    position: str | None = None


def _serialize_admin_session(session: LoginSession) -> dict:
    return {
        "id": session.id,
        "ip_address": session.ip_address,
        "user_agent": session.user_agent,
        "created_at": session.created_at.isoformat() if session.created_at else None,
        "last_seen_at": session.last_seen_at.isoformat() if session.last_seen_at else None,
        "revoked_at": session.revoked_at.isoformat() if session.revoked_at else None,
    }


def _validate_permissions(permissions: list[str]) -> list[str]:
    clean = sorted({p.strip() for p in permissions if p and p.strip()})
    invalid = [p for p in clean if p not in PERMISSION_CODES]
    if invalid:
        raise HTTPException(status_code=400, detail=f"Quyền không hợp lệ: {', '.join(invalid)}")
    return clean


def _authorize_initial_grants(db: Session, admin: User, role: str, permissions: list[str]) -> None:
    if role == "admin" or permissions:
        _check_admin_permission(db, admin, ASSIGN_PERMISSIONS)


def _set_user_permissions(db: Session, user: User, permissions: list[str]) -> list[str]:
    clean = _validate_permissions(permissions)
    admin_permissions = [p for p in clean if p in ADMIN_PERMISSION_CODES]
    if user.role == "admin":
        clean = admin_permissions
        if not clean:
            raise HTTPException(status_code=400, detail="Tài khoản quản trị phải có ít nhất một quyền quản trị nâng cao.")
    elif admin_permissions:
        raise HTTPException(
            status_code=400,
            detail="Nhân viên không được cấp quyền quản trị.",
        )
    db.query(UserPermission).filter(UserPermission.user_id == user.id).delete()
    for code in clean:
        db.add(UserPermission(user_id=user.id, permission_code=code))
    return clean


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


@router.post("/users", response_model=UserOut)
def create_user(
    payload: UserCreate,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin_permission("admin.create_user")),
):
    role = _validate_role(payload.role)
    _authorize_initial_grants(db, admin, role, payload.permissions)

    username = _username(payload.username)
    if len(payload.password) < 6:
        raise HTTPException(400, "Mật khẩu phải có ít nhất 6 ký tự.")
    existed = db.query(User).filter(User.username == username).first()
    if existed:
        raise HTTPException(status_code=400, detail="Username đã tồn tại.")

    user = User(
        username=username,
        password_hash=hash_password(payload.password),
        full_name=payload.full_name,
        role=role,
        is_active=True,
    )

    db.add(user)
    db.flush()
    if payload.position:
        db.add(UserProfile(user_id=user.id, position=payload.position.strip() or None))
    _set_user_permissions(db, user, payload.permissions)
    db.commit()
    db.refresh(user)

    return _serialize_user(db, user)


@router.get("/users", response_model=list[UserOut])
def list_users(
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    users = db.query(User).order_by(User.id.desc()).all()
    return [_serialize_user(db, user) for user in users]


@router.get("/roles")
def list_roles(
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    return {"roles": DEFAULT_ROLES}


@router.get("/permissions")
def list_permissions(
    admin: User = Depends(require_admin),
):
    return {
        "permissions": permission_dicts(),
        "default_staff_permissions": feature_permission_codes(),
    }


@router.patch("/users/{user_id}/role", response_model=UserOut)
def update_user_role(
    user_id: int,
    payload: UpdateRolePayload,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin_permission("admin.assign_permissions")),
):
    with _admin_access_change(db, admin, "admin.assign_permissions"):
        role = _validate_role(payload.role)
        user = _account_or_404(db, user_id)
        if user.role == role:
            return _serialize_user(db, user)
        if user.id == admin.id and role != "admin":
            raise HTTPException(400, "Không thể tự hạ quyền admin của chính mình.")
        if role != "admin":
            _protect_last_admin(db, user)

        actor = actor_label(admin)
        old_role, old_permissions = user.role, get_user_permissions(db, user)
        user.role = role
        default_codes = ADMIN_PERMISSION_CODES if role == "admin" else feature_permission_codes()
        _set_user_permissions(db, user, default_codes)
        _commit_access_change(db, user_id, actor, old_role=old_role, new_role=role,
                              old_permissions=old_permissions, new_permissions=default_codes)
        db.refresh(user)
        return _serialize_user(db, user)


@router.patch("/users/{user_id}/active", response_model=UserOut)
def update_user_active(
    user_id: int,
    payload: UpdateActivePayload,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin_permission("admin.toggle_user")),
):
    with _admin_access_change(db, admin, "admin.toggle_user"):
        user = _account_or_404(db, user_id)
        if user.id == admin.id and not payload.is_active:
            raise HTTPException(400, "Không thể tự khóa chính tài khoản admin đang đăng nhập.")
        if not payload.is_active:
            _protect_last_admin(db, user)
            revoke_sessions(db, user.id)
        user.is_active = payload.is_active
        db.commit()
        db.refresh(user)
        return _serialize_user(db, user)


@router.patch("/users/{user_id}/permissions", response_model=UserOut)
def update_user_permissions(
    user_id: int,
    payload: UpdatePermissionsPayload,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin_permission("admin.assign_permissions")),
):
    with _admin_access_change(db, admin, "admin.assign_permissions"):
        user = _account_or_404(db, user_id)
        role, old_permissions = user.role, get_user_permissions(db, user)
        clean = _validate_permissions(payload.permissions)
        if role == "admin" and ASSIGN_PERMISSIONS not in clean:
            _protect_last_admin(db, user)
        new_permissions = _set_user_permissions(db, user, clean)
        _commit_access_change(db, user_id, actor_label(admin), old_role=role, new_role=role,
                              old_permissions=old_permissions, new_permissions=new_permissions)
        db.refresh(user)
        return _serialize_user(db, user)


@router.post("/users/{user_id}/reset-password")
def reset_user_password(
    user_id: int,
    payload: ResetPasswordPayload,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin_permission("admin.reset_password")),
):
    if len(payload.password) < 6:
        raise HTTPException(400, "Mật khẩu phải có ít nhất 6 ký tự.")
    new_hash = hash_password(payload.password)
    with _admin_access_change(db, admin, "admin.reset_password"):
        user = _account_or_404(db, user_id)
        revoke_sessions(db, user.id)
        user.password_hash = new_hash
        db.commit()
        return {"username": user.username, "message": "Đã đặt lại mật khẩu và thu hồi các phiên đăng nhập cũ."}


@router.delete("/users/{user_id}")
def delete_user(
    user_id: int,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin_permission("admin.delete_user")),
):
    with _admin_access_change(db, admin, "admin.delete_user"):
        user = _account_or_404(db, user_id)
        if user.id == admin.id:
            raise HTTPException(400, "Không thể xóa chính tài khoản admin đang đăng nhập.")
        _protect_last_admin(db, user)
        try:
            db.query(UserPermission).filter(UserPermission.user_id == user.id).delete()
            db.query(UserProfile).filter(UserProfile.user_id == user.id).delete()
            db.query(LoginSession).filter(LoginSession.user_id == user.id).delete()
            db.delete(user)
            db.commit()
        except IntegrityError as error:
            db.rollback()
            detail = str(error.orig)
            if "(547)" not in detail and "FOREIGN KEY constraint failed" not in detail:
                raise
            raise HTTPException(409, "Tài khoản còn được tham chiếu trong dữ liệu nghiệp vụ. Có thể vô hiệu hóa để giữ lịch sử.") from None
        return {"message": "Đã xóa tài khoản."}


@router.post("/users/bulk")
def bulk_create_users(
    payload: BulkCreateUsersPayload,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin_permission("admin.create_user")),
):
    prefix = _username(payload.username_prefix, maximum=97)
    if payload.count < 1 or payload.count > 500:
        raise HTTPException(status_code=400, detail="Số lượng tài khoản phải từ 1 đến 500.")
    if len(payload.password) < 6:
        raise HTTPException(status_code=400, detail="Mật khẩu chung phải có ít nhất 6 ký tự.")
    if not payload.permissions:
        raise HTTPException(status_code=400, detail="Tạo hàng loạt bắt buộc phải chọn phân quyền.")

    role = _validate_role(payload.role)
    permissions = _validate_permissions(payload.permissions)
    _authorize_initial_grants(db, admin, role, permissions)
    created = []
    for i in range(1, payload.count + 1):
        username = f"{prefix}{i:03d}"
        if db.query(User).filter(User.username == username).first():
            raise HTTPException(status_code=400, detail=f"Username đã tồn tại: {username}")
        full_name = f"{payload.full_name_prefix.strip()} {i:03d}" if payload.full_name_prefix else None
        user = User(
            username=username,
            password_hash=hash_password(payload.password),
            full_name=full_name,
            role=role,
            is_active=True,
        )
        db.add(user)
        db.flush()
        if payload.position:
            db.add(UserProfile(user_id=user.id, position=payload.position.strip() or None))
        _set_user_permissions(db, user, permissions)
        created.append({"username": username, "password": payload.password, "role": role})

    db.commit()
    return {"created": created}


@router.get("/users/{user_id}/sessions")
def list_user_sessions(
    user_id: int,
    db: Session = Depends(get_db),
    admin: User = Depends(require_admin),
):
    user = db.query(User).filter(User.id == user_id).first()
    if not user:
        raise HTTPException(status_code=404, detail="Không tìm thấy user.")

    sessions = (
        db.query(LoginSession)
        .filter(LoginSession.user_id == user_id)
        .order_by(LoginSession.last_seen_at.desc())
        .all()
    )

    return [_serialize_admin_session(s) for s in sessions]
