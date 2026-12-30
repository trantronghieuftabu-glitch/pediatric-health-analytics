"""Parent projection over the shared 5D pipeline, always PARENT_ELIGIBLE.

Knowledge and documents remain independent reads. This service never invokes
their routers (the current references router can schedule discovery).
"""
import math
import time

from app.services.parent_display_settings import read_display_settings
from app.services.weather_ai_count_preview_service import WeatherAICountPreviewService
from app.services.weather_ai_count_runtime import CountRuntimeError
from app.weather_ai_count_preview_schemas import CountPreviewRequest
from app.weather_ai_count_parent_schemas import (
    ParentCountExplanation, ParentCountFactor, ParentCountIdentity,
    ParentCountReferenceSelector, ParentCountResponse, ParentCountResult,
)


class _IdentityCheckedRuntime:
    """Delegate feature/inference math unchanged; enforce projection association."""
    def __init__(self, count, catalog):
        self.count, self.catalog, self.predictions = count, catalog, {}

    def __getattr__(self, name):
        return getattr(self.count, name)

    def predict(self, context):
        predictions = self.count.predict(context)
        expected = [(d.disease_group_id, d.disease_name) for d in self.catalog.diseases]
        if [(p.disease_group_id, p.disease_name) for p in predictions] != expected:
            raise CountRuntimeError("COUNT_PARENT_IDENTITY_INVALID")
        if any(not math.isfinite(p.estimated_count_h14) or p.estimated_count_h14 < 0
               or p.provenance.manifest_sha256 != self.catalog.manifest_sha256
               or p.support != self.catalog.by_id[p.disease_group_id].support for p in predictions):
            raise CountRuntimeError("COUNT_PARENT_PREDICTION_INVALID")
        self.predictions = {p.disease_group_id: p for p in predictions}
        return predictions

    def explain(self, identifier, context):
        explanation = self.count.explain(identifier, context)
        prediction = self.predictions[identifier]
        if (explanation.disease_group_id != identifier or explanation.provenance != prediction.provenance
                or not math.isclose(explanation.estimated_count_h14, prediction.estimated_count_h14, rel_tol=1e-12, abs_tol=1e-12)):
            raise CountRuntimeError("COUNT_PARENT_IDENTITY_INVALID")
        return explanation


LABELS = {
    "age": ("Nhóm tuổi", "DEMOGRAPHIC"), "gender": ("Giới tính", "DEMOGRAPHIC"),
    "calendar": ("Thời điểm trong năm", "CALENDAR"),
    "temperature": ("Nhiệt độ", "WEATHER"), "humidity": ("Độ ẩm", "WEATHER"),
    "wind": ("Gió", "WEATHER"), "precipitation": ("Mưa", "WEATHER"),
    "weather": ("Điều kiện thời tiết", "WEATHER"),
}


def _group(feature):
    if feature == "age_group": return "age"
    if feature == "gender": return "gender"
    if feature in {"month", "season", "day_of_year_sin", "day_of_year_cos"}: return "calendar"
    if feature.startswith("temperature_"): return "temperature"
    if feature.startswith("humidity_"): return "humidity"
    if feature.startswith("wind_"): return "wind"
    if feature.startswith(("rain_", "precipitation_")): return "precipitation"
    if feature == "weather_code_current": return "weather"
    raise CountRuntimeError("COUNT_PARENT_FACTOR_INVALID")


