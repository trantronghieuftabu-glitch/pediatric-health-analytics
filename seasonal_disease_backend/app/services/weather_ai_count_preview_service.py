"""Authenticated preview orchestration; no public integration or fallback."""
from dataclasses import asdict
from datetime import datetime
from functools import lru_cache
import json
import time
import urllib.parse
import urllib.request
from zoneinfo import ZoneInfo

import pandas as pd

from app.services.weather_ai_count_catalog import COUNT_POLICY_BUNDLE, COUNT_POLICY_MANIFEST_SHA256
from app.services.weather_ai_count_runtime import CountModelBundle
from app.services.weather_ai_count_service import WeatherAICountService
from app.services.weather_ai_parent_policy_service import WeatherAIParentPolicyService
from app.weather_ai_count_preview_schemas import CountPreviewExplanation, CountPreviewRequest, CountPreviewResponse, CountPreviewResult


class CountPreviewError(RuntimeError):
    def __init__(self, code, status=503):
        self.code, self.status = code, status
        super().__init__(code)


@lru_cache(maxsize=1)
def get_preview_count_service():
    # Shared pinned runtime for Parent startup/options and authenticated preview.
    # Each router retains its own independent capability/auth boundary.
    return WeatherAICountService(CountModelBundle(COUNT_POLICY_BUNDLE, enabled=True, expected_manifest_sha256=COUNT_POLICY_MANIFEST_SHA256))


def fetch_preview_hourly(latitude, longitude, timezone):
    """One fixed-host fetch. Feature arithmetic stays in WeatherFeatureBuilder.

    The V3 fetch helper discards full daily aggregates, so this narrow Count-only
    transport retains hourly data to enforce the strict168-hour Count contract.
    """
    params = {"latitude":latitude,"longitude":longitude,"timezone":timezone,"past_days":6,"forecast_days":1,
        "hourly":"temperature_2m,relative_humidity_2m,precipitation,rain,weather_code,wind_speed_10m,wind_gusts_10m"}
    try:
        with urllib.request.urlopen("https://api.open-meteo.com/v1/forecast?"+urllib.parse.urlencode(params), timeout=15) as response:
            return json.loads(response.read().decode("utf-8"))["hourly"]
    except Exception as exc:
        raise CountPreviewError("COUNT_WEATHER_UNAVAILABLE", 502) from exc


class WeatherAICountPreviewService:
    def __init__(self, count: WeatherAICountService, policy: WeatherAIParentPolicyService, *, fetch_hourly=fetch_preview_hourly):
        self.count, self.policy, self.fetch_hourly = count, policy, fetch_hourly

    def preview(self, request: CountPreviewRequest) -> CountPreviewResponse:
        started=time.perf_counter(); timings={}
        builder=self.count._builder()  # verifies and loads pinned Count bundle lazily
        age=builder._normalize_option(request.age_group,list(builder.category_mappings["age_group"]),"age_group")
        gender=builder._normalize_option(request.gender,list(builder.category_mappings["gender"]),"gender")
        if request.weather_input == "LOCAL_DAILY":
            context=self.count.prepare_daily(age,gender,request.daily_weather,anchor_date=request.anchor_date,
                weather_context_source=request.weather_context_source,current_day_complete=request.current_day_complete,
                timezone=request.timezone,latitude=request.latitude,longitude=request.longitude)
        else:
            anchor=datetime.now(ZoneInfo(request.timezone)).date()
            if request.anchor_date is not None and request.anchor_date != anchor:
                raise ValueError("Realtime forecast preview only supports today's local date")
            hourly=self.fetch_hourly(request.latitude,request.longitude,request.timezone)
            try:
                values=pd.DataFrame(hourly)
                times=pd.to_datetime(values["time"],errors="raise")
                if times.isna().any() or times.dt.tz is not None: raise ValueError("Invalid local timestamp")
                wanted=(times >= pd.Timestamp(anchor)-pd.Timedelta(days=6)) & (times < pd.Timestamp(anchor)+pd.Timedelta(days=1))
                hourly=values.loc[wanted].to_dict("list")
                context=self.count.prepare_hourly(age,gender,hourly,anchor_date=anchor,weather_context_source="forecast_runtime",
                    current_day_complete=False,timezone=request.timezone,latitude=request.latitude,longitude=request.longitude)
            except (ValueError,TypeError,KeyError) as exc:
                raise CountPreviewError("COUNT_WEATHER_CONTINUITY_INVALID",422) from exc
        timings["prepare_context"]=1000*(time.perf_counter()-started)
        stage=time.perf_counter()
        predictions=self.count.predict(context)  # all221, before any policy filtering
        timings["predict_221"]=1000*(time.perf_counter()-stage)
        stage=time.perf_counter()
        snapshot=self.policy.get_parent_eligibility_snapshot() if request.preview_mode == "PARENT_ELIGIBLE" else None
        timings["policy_snapshot"]=1000*(time.perf_counter()-stage)
        stage=time.perf_counter()
        enabled=set(snapshot.enabled_ids) if snapshot else None
        candidates=[p for p in predictions if enabled is None or p.disease_group_id in enabled]
        selected=sorted(candidates,key=lambda p:-p.estimated_count_h14)[:request.top_k]  # stable manifest-order ties
        timings["filter_sort_topk"]=1000*(time.perf_counter()-stage)
        stage=time.perf_counter(); results=[]
        for rank,prediction in enumerate(selected,1):
            explanation=self.count.explain(prediction.disease_group_id,context)
            values=asdict(explanation)
            results.append(CountPreviewResult(disease_group_id=prediction.disease_group_id,disease_name=prediction.disease_name,
                rank=rank,estimated_count_h14=prediction.estimated_count_h14,
                support_group=prediction.support.support_group,train_nonzero_windows=prediction.support.train_nonzero_windows,
                train_encounter_count=prediction.support.train_encounter_count,train_active_encounter_days=prediction.support.train_active_encounter_days,
                low_support_warning=prediction.support.low_support_warning,reliability_status=prediction.support.reliability_status,
                parent_enabled=True if snapshot else None,explanation=CountPreviewExplanation(**values)))
        timings["shap_selected"]=1000*(time.perf_counter()-stage)
        provenance=predictions[0].provenance
        result=CountPreviewResponse(preview_mode=request.preview_mode,anchor_date=context.features.anchor_date,
            age_group=age,gender=gender,top_k_requested=request.top_k,eligible_count=len(candidates) if snapshot else None,
            returned_count=len(results),empty_reason="NO_ELIGIBLE_DISEASES" if snapshot and not candidates else None,
            weather_context_provenance={**asdict(context.weather),"weather_input":request.weather_input},
            model_manifest_sha256=provenance.manifest_sha256,feature_schema_sha256=provenance.feature_schema_sha256,
            ranking_rule_sha256=provenance.phase3_ranking_rule_lock_sha256,policy_snapshot_revision=snapshot.revision if snapshot else None,
            results=results,timings_ms=timings)
        result.timings_ms["total_compute"]=1000*(time.perf_counter()-started)
        return result
