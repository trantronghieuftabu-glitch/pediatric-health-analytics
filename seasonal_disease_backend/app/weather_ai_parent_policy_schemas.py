"""Admin governance DTOs; neither predictions nor Parent DTOs."""
from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt, StringConstraints, field_validator, model_validator

CountFamily = Literal["count_v2"]
PolicyReason = Annotated[str, StringConstraints(strict=True, strip_whitespace=True, min_length=1, max_length=1000)]


class ParentPolicyUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    enabled: StrictBool
    expected_version: Annotated[StrictInt, Field(ge=0)]
    reason: PolicyReason | None = None

    @field_validator("reason", mode="before")
    @classmethod
    def empty_reason_is_none(cls, value):
        return (value.strip() or None) if isinstance(value, str) else value

    @model_validator(mode="after")
    def enabling_requires_reason(self):
        if self.enabled and self.reason is None:
            raise ValueError("A reason is required when enabling a disease")
        return self


class ParentPolicyState(BaseModel):
    model_family: CountFamily = "count_v2"
    disease_group_id: str
    disease_name: str
    support_group: str
    train_nonzero_windows: int
    train_encounter_count: int
    train_active_encounter_days: int
    reliability_status: str
    enabled: bool
    policy_version: int
    explicit_policy: bool
    reason: str | None = None
    created_at: datetime | None = None
    updated_at: datetime | None = None
    created_by: int | None = None
    updated_by: int | None = None
    manifest_sha256: str


class ParentPolicyList(BaseModel):
    model_family: CountFamily = "count_v2"
    total: int
    items: list[ParentPolicyState]


class ParentPolicyHistoryEvent(BaseModel):
    id: int
    old_enabled: bool | None
    new_enabled: bool
    old_version: int
    new_version: int
    reason: str | None
    actor_user_id: int
    created_at: datetime


class ParentPolicyHistory(BaseModel):
    model_family: CountFamily = "count_v2"
    disease_group_id: str
    events: list[ParentPolicyHistoryEvent]


class ParentEligibilitySnapshot(BaseModel):
    model_config = ConfigDict(frozen=True)
    model_family: CountFamily = "count_v2"
    enabled_ids: tuple[str, ...]
    revision: str
    manifest_sha256: str
    source: Literal["database_explicit_policies"] = "database_explicit_policies"
