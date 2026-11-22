"""Private account activity. Schema is applied explicitly, never at startup."""
from datetime import datetime

from sqlalchemy import CheckConstraint, ForeignKey, Index, Integer, column, func, text
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base
from app.storage_types import DateTime, String

SCHEMA_VERSION = "graduation_notifications_v024"
# Versioned schema contract fingerprint, distinct from the frozen v1 baseline.
SCHEMA_CHECKSUM = "808c17b038415bbc89fbbf3f47c110b35ea957380a3bc35310b5e2e9f60ba077"
PERMISSIONS_SCHEMA_VERSION = "graduation_notifications_v025"
PERMISSIONS_SCHEMA_CHECKSUM = "315516170ac3245a62a1bc9d30e40faf9cf90e111bde16730bd7a1fdcf3a4c98"


class Notification(Base):
    __tablename__ = "notifications"
    __table_args__ = (
        CheckConstraint("type IN ('import_completed', 'forecast_completed', 'permissions_changed')", name="ck_notifications_type"),
        CheckConstraint((func.length(func.trim(column("title"))) > 0) &
                        (func.length(func.trim(column("message"))) > 0), name="ck_notifications_content"),
        Index("ix_notifications_user_created", "user_id", text("created_at DESC"), text("id DESC")),
        Index("uq_notifications_user_event", "user_id", "event_key", unique=True,
              mssql_where=text("event_key IS NOT NULL"), sqlite_where=text("event_key IS NOT NULL")),
        {"info": {"requires_explicit_migration": True, "sqlserver_extension": SCHEMA_VERSION}},
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="CASCADE"), nullable=False)
    type: Mapped[str] = mapped_column(String(40), nullable=False)
    title: Mapped[str] = mapped_column(String(200), nullable=False)
    message: Mapped[str] = mapped_column(String(1000), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, nullable=False)
    read_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    target_path: Mapped[str | None] = mapped_column(String(300), nullable=True)
    event_key: Mapped[str | None] = mapped_column(String(150), nullable=True)
