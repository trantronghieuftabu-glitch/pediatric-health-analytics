"""Ranking-only Parent contract. No V3 scores, counts or raw SHAP fields."""
from datetime import date
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, FiniteFloat, StrictInt


class ParentCountRequest(BaseModel):
    model_config = ConfigDict(extra="forbid")
    age_group: str = Field(min_length=1, max_length=40)
    gender: str = Field(min_length=1, max_length=20)
    top_k: Annotated[StrictInt, Field(ge=1, le=20, deprecated=True)] = 5  # Legacy input; the server selects the limit.
    latitude: Annotated[FiniteFloat, Field(ge=-90, le=90)]
    longitude: Annotated[FiniteFloat, Field(ge=-180, le=180)]
    timezone: Literal["Asia/Ho_Chi_Minh", "Asia/Bangkok"] = "Asia/Ho_Chi_Minh"


class ParentCountIdentity(BaseModel):
    disease_group_id: str
    disease_name: str


class ParentCountFactor(BaseModel):
    factor_id: Literal["age", "gender", "calendar", "temperature", "humidity", "wind", "precipitation", "weather"]
    display_name: str
    display_value: str
    direction: Literal["UP", "DOWN", "MIXED", "NEUTRAL"]
    group: Literal["DEMOGRAPHIC", "CALENDAR", "WEATHER"]


class ParentCountExplanation(ParentCountIdentity):
    semantics: Literal["MODEL_CONTRIBUTION_NOT_CAUSAL"] = "MODEL_CONTRIBUTION_NOT_CAUSAL"
    factors: list[ParentCountFactor]
    # Qualitative selection only: native raw log-count values stay server-side.
    primary_factor_ids: list[str] = Field(default_factory=list, max_length=3)


class ParentCountReferenceSelector(BaseModel):
    disease_group_id: str
    factor_type: Literal["WEATHER", "AGE", "SEX", "SEASONALITY"]
    factor_key: str
    factor_value: str | None


class ParentCountResult(ParentCountIdentity):
    rank: int
    limited_training_data: bool
    reliability_status: Literal["NOT_ESTABLISHED"] = "NOT_ESTABLISHED"
    knowledge_identity: ParentCountIdentity
    explanation: ParentCountExplanation
    reference_selectors: list[ParentCountReferenceSelector]


class ParentCountWeather(BaseModel):
    weather_context_source: Literal["forecast_runtime"]
    anchor_date: date
    history_days_available: Literal[7]
    current_day_complete: Literal[False]
    coverage_verification: Literal["complete_hourly_window"]
    timezone: Literal["Asia/Ho_Chi_Minh", "Asia/Bangkok"]


class ParentCountResponse(BaseModel):
    model_family: Literal["count_v2"] = "count_v2"
    response_kind: Literal["parent_count_ranking_v1"] = "parent_count_ranking_v1"
    status: Literal["OK", "NO_ELIGIBLE_DISEASES"]
    anchor_date: date
    age_group: str
    gender: str
    top_k_requested: int
    eligible_count: int
    returned_count: int
    horizon_days: Literal[14] = 14
    weather_provenance: ParentCountWeather
    model_manifest_sha256: str
    feature_schema_sha256: str
    ranking_rule_sha256: str
    policy_snapshot_revision: str
    caveats: list[Literal["FORECAST_DAY_NOT_OBSERVED_COMPLETE", "GEOGRAPHIC_CALIBRATION_NOT_ESTABLISHED", "NOT_DIAGNOSIS_OR_PERSONAL_PROBABILITY"]]
    results: list[ParentCountResult]
