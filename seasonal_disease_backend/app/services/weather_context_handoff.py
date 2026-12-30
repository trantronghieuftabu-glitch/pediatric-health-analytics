"""Internal immutable transport handoff, never a client-supplied coverage token.

No feature arithmetic, model import, DB, network or global activation. Capture is
request/context-local and explicitly opted into by an internal caller. V3 does
not require Count coverage; strict validation belongs to the Count consumer.
"""
from contextlib import contextmanager
from contextvars import ContextVar
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone as utc
import math

HOURLY_FIELDS = ("time", "temperature_2m", "relative_humidity_2m", "precipitation", "rain", "weather_code", "wind_speed_10m", "wind_gusts_10m")
LOCAL_ZONES = {"Asia/Ho_Chi_Minh", "Asia/Bangkok"}  # locked UTC+7, no DST


@dataclass(frozen=True, slots=True, repr=False)
class WeatherContextEnvelope:
    anchor_date: date
    timezone: str
    source_type: str
    current_day_complete: bool
    provider: str
    retrieved_at: datetime
    hourly: tuple[tuple[str, tuple], ...] = field(repr=False)
    version: int = 1

    def __post_init__(self):
        if not isinstance(self.hourly, tuple) or len(self.hourly) > 8:
            raise ValueError("HANDOFF_IMMUTABILITY_INVALID")
        for column in self.hourly:
            if not isinstance(column, tuple) or len(column) != 2 or not isinstance(column[0], str) or len(column[0]) > 40:
                raise ValueError("HANDOFF_IMMUTABILITY_INVALID")
            values = column[1]
            if not isinstance(values, tuple) or len(values) > 192 or any(type(v) not in (str, int, float) or isinstance(v, str) and len(v) > 40 for v in values):
                raise ValueError("HANDOFF_IMMUTABILITY_INVALID")

    @classmethod
    def from_hourly(cls, hourly, *, anchor_date, timezone, source_type, current_day_complete, provider):
        # Bound copying/IPC, preserve invalid/missing coverage for the Count
        # validator rather than imputing, sorting or silently dropping hours.
        if not isinstance(hourly, dict) or set(hourly) != set(HOURLY_FIELDS):
            raise ValueError("HANDOFF_FIELDS_INVALID")
        if any(not isinstance(hourly[key], (list, tuple)) or len(hourly[key]) > 192 for key in HOURLY_FIELDS):
            raise ValueError("HANDOFF_SIZE_INVALID")
        times = tuple(hourly["time"])
        if any(not isinstance(value, str) or len(value) > 40 for value in times):
            raise ValueError("HANDOFF_TIMESTAMPS_INVALID")
        columns = [("time", times)]
        for key in HOURLY_FIELDS[1:]:
            if any(type(value) not in (int, float) for value in hourly[key]):
                raise ValueError("HANDOFF_NUMERIC_INVALID")
            columns.append((key, tuple(hourly[key])))
        return cls(anchor_date, timezone, source_type, current_day_complete, provider, datetime.now(utc.utc), tuple(columns))

    def hourly_payload(self):
        return {key: list(values) for key, values in self.hourly}

    def validate_count(self):
        """Coverage/provenance only; actual feature math stays in the builder."""
        if self.version != 1 or type(self.anchor_date) is not date or self.timezone not in LOCAL_ZONES:
            raise ValueError("HANDOFF_CALENDAR_INVALID")
        if not isinstance(self.current_day_complete, bool):
            raise ValueError("HANDOFF_COMPLETENESS_INVALID")
        allowed = {("forecast_runtime", "open_meteo_forecast", False), ("observed_historical", "observed_hourly_import", True)}
        if (self.source_type, self.provider, self.current_day_complete) not in allowed:
            raise ValueError("HANDOFF_PROVENANCE_INVALID")
        if not isinstance(self.retrieved_at, datetime) or self.retrieved_at.tzinfo is None:
            raise ValueError("HANDOFF_RETRIEVAL_INVALID")
        if tuple(key for key, _ in self.hourly) != HOURLY_FIELDS:
            raise ValueError("HANDOFF_FIELDS_INVALID")
        columns = dict(self.hourly)
        if any(len(values) != 168 for values in columns.values()):
            raise ValueError("HANDOFF_COVERAGE_INVALID")
        start = datetime.combine(self.anchor_date - timedelta(days=6), datetime.min.time())
        try:
            times = tuple(datetime.fromisoformat(value) for value in columns["time"])
        except (ValueError, TypeError) as exc:
            raise ValueError("HANDOFF_TIMESTAMPS_INVALID") from exc
        if any(value.tzinfo is not None for value in times) or times != tuple(start + timedelta(hours=i) for i in range(168)):
            raise ValueError("HANDOFF_COVERAGE_INVALID")
        if any(type(value) not in (int, float) or not math.isfinite(value) for key in HOURLY_FIELDS[1:] for value in columns[key]):
            raise ValueError("HANDOFF_NUMERIC_INVALID")
        return {"coverage_start": times[0].isoformat(), "coverage_end": times[-1].isoformat(),
                "expected_local_dates": tuple((start + timedelta(days=i)).date().isoformat() for i in range(7)),
                "hours_per_day": (24,) * 7, "hour_count": 168,
                "coverage_quality": "complete_hourly_window", "source_type": self.source_type,
                "current_day_complete": self.current_day_complete, "timezone": self.timezone}


@dataclass(slots=True, repr=False)
class WeatherCapture:
    envelope: WeatherContextEnvelope | None = None
    error: str | None = None


_capture = ContextVar("weather_context_capture", default=None)


@contextmanager
def capture_weather_context():
    capture = WeatherCapture()
    token = _capture.set(capture)
    try:
        yield capture
    finally:
        _capture.reset(token)


def observe_forecast_hourly(hourly, anchor_date, timezone):
    capture = _capture.get()
    if capture is None:
        return  # production default: one context-local lookup, no copy/model
    try:
        capture.envelope = WeatherContextEnvelope.from_hourly(hourly, anchor_date=anchor_date,
            timezone=timezone, source_type="forecast_runtime", current_day_complete=False, provider="open_meteo_forecast")
    except Exception:
        capture.envelope = None
        capture.error = "HANDOFF_CAPTURE_INVALID"  # do not retain payload/exception


def prepare_count_handoff(service, envelope, age_group, gender):
    envelope.validate_count()  # before model load; no prepared-only shortcut
    return service.prepare_hourly(age_group, gender, envelope.hourly_payload(),
        anchor_date=envelope.anchor_date, weather_context_source=envelope.source_type,
        current_day_complete=envelope.current_day_complete, timezone=envelope.timezone)
