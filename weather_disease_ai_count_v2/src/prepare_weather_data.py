"""V3 data contract frozen locally for Count V2; no production dependency."""
from __future__ import annotations
from pathlib import Path
from typing import Any, Iterable
import numpy as np
import pandas as pd
CANONICAL_WEATHER_PREFIXES = {'time': 'time', 'temperature_2m': 'temperature_2m', 'relative_humidity_2m': 'relative_humidity_2m', 'precipitation': 'precipitation', 'rain': 'rain', 'weather_code': 'weather_code', 'wind_speed_10m': 'wind_speed_10m', 'wind_gusts_10m': 'wind_gusts_10m'}
REQUIRED_WEATHER_COLUMNS = {'time', 'weather_code', 'relative_humidity_2m', 'wind_speed_10m', 'temperature_2m'}


def _weather_header_row(path: Path) -> int:
    with path.open("r", encoding="utf-8-sig") as handle:
        for line_number, line in enumerate(handle):
            if line.strip().startswith("time,"):
                return line_number
    raise ValueError("Weather CSV has no header row starting with 'time,'")


def _canonical_weather_name(column: str) -> str | None:
    stripped = str(column).strip()
    for prefix, canonical in CANONICAL_WEATHER_PREFIXES.items():
        if stripped == prefix or stripped.startswith(f"{prefix} ") or stripped.startswith(
            f"{prefix}("
        ):
            return canonical
    return None


def read_weather_hourly(path: Path) -> tuple[pd.DataFrame, dict[str, Any]]:
    header_row = _weather_header_row(path)
    raw = pd.read_csv(path, skiprows=header_row)
    actual_columns = [str(value) for value in raw.columns]
    rename: dict[str, str] = {}
    for column in raw.columns:
        canonical = _canonical_weather_name(str(column))
        if canonical is not None:
            if canonical in rename.values():
                raise ValueError(f"Multiple weather columns map to {canonical}")
            rename[str(column)] = canonical
    missing = sorted(REQUIRED_WEATHER_COLUMNS - set(rename.values()))
    if missing:
        raise ValueError(f"Weather source is missing {missing}; actual={actual_columns}")
    hourly = raw[list(rename)].rename(columns=rename).copy()
    hourly["time"] = pd.to_datetime(hourly["time"], errors="coerce")
    invalid_time = int(hourly["time"].isna().sum())
    hourly = hourly.dropna(subset=["time"]).copy()
    for column in hourly.columns:
        if column != "time":
            hourly[column] = pd.to_numeric(hourly[column], errors="coerce")
    hourly = hourly.sort_values("time", kind="mergesort").reset_index(drop=True)
    if hourly.duplicated("time").any():
        raise ValueError("Weather source contains duplicate timestamps")
    metadata = {
        "header_row_zero_based": int(header_row),
        "actual_columns": actual_columns,
        "canonical_mapping": rename,
        "hourly_rows": int(len(hourly)),
        "invalid_timestamps": invalid_time,
        "missing_values": {
            column: int(hourly[column].isna().sum())
            for column in hourly.columns
            if column != "time"
        },
    }
    return hourly, metadata


def _mode_or_nan(series: pd.Series) -> float:
    values = series.dropna()
    return float(values.mode().iloc[0]) if not values.empty else float("nan")


def build_daily_weather(hourly: pd.DataFrame) -> pd.DataFrame:
    frame = hourly.copy()
    frame["date"] = pd.to_datetime(frame["time"]).dt.normalize()
    aggregations: dict[str, tuple[str, Any]] = {
        "temperature_mean_daily": ("temperature_2m", "mean"),
        "temperature_max_daily": ("temperature_2m", "max"),
        "temperature_min_daily": ("temperature_2m", "min"),
        "humidity_mean_daily": ("relative_humidity_2m", "mean"),
        "humidity_max_daily": ("relative_humidity_2m", "max"),
        "humidity_min_daily": ("relative_humidity_2m", "min"),
        "weather_code_daily": ("weather_code", _mode_or_nan),
        "wind_speed_mean_daily": ("wind_speed_10m", "mean"),
        "wind_speed_max_daily": ("wind_speed_10m", "max"),
    }
    if "precipitation" in frame.columns:
        aggregations["precipitation_sum_daily"] = ("precipitation", "sum")
    if "rain" in frame.columns:
        aggregations["rain_sum_daily"] = ("rain", "sum")
    if "wind_gusts_10m" in frame.columns:
        aggregations["wind_gust_max_daily"] = ("wind_gusts_10m", "max")
    daily = frame.groupby("date", as_index=False).agg(**aggregations)
    daily = daily.sort_values("date", kind="mergesort").reset_index(drop=True)
    full_dates = pd.date_range(daily["date"].min(), daily["date"].max(), freq="D")
    missing_dates = full_dates.difference(pd.DatetimeIndex(daily["date"]))
    if len(missing_dates):
        raise ValueError(f"Weather source has {len(missing_dates)} missing calendar days")
    return daily
