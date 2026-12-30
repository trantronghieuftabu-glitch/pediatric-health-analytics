"""Global Parent ranking limit and disease-level links, independent of Topics."""
from datetime import datetime, timezone

from sqlalchemy import Boolean, CheckConstraint, ForeignKey, Index, Integer, UniqueConstraint
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base
from app.storage_types import DateTime, String

V027_VERSION = "graduation_parent_display_v027"
V027_CHECKSUM = "db3c5271bb1414fc99917dc47dfdd1d855b53e28a51d68e73ba2860b16c8434f"
DEFAULT_MAX_GROUPS = 5


def utc_now():
    return datetime.now(timezone.utc).replace(tzinfo=None)


class ParentDisplaySettings(Base):
    __tablename__ = "parent_display_settings"
    __table_args__ = (
        CheckConstraint("id = 1 AND version > 0 AND max_groups IN (3, 5, 8, 10)", name="ck_parent_display_settings"),
        {"info": {"sqlserver_extension": True}},
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False)
    max_groups: Mapped[int] = mapped_column(Integer)
    version: Mapped[int] = mapped_column(Integer)
    updated_by: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="NO ACTION"))
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utc_now)


class ParentDiseaseReference(Base):
    __tablename__ = "parent_disease_references"
    __table_args__ = (
        UniqueConstraint("disease_group_id", "url_sha256", name="uq_parent_disease_reference_url"),
        CheckConstraint("display_order BETWEEN 0 AND 10000 AND version > 0", name="ck_parent_disease_reference_order"),
        Index("ix_parent_disease_reference_order", "disease_group_id", "display_order", "id"),
        {"info": {"sqlserver_extension": True}},
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    disease_group_id: Mapped[str] = mapped_column(String(64))
    title: Mapped[str] = mapped_column(String(300))
    url: Mapped[str] = mapped_column(String(2048))
    url_sha256: Mapped[str] = mapped_column(String(64))
    organization: Mapped[str] = mapped_column(String(200))
    description: Mapped[str | None] = mapped_column(String(2000))
    visible: Mapped[bool] = mapped_column(Boolean)
    display_order: Mapped[int] = mapped_column(Integer)
    version: Mapped[int] = mapped_column(Integer, default=1)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="NO ACTION"))
    created_at: Mapped[datetime] = mapped_column(DateTime, default=utc_now)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=utc_now)
