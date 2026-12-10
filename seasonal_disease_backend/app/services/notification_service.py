"""Owner-scoped operations and transaction-aware business notifications."""
from datetime import datetime
import logging

from sqlalchemy import delete, func, select, text, update
from sqlalchemy.orm import Session

from app.db_operations import insert_if_absent
from app.models import User
from app.notification_models import (
    Notification, SCHEMA_VERSION, SCHEMA_CHECKSUM,
    PERMISSIONS_SCHEMA_VERSION, PERMISSIONS_SCHEMA_CHECKSUM,
)
from app.notification_schemas import NotificationCreate
from app.permissions import PERMISSIONS, PERMISSION_CODES, FEATURE_PERMISSION_CODES

logger = logging.getLogger(__name__)


class NotificationSchemaRequired(RuntimeError):
    pass


class NotificationNotFound(LookupError):
    pass


class NotificationService:
    def __init__(self, db: Session, user_id: int):
        if type(user_id) is not int or user_id <= 0:
            raise ValueError("Invalid notification owner")
        self.db, self.user_id = db, user_id

    def require_schema(self):
        if self.db.get_bind().dialect.name == "mssql":
            checksum = self.db.scalar(text("SELECT checksum_sha256 FROM schema_migrations WHERE version_id=:version"),
                                      {"version": SCHEMA_VERSION})
            if checksum != SCHEMA_CHECKSUM:
                raise NotificationSchemaRequired("Notifications schema v024 is required")

    def owned(self):
        return Notification.user_id == self.user_id

    def list(self, offset=0, limit=25):
        if type(offset) is not int or type(limit) is not int or offset < 0 or not 1 <= limit <= 100:
            raise ValueError("Invalid notification pagination")
        with self.db.no_autoflush:
            self.require_schema()
            total = self.db.scalar(select(func.count()).select_from(Notification).where(self.owned()))
            rows = self.db.scalars(select(Notification).where(self.owned())
                .order_by(Notification.created_at.desc(), Notification.id.desc()).offset(offset).limit(limit)).all()
            return {"items": rows, "total": total, "offset": offset, "limit": limit}

    def unread_count(self):
        with self.db.no_autoflush:
            self.require_schema()
            return self.db.scalar(select(func.count()).select_from(Notification)
                .where(self.owned(), Notification.read_at.is_(None)))

    def create(self, payload: NotificationCreate):
        """Participates in the caller's transaction; never commits business state."""
        payload = NotificationCreate.model_validate(payload.model_dump())
        self.require_schema()
        if payload.type == "permissions_changed" and self.db.get_bind().dialect.name == "mssql":
            checksum = self.db.scalar(text("SELECT checksum_sha256 FROM schema_migrations WHERE version_id=:version"),
                {"version": PERMISSIONS_SCHEMA_VERSION})
            if checksum != PERMISSIONS_SCHEMA_CHECKSUM:
                raise NotificationSchemaRequired("Notifications schema v025 is required for permission changes")
        values = {"user_id": self.user_id, **payload.model_dump(), "created_at": datetime.utcnow()}
        if payload.event_key is not None:
            return insert_if_absent(self.db, Notification, values,
                {"user_id": self.user_id, "event_key": payload.event_key})
        self.db.add(Notification(**values))
        self.db.flush()
        return True

    def mark_read(self, notification_id: int):
        self.require_schema()
        row = self.db.scalar(select(Notification.id).where(self.owned(), Notification.id == notification_id))
        if row is None:
            raise NotificationNotFound()
        return self.db.execute(update(Notification).where(self.owned(), Notification.id == notification_id,
            Notification.read_at.is_(None)).values(read_at=datetime.utcnow())).rowcount

    def mark_all_read(self):
        self.require_schema()
        return self.db.execute(update(Notification).where(self.owned(), Notification.read_at.is_(None))
            .values(read_at=datetime.utcnow())).rowcount

    def clear(self):
        self.require_schema()
        return self.db.execute(delete(Notification).where(self.owned())).rowcount


def write_forecast_notification(db, user_id: int, event_key: str):
    payload = NotificationCreate(type="forecast_completed",
        title="Forecast hoàn tất / Forecast completed",
        message="Kết quả dự báo đã được lưu. / Forecast results were saved.",
        target_path="/?section=forecast", event_key=event_key)
    return NotificationService(db, user_id).create(payload)


