"""Count-scoped governance, independent of mutable ICD rows and model support."""
from datetime import datetime

from sqlalchemy import Boolean, CheckConstraint, ForeignKey, Index, Integer, Unicode, UniqueConstraint, column, event, false, func, text
from app.storage_types import DateTime, String
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base
from app import models  # noqa: F401 - register users for foreign keys


class WeatherAIParentDiseasePolicy(Base):
    __tablename__ = "weather_ai_parent_disease_policies"
    __table_args__ = (
        UniqueConstraint("model_family", "disease_group_id", name="uq_weather_parent_policy_family_disease"),
        CheckConstraint("model_family = 'count_v2'", name="ck_weather_parent_policy_family"),
        CheckConstraint("version >= 1", name="ck_weather_parent_policy_version"),
        CheckConstraint(func.length(func.trim(column("reason"))) > 0, name="ck_weather_parent_policy_reason_nonempty"),
        CheckConstraint("enabled = 0 OR reason IS NOT NULL", name="ck_weather_parent_policy_reason_when_enabled"),
        CheckConstraint(func.length(column("reason")) <= 1000, name="ck_weather_parent_policy_reason_length"),
        Index("ix_weather_parent_policy_family_enabled", "model_family", "enabled"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    model_family: Mapped[str] = mapped_column(String(32), nullable=False)
    disease_group_id: Mapped[str] = mapped_column(String(100), nullable=False)
    enabled: Mapped[bool] = mapped_column(Boolean(create_constraint=True, name="ck_weather_parent_policy_enabled"), default=False, server_default=false(), nullable=False)
    version: Mapped[int] = mapped_column(Integer, default=1, server_default=text("1"), nullable=False)
    reason: Mapped[str | None] = mapped_column(Unicode(1000), nullable=True)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, nullable=False)
    updated_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, nullable=False)
    created_by: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="NO ACTION"), nullable=False)
    updated_by: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="NO ACTION"), nullable=False)


class WeatherAIParentDiseasePolicyEvent(Base):
    """Insert-only repository contract, with ORM update/delete protection."""
    __tablename__ = "weather_ai_parent_disease_policy_events"
    __table_args__ = (
        UniqueConstraint("policy_id", "new_version", name="uq_weather_parent_event_policy_version"),
        CheckConstraint("old_version >= 0 AND new_version = old_version + 1", name="ck_weather_parent_event_version"),
        CheckConstraint("(old_version = 0 AND old_enabled IS NULL) OR (old_version > 0 AND old_enabled IS NOT NULL)", name="ck_weather_parent_event_initial"),
        CheckConstraint(func.length(func.trim(column("reason"))) > 0, name="ck_weather_parent_event_reason_nonempty"),
        CheckConstraint("new_enabled = 0 OR reason IS NOT NULL", name="ck_weather_parent_event_reason_when_enabled"),
        CheckConstraint(func.length(column("reason")) <= 1000, name="ck_weather_parent_event_reason_length"),
        Index("ix_weather_parent_event_actor_time", "actor_user_id", "created_at"),
    )

    id: Mapped[int] = mapped_column(Integer, primary_key=True)
    policy_id: Mapped[int] = mapped_column(ForeignKey("weather_ai_parent_disease_policies.id", ondelete="NO ACTION"), nullable=False)
    old_enabled: Mapped[bool | None] = mapped_column(Boolean(create_constraint=True, name="ck_weather_parent_event_old_enabled"), nullable=True)
    new_enabled: Mapped[bool] = mapped_column(Boolean(create_constraint=True, name="ck_weather_parent_event_new_enabled"), nullable=False)
    old_version: Mapped[int] = mapped_column(Integer, nullable=False)
    new_version: Mapped[int] = mapped_column(Integer, nullable=False)
    reason: Mapped[str | None] = mapped_column(Unicode(1000), nullable=True)
    actor_user_id: Mapped[int] = mapped_column(ForeignKey("users.id", ondelete="NO ACTION"), nullable=False)
    created_at: Mapped[datetime] = mapped_column(DateTime, default=datetime.utcnow, nullable=False)


@event.listens_for(WeatherAIParentDiseasePolicyEvent, "before_update")
@event.listens_for(WeatherAIParentDiseasePolicyEvent, "before_delete")
def _immutable_event(*_args):
    raise ValueError("Policy audit events are append-only")