def project_explanation(item, response):
    grouped = {key: [] for key in LABELS}
    raw = {f.feature_name: f.feature_value for f in item.explanation.factors}
    for factor in item.explanation.factors:
        grouped[_group(factor.feature_name)].append(factor.contribution_raw_log_count)
    def weather_values(prefix, unit, label="Trung bình"):
        values = [f'{float(raw[prefix+window]):.1f}' for window in ("current", "3d", "7d")]
        return f'{label} hôm nay / 3 ngày / 7 ngày: {" / ".join(values)} {unit}'
    values = {
        "age": response.age_group, "gender": response.gender, "calendar": response.anchor_date.isoformat(),
        "temperature": weather_values("temperature_mean_", "°C"),
        "humidity": weather_values("humidity_mean_", "%"),
        "wind": weather_values("wind_speed_mean_", "km/h"),
        "precipitation": weather_values("precipitation_sum_", "mm", "Tổng lượng mưa"),
        "weather": f"Mã thời tiết hôm nay: {float(raw['weather_code_current']):g}",
    }
    factors, selectors = [], []
    positive = {key: math.fsum(x for x in values if x > 0) for key, values in grouped.items()}
    negative = {key: math.fsum(x for x in values if x < 0) for key, values in grouped.items()}
    net = {key: positive[key] + negative[key] for key in grouped}
    # Stable label order breaks ties. MIXED remains MIXED regardless of net sign.
    primary = sorted((key for key in grouped if net[key] > 1e-12), key=lambda key: -net[key])[:3]
    # Sort by total absolute contribution, not by an invented rank movement.
    for key in sorted(grouped, key=lambda key: -sum(abs(x) for x in grouped[key])):
        contributions = grouped[key]
        up, down = any(x > 0 for x in contributions), any(x < 0 for x in contributions)
        direction = "MIXED" if up and down else "UP" if up else "DOWN" if down else "NEUTRAL"
        label, group = LABELS[key]
        factors.append(ParentCountFactor(
            factor_id=key, display_name=label, display_value=values[key], direction=direction, group=group,
            contribution_log_expected_count=None if direction == "MIXED" else net[key],
        ))
        if net[key] > 1e-12:
            kind, selector_key, value = ("AGE", "age_group", response.age_group) if key == "age" else (
                ("SEX", "gender", response.gender) if key == "gender" else (
                    ("SEASONALITY", "time_of_year", None) if key == "calendar" else
                    ("WEATHER", "weather_condition" if key == "weather" else key, None)))
            selectors.append(ParentCountReferenceSelector(disease_group_id=item.disease_group_id,
                factor_type=kind, factor_key=selector_key, factor_value=value))
    return ParentCountExplanation(disease_group_id=item.disease_group_id, disease_name=item.disease_name,
        factors=factors, primary_factor_ids=primary), selectors


class WeatherAIParentCountService:
    def __init__(self, count, policy, **weather_transport):
        # A fresh association guard per request; the native bundle is shared.
        self.count, self.policy, self.weather_transport = count, policy, weather_transport
        self.last_timings_ms = {}

    def predict(self, request):
        runtime = _IdentityCheckedRuntime(self.count, self.policy.catalog)
        pipeline = WeatherAICountPreviewService(runtime, self.policy, **self.weather_transport)
        # Public clients never supply a preview mode or local scientific context.
        limit = read_display_settings(self.policy.db, allow_legacy=True).max_groups
        preview = pipeline.preview(CountPreviewRequest(**request.model_dump(exclude={"top_k"}),
                                                       top_k=limit, preview_mode="PARENT_ELIGIBLE"))
        started = time.perf_counter()
        results = []
        for item in preview.results:
            explanation, selectors = project_explanation(item, preview)
            identity = ParentCountIdentity(disease_group_id=item.disease_group_id, disease_name=item.disease_name)
            results.append(ParentCountResult(**identity.model_dump(), rank=item.rank,
                limited_training_data=item.low_support_warning, knowledge_identity=identity,
                explanation=explanation, reference_selectors=selectors))
        provenance = {k: v for k, v in preview.weather_context_provenance.items() if k != "weather_input"}
        result = ParentCountResponse(status="NO_ELIGIBLE_DISEASES" if not results else "OK",
            anchor_date=preview.anchor_date, age_group=preview.age_group, gender=preview.gender,
            top_k_requested=preview.top_k_requested, eligible_count=preview.eligible_count,
            returned_count=len(results), weather_provenance=provenance,
            model_manifest_sha256=preview.model_manifest_sha256, feature_schema_sha256=preview.feature_schema_sha256,
            ranking_rule_sha256=preview.ranking_rule_sha256, policy_snapshot_revision=preview.policy_snapshot_revision,
            caveats=["FORECAST_DAY_NOT_OBSERVED_COMPLETE", "GEOGRAPHIC_CALIBRATION_NOT_ESTABLISHED", "NOT_DIAGNOSIS_OR_PERSONAL_PROBABILITY"], results=results)
        self.last_timings_ms = {**preview.timings_ms, "parent_projection": 1000*(time.perf_counter()-started)}
        return result
