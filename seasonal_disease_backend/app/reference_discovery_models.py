"""Reference-only operational state; canonical identity stays in MedicalKnowledgeTopic."""
from datetime import datetime
from sqlalchemy import Boolean, CheckConstraint, ForeignKey, Integer, JSON, Unicode, text
from app.storage_types import DateTime, String
from sqlalchemy.orm import Mapped, mapped_column
from app.database import Base
from app import medical_knowledge_models, models  # register FK targets

class ReferenceTopicMetadata(Base):
    __tablename__ = "reference_topic_metadata"
    __table_args__ = (CheckConstraint("version > 0", name="ck_reference_topic_version"),)
    topic_id: Mapped[int] = mapped_column(ForeignKey("medical_knowledge_topics.id", ondelete="NO ACTION"), primary_key=True)
    title: Mapped[str] = mapped_column(Unicode(200), default="", nullable=False)
    note: Mapped[str] = mapped_column(Unicode(1000), default="", nullable=False)
    archived: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text("0"), nullable=False)
    version: Mapped[int] = mapped_column(Integer, default=1, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, nullable=False)
    updated_by: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="NO ACTION"), nullable=True)

class ReferenceDiscoveryJob(Base):
    __tablename__ = "reference_discovery_jobs"
    __table_args__ = (
        CheckConstraint("status IN ('PENDING','RUNNING','SUCCEEDED','NO_RESULT','FAILED')", name="ck_reference_discovery_status"),
        CheckConstraint("attempt_count >= 0", name="ck_reference_discovery_attempts"),
        CheckConstraint("source_count >= 0", name="ck_reference_discovery_count"),
    )
    # One durable slot per canonical topic enforces dedupe across processes.
    topic_id: Mapped[int] = mapped_column(ForeignKey("medical_knowledge_topics.id", ondelete="NO ACTION"), primary_key=True)
    status: Mapped[str] = mapped_column(String(16), default="PENDING", nullable=False)
    workflow: Mapped[str] = mapped_column(String(16), default="AUTO", nullable=False)
    provider_ids: Mapped[list] = mapped_column(JSON, default=list, nullable=False)
    keyword: Mapped[str] = mapped_column(Unicode(200), default="", nullable=False)
    attempt_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    source_count: Mapped[int] = mapped_column(Integer, default=0, nullable=False)
    error_code: Mapped[str | None] = mapped_column(String(64), nullable=True)
    diagnostics: Mapped[list] = mapped_column(JSON, default=list, nullable=False)
    next_retry_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True, index=True)
    lease_until: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    lease_token: Mapped[str | None] = mapped_column(String(36), nullable=True)
    last_run_at: Mapped[datetime | None] = mapped_column(DateTime, nullable=True)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, nullable=False)
