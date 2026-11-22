"""Additive R02 state; created only by explicit v023, never application startup."""
from datetime import datetime
from sqlalchemy import Boolean, CheckConstraint, ForeignKey, Integer, JSON, Unicode, text
from app.storage_types import DateTime, String
from sqlalchemy.orm import Mapped, mapped_column
from app.database import Base
from app import models, medical_knowledge_models

EXPLICIT = {"requires_explicit_migration": True}


class BibliographySettings(Base):
    __tablename__ = "bibliography_settings"
    __table_args__ = (CheckConstraint("id = 1 AND version > 0", name="ck_bibliography_settings_singleton"), {"info": EXPLICIT})
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False, default=1)
    paused: Mapped[bool] = mapped_column(Boolean, nullable=False, default=False, server_default=text("0"))
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    updated_by: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="NO ACTION"))
    updated_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=datetime.utcnow)


class BibliographyTopicVisibility(Base):
    __tablename__ = "bibliography_topic_visibility"
    __table_args__ = (CheckConstraint("version > 0", name="ck_bibliography_topic_version"), {"info": EXPLICIT})
    topic_id: Mapped[int] = mapped_column(ForeignKey("medical_knowledge_topics.id", ondelete="NO ACTION"), primary_key=True)
    enabled: Mapped[bool] = mapped_column(Boolean, nullable=False, default=True, server_default=text("1"))
    version: Mapped[int] = mapped_column(Integer, nullable=False, default=1)
    updated_by: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="NO ACTION"))
    updated_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=datetime.utcnow)


class BibliographyManualLink(Base):
    __tablename__ = "bibliography_manual_links"
    __table_args__ = ({"info": EXPLICIT},)
    topic_id: Mapped[int] = mapped_column(ForeignKey("medical_knowledge_topics.id", ondelete="NO ACTION"), primary_key=True)
    source_id: Mapped[int] = mapped_column(ForeignKey("medical_evidence_sources.id", ondelete="NO ACTION"), primary_key=True)
    organization: Mapped[str] = mapped_column(Unicode(200), nullable=False)
    description: Mapped[str] = mapped_column(Unicode(2000), nullable=False, default="")
    identity_sha256: Mapped[str] = mapped_column(String(64), nullable=False)
    confirmed_by: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="NO ACTION"), nullable=False)
    confirmed_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=datetime.utcnow)


class BibliographyEvent(Base):
    __tablename__ = "bibliography_events"
    __table_args__ = ({"info": EXPLICIT},)
    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    action: Mapped[str] = mapped_column(String(40), nullable=False)
    topic_id: Mapped[int | None] = mapped_column(ForeignKey("medical_knowledge_topics.id", ondelete="NO ACTION"))
    source_id: Mapped[int | None] = mapped_column(ForeignKey("medical_evidence_sources.id", ondelete="NO ACTION"))
    actor_id: Mapped[int | None] = mapped_column(ForeignKey("users.id", ondelete="NO ACTION"))
    before: Mapped[dict | None] = mapped_column(JSON)
    after: Mapped[dict] = mapped_column(JSON, nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, nullable=False, default=datetime.utcnow)


TABLES = [model.__table__ for model in (BibliographySettings, BibliographyTopicVisibility, BibliographyManualLink, BibliographyEvent)]
