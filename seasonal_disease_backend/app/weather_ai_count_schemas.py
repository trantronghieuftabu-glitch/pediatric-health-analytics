"""Internal Count V2 contracts. These are not public/Parent API DTOs."""
from dataclasses import dataclass
from datetime import date
from typing import Literal

from app.services.weather_ai_features import PreparedFeatures


@dataclass(frozen=True, slots=True)
class CountProvenance:
    family: Literal["count_v2"]
    bundle_id: str
    manifest_sha256: str
    feature_schema_sha256: str
    phase2_manifest_sha256: str
    phase2_selection_lock_sha256: str
    phase3_ranking_rule_lock_sha256: str


@dataclass(frozen=True, slots=True)
class CountSupport:
    support_group: str
    train_nonzero_windows: int
    train_zero_rate: float
    train_encounter_count: int
    train_active_encounter_days: int
    low_support_warning: bool
    reliability_status: Literal["NOT_ESTABLISHED"] = "NOT_ESTABLISHED"


@dataclass(frozen=True, slots=True)
class CountPrediction:
    disease_group_id: str
    disease_name: str
    estimated_count_h14: float
    raw_log_count: float
    support: CountSupport
    provenance: CountProvenance


@dataclass(frozen=True, slots=True)
class CountFactor:
    feature_name: str
    feature_value: str | float | int
    contribution_raw_log_count: float
    direction: Literal["UP", "DOWN", "NEUTRAL"]


@dataclass(frozen=True, slots=True)
class CountExplanation:
    disease_group_id: str
    base_raw_log_count: float
    raw_log_count: float
    estimated_count_h14: float
    factors: tuple[CountFactor, ...]
    additivity_max_abs_error: float
    count_link_scaled_error: float
    provenance: CountProvenance
    output_space: Literal["raw_log_expected_encounter_count"] = "raw_log_expected_encounter_count"


@dataclass(frozen=True, slots=True)
class CountWeatherProvenance:
    weather_context_source: Literal["observed_historical", "forecast_runtime"]
    anchor_date: date
    history_days_available: int
    current_day_complete: bool
    coverage_verification: Literal["caller_declared_daily_aggregates", "complete_hourly_window"]
    timezone: str


@dataclass(frozen=True, slots=True)
class CountPreparedContext:
    features: PreparedFeatures
    weather: CountWeatherProvenance
