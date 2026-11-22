"""Count-only weather validation/provenance using the unchanged V3 feature math.

No provider fetch, config singleton, DB, router, eligibility or Parent TopK policy.
"""
from datetime import date
import math

import numpy as np
import pandas as pd

from app.services.weather_ai_count_runtime import CountModelBundle
from app.services.weather_ai_features import DEFAULT_TIMEZONE, WeatherFeatureBuilder
from app.weather_ai_count_schemas import CountPreparedContext, CountWeatherProvenance


class WeatherAICountService:
    def __init__(self, bundle: CountModelBundle):
        self.bundle = bundle  # Import/construction never loads models or touches files.

    def _builder(self):
        return WeatherFeatureBuilder(list(self.bundle.feature_order), self.bundle.category_mappings)

    @staticmethod
    def _context(anchor_date, source, current_day_complete, timezone, latitude, longitude):
        if type(anchor_date) is not date:
            raise ValueError("Count anchor_date must be a calendar date")
        if source not in {"observed_historical", "forecast_runtime"}:
            raise ValueError("Count weather source must explicitly distinguish observed/forecast")
        if not isinstance(current_day_complete, bool):
            raise ValueError("Count current_day_complete must be explicit")
        if source == "observed_historical" and not current_day_complete:
            raise ValueError("Observed historical current-day aggregate must be complete")
        if source == "forecast_runtime" and current_day_complete:
            raise ValueError("Forecast current-day weather is not complete observed weather")
        if timezone not in {DEFAULT_TIMEZONE, "Asia/Bangkok"}:
            raise ValueError("Count timezone must preserve the locked UTC+7 calendar")
        if (latitude is None) != (longitude is None):
            raise ValueError("Coordinates must be supplied together")
        if latitude is not None:
            try:
                lat, lon = float(latitude), float(longitude)
            except (ValueError, TypeError) as exc:
                raise ValueError("Invalid Count weather coordinates") from exc
            if not math.isfinite(lat) or not math.isfinite(lon) or not -90 <= lat <= 90 or not -180 <= lon <= 180:
                raise ValueError("Invalid Count weather coordinates")

    @staticmethod
    def _daily_contract(builder, rows, anchor_date):
        daily = builder._daily_from_manual(rows)
        if daily.date.duplicated().any():
            raise ValueError("Duplicate Count daily weather dates")
        if not np.isfinite(daily.drop(columns="date").to_numpy(dtype=float)).all():
            raise ValueError("Nonfinite Count daily weather")
        anchor = pd.Timestamp(anchor_date)
        if (daily.date > anchor).any():
            raise ValueError("Count features cannot include weather after anchor date")
        expected = pd.date_range(anchor-pd.Timedelta(days=6), anchor)
        if not expected.isin(pd.DatetimeIndex(daily.date)).all():
            raise ValueError("Count weather needs every day D-6..D, including D")
        if not pd.DatetimeIndex(daily.date).equals(pd.date_range(daily.date.min(), anchor)):
            raise ValueError("Count weather history must be continuous")
        return daily

    def prepare_daily(self, age_group: str, gender: str, rows: list[dict], *, anchor_date: date, weather_context_source: str, current_day_complete: bool, timezone: str = DEFAULT_TIMEZONE, latitude: float | None = None, longitude: float | None = None) -> CountPreparedContext:
        self._context(anchor_date, weather_context_source, current_day_complete, timezone, latitude, longitude)
        builder = self._builder()
        daily = self._daily_contract(builder, rows, anchor_date)
        prepared = builder.prepare(age_group, gender, {"daily": rows}, None, None, timezone, anchor_date)
        provenance = CountWeatherProvenance(weather_context_source, anchor_date, len(daily), current_day_complete, "caller_declared_daily_aggregates", timezone)
        return CountPreparedContext(prepared, provenance)

    def prepare_hourly(self, age_group: str, gender: str, hourly: dict, *, anchor_date: date, weather_context_source: str, current_day_complete: bool, timezone: str = DEFAULT_TIMEZONE, latitude: float | None = None, longitude: float | None = None) -> CountPreparedContext:
        self._context(anchor_date, weather_context_source, current_day_complete, timezone, latitude, longitude)
        builder = self._builder()
        if "time" not in hourly or pd.to_datetime(hourly["time"], errors="coerce").isna().any():
            raise ValueError("Invalid Count hourly timestamps")
        values = builder._hourly_frame(hourly)
        if not np.isfinite(values.drop(columns="time").to_numpy(dtype=float)).all():
            raise ValueError("Nonfinite Count hourly weather")
        if values.time.dt.tz is not None:
            raise ValueError("Count hourly timestamps must use explicit local UTC+7 calendar")
        expected = pd.date_range(pd.Timestamp(anchor_date)-pd.Timedelta(days=6), periods=168, freq="h")
        if not pd.DatetimeIndex(values.time).equals(expected):
            raise ValueError("Count hourly weather needs all168 unique local hours D-6..D")
        daily = builder._daily_from_hourly(values)
        rows = daily.assign(date=daily.date.dt.strftime("%Y-%m-%d")).to_dict("records")
        result = self.prepare_daily(age_group, gender, rows, anchor_date=anchor_date, weather_context_source=weather_context_source, current_day_complete=current_day_complete, timezone=timezone, latitude=latitude, longitude=longitude)
        provenance = CountWeatherProvenance(weather_context_source, anchor_date, 7, current_day_complete, "complete_hourly_window", timezone)
        return CountPreparedContext(result.features, provenance)

    def predict(self, context: CountPreparedContext):
        return self.bundle.predict_counts(context.features)

    def explain(self, disease_group_id: str, context: CountPreparedContext):
        return self.bundle.explain(disease_group_id, context.features)
