"""Bounded private notification DTOs; creation is server-internal only."""
from datetime import datetime, timezone
from typing import Literal
from pydantic import BaseModel, ConfigDict, Field, field_serializer, field_validator


class NotificationCreate(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    type: Literal["import_completed", "forecast_completed", "permissions_changed"]
    title: str = Field(min_length=1, max_length=200)
    message: str = Field(min_length=1, max_length=1000)
    target_path: Literal["/?section=data-import", "/?section=forecast"] | None = None
    event_key: str | None = Field(default=None, min_length=1, max_length=150)

    @field_validator("title", "message", "event_key")
    @classmethod
    def plain_text(cls, value):
        if value is not None and any(ord(c) < 32 or c in "<>" for c in value):
            raise ValueError("Notification fields must be plain text")
        return value


class NotificationOut(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    type: str
    title: str
    message: str
    created_at: datetime
    read_at: datetime | None
    target_path: str | None

    @field_serializer("created_at", "read_at")
    def utc_time(self, value):
        return value.replace(tzinfo=timezone.utc).isoformat() if value is not None else None


class NotificationList(BaseModel):
    items: list[NotificationOut]
    total: int
    offset: int
    limit: int


class UnreadCount(BaseModel):
    unread_count: int


class NotificationChange(BaseModel):
    changed: int
