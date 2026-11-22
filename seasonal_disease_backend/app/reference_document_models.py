"""Per-topic document visibility and durable deletion suppression."""
from datetime import datetime
from sqlalchemy import Boolean, CheckConstraint, ForeignKey, Integer, text
from app.storage_types import DateTime
from sqlalchemy.orm import Mapped, mapped_column
from app.database import Base
from app import medical_knowledge_models, models


class ReferenceDocumentState(Base):
    __tablename__ = 'reference_document_states'
    __table_args__ = (CheckConstraint('version > 0', name='ck_reference_document_version'),)
    topic_id: Mapped[int] = mapped_column(ForeignKey('medical_knowledge_topics.id', ondelete='NO ACTION'), primary_key=True)
    source_id: Mapped[int] = mapped_column(ForeignKey('medical_evidence_sources.id', ondelete='NO ACTION'), primary_key=True)
    visible: Mapped[bool] = mapped_column(Boolean, default=True, server_default=text('1'), nullable=False)
    deleted: Mapped[bool] = mapped_column(Boolean, default=False, server_default=text('0'), nullable=False)
    version: Mapped[int] = mapped_column(Integer, default=1, server_default=text('1'), nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, nullable=False)
    updated_by: Mapped[int | None] = mapped_column(ForeignKey('users.id', ondelete='NO ACTION'), nullable=True)


class ReferenceDocumentSchemaVersion(Base):
    """Distinguish create_all from completed one-time data migration."""
    __tablename__ = 'reference_document_schema_versions'
    version: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=False)