def notify_completed(bind, user_id: int, kind: str, event_key: str) -> bool:
    """Legacy deployments retain the post-commit delivery policy."""
    try:
        if kind != "forecast":
            raise ValueError("Unsupported notification event")
        with Session(bind=bind, autoflush=False) as db:
            write_forecast_notification(db, user_id, event_key)
            db.commit()
        return True
    except Exception:
        logger.warning("Notification was not saved after completed operation (kind=%s)",
                       "forecast" if kind == "forecast" else "unsupported")
        return False


def actor_label(user: User) -> str:
    """Account display identity only; the stable ID also identifies unnamed actors."""
    role = "Quản trị viên" if user.role == "admin" else "Nhân viên"
    display = user.full_name or f"(tài khoản #{user.id})"
    name = " ".join("".join(c for c in display
                            if ord(c) >= 32 and c not in "<>").split())[:100]
    return f"{role} {name}" if name else role


IMPORT_LABELS = {
    "patient": "dữ liệu bệnh viện",
    "disease-codes": "bảng mã bệnh",
    "parent-guide": "hướng dẫn phụ huynh",
    "province-regions": "phân miền tỉnh/thành",
    "pubmed": "tài liệu tham khảo PubMed",
    "providers": "tài liệu tham khảo từ nhà cung cấp",
}


def write_import_notifications(db, actor_id: int, import_kind: str, event_key: str):
    label = IMPORT_LABELS[import_kind]
    actor = db.execute(select(User.id, User.role, User.full_name).where(User.id == actor_id)).one()
    payload = NotificationCreate(type="import_completed", title=f"Nhập {label} thành công",
        message=f"{actor_label(actor)} đã nhập {label} thành công.",
        target_path="/?section=data-import" if import_kind not in {"pubmed", "providers"} else None,
        event_key=event_key)
    recipients = db.scalars(select(User.id).where(
        User.is_active.is_(True), User.role.in_(("admin", "staff"))).order_by(User.id)).all()
    for user_id in recipients:
        NotificationService(db, user_id).create(payload)


def notify_import_completed(bind, actor_id: int, import_kind: str, event_key: str) -> bool:
    """Legacy deployments emit one row per active Admin/Staff after commit."""
    try:
        with Session(bind=bind, autoflush=False) as db:
            connection = db.connection()
            # SQLite legacy mode requires a real transaction before a dedupe SAVEPOINT.
            if connection.dialect.name == "sqlite" and not connection.connection.driver_connection.in_transaction:
                connection.exec_driver_sql("BEGIN")
            write_import_notifications(db, actor_id, import_kind, event_key)
            db.commit()
        return True
    except Exception:
        logger.warning("Notification was not saved after completed import")
        return False


def _effective_permissions(role, codes):
    codes = set(codes)
    # Match security.user_has_permission, including legacy unrestricted Admins.
    if role == "admin":
        return codes | FEATURE_PERMISSION_CODES if codes else set(PERMISSION_CODES)
    return codes


def write_permissions_notification(db, user_id: int, actor: str, *, old_role: str, new_role: str,
                                   old_permissions, new_permissions, event_key: str):
    before = _effective_permissions(old_role, old_permissions)
    after = _effective_permissions(new_role, new_permissions)
    if old_role == new_role and before == after:
        return
    message = f"{actor} đã thay đổi quyền tài khoản của bạn."
    if old_role != new_role:
        roles = {"admin": "Quản trị viên (Admin)", "staff": "Nhân viên (Staff)"}
        message += f" Vai trò chuyển từ {roles[old_role]} thành {roles[new_role]}."
    else:
        labels = {p.code: p.label for p in PERMISSIONS}
        for prefix, codes in (("Được cấp", after - before), ("Đã thu hồi", before - after)):
            names = [labels[c] for c in sorted(codes) if c in labels]
            if names:
                message += f" {prefix}: {', '.join(names)}."
    payload = NotificationCreate(type="permissions_changed", title="Quyền tài khoản đã thay đổi",
        message=message[:950], event_key=event_key)
    NotificationService(db, user_id).create(payload)


def notify_permissions_changed(bind, user_id: int, actor: str, **change) -> bool:
    """Legacy deployments notify only the affected account after commit."""
    try:
        with Session(bind=bind, autoflush=False) as db:
            write_permissions_notification(db, user_id, actor, **change)
            db.commit()
        return True
    except Exception:
        logger.warning("Notification was not saved after completed permission change")
        return False
