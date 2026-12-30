"""Authenticated Count preview contract, separate from V3/Parent DTOs."""
from datetime import date
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, FiniteFloat, StrictInt, model_validator

PreviewMode = Literal["ALL_MODELS", "PARENT_ELIGIBLE"]


class CountPreviewRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    age_group: str
    gender: str
    top_k: Annotated[StrictInt, Field(ge=1, le=20)] = 5
    preview_mode: PreviewMode = "ALL_MODELS"
    weather_input: Literal["REALTIME_FORECAST", "LOCAL_DAILY"] = "REALTIME_FORECAST"
    latitude: Annotated[FiniteFloat, Field(ge=-90, le=90)] | None = None
    longitude: Annotated[FiniteFloat, Field(ge=-180, le=180)] | None = None
    timezone: Literal["Asia/Ho_Chi_Minh", "Asia/Bangkok"] = "Asia/Ho_Chi_Minh"
    anchor_date: date | None = None
    daily_weather: list[dict] | None = None
    weather_context_source: Literal["observed_historical", "forecast_runtime"] | None = None
    current_day_complete: bool | None = None

    @model_validator(mode="after")
    def validate_weather_contract(self):
        if self.weather_input == "REALTIME_FORECAST":
            if self.latitude is None or self.longitude is None:
                raise ValueError("Realtime preview requires latitude and longitude")
            if self.daily_weather is not None or self.weather_context_source is not None or self.current_day_complete is not None:
                raise ValueError("Realtime provenance is server-owned")
        elif self.anchor_date is None or self.daily_weather is None or self.weather_context_source is None or self.current_day_complete is None:
            raise ValueError("Local daily preview requires date, seven-day weather and explicit provenance")
        return self


class CountPreviewFactor(BaseModel):
    feature_name: str
    feature_value: str | FiniteFloat
    contribution_raw_log_count: FiniteFloat
    direction: Literal["UP", "DOWN", "NEUTRAL"]


class CountPreviewExplanation(BaseModel):
    base_raw_log_count: FiniteFloat
    raw_log_count: FiniteFloat
    estimated_count_h14: Annotated[FiniteFloat, Field(ge=0)]
    factors: Annotated[list[CountPreviewFactor], Field(min_length=45, max_length=45)]
    additivity_max_abs_error: FiniteFloat
    output_space: Literal["raw_log_expected_encounter_count"]


class CountPreviewResult(BaseModel):
    disease_group_id: str
    disease_name: str
    rank: int
    estimated_count_h14: Annotated[FiniteFloat, Field(ge=0)]
    support_group: str
    train_nonzero_windows: int
    train_encounter_count: int
    train_active_encounter_days: int
    low_support_warning: bool
    reliability_status: Literal["NOT_ESTABLISHED"]
    parent_enabled: bool | None
    explanation: CountPreviewExplanation


class CountPreviewResponse(BaseModel):
    model_family: Literal["count_v2"] = "count_v2"
    preview_mode: PreviewMode
    anchor_date: date
    age_group: str
    gender: str
    model_count: Literal[221] = 221
    top_k_requested: int
    eligible_count: int | None
    returned_count: int
    empty_reason: Literal["NO_ELIGIBLE_DISEASES"] | None = None
    weather_context_provenance: dict
    model_manifest_sha256: str
    feature_schema_sha256: str
    ranking_rule_sha256: str
    policy_snapshot_revision: str | None
    results: list[CountPreviewResult]
    timings_ms: dict[str, float]
