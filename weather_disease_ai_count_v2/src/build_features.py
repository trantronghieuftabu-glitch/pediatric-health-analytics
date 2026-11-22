"""V3 data contract frozen locally for Count V2; no production dependency."""
from __future__ import annotations
from pathlib import Path
from typing import Any, Iterable
import numpy as np
import pandas as pd
import math
MAX_HORIZON = 14
WEATHER_WINDOWS = (3, 7)


def month_to_season(month: int) -> str:
    if int(month) in {12, 1, 2, 3, 4}:
        return "Mùa khô"
    if int(month) in {5, 6, 7, 8, 9, 10, 11}:
        return "Mùa mưa"
    raise ValueError(f"Invalid calendar month: {month}")


def build_weather_features(
    daily_weather: pd.DataFrame,
    windows: Iterable[int] = WEATHER_WINDOWS,
) -> tuple[pd.DataFrame, pd.DataFrame, list[str]]:
    """Create current and exact trailing weather features ending at D."""
    windows_tuple = tuple(int(value) for value in windows)
    if windows_tuple != WEATHER_WINDOWS:
        raise ValueError("V3 weather lookback must be exactly current + 3d + 7d")
    daily = daily_weather.sort_values("date", kind="mergesort").reset_index(drop=True)
    features = pd.DataFrame({"anchor_date": pd.to_datetime(daily["date"]).dt.normalize()})
    current_map = {
        "weather_code_daily": "weather_code_current",
        "temperature_mean_daily": "temperature_mean_current",
        "temperature_max_daily": "temperature_max_current",
        "temperature_min_daily": "temperature_min_current",
        "humidity_mean_daily": "humidity_mean_current",
        "humidity_max_daily": "humidity_max_current",
        "humidity_min_daily": "humidity_min_current",
        "wind_speed_mean_daily": "wind_speed_mean_current",
        "wind_speed_max_daily": "wind_speed_max_current",
        "precipitation_sum_daily": "precipitation_sum_current",
        "rain_sum_daily": "rain_sum_current",
        "wind_gust_max_daily": "wind_gust_max_current",
    }
    for source, destination in current_map.items():
        if source in daily.columns:
            features[destination] = daily[source].to_numpy()
    if "rain_sum_daily" in daily.columns:
        features["rain_day_current"] = (daily["rain_sum_daily"] > 0).astype("int8")

    for window in windows_tuple:
        suffix = f"{window}d"
        features[f"temperature_mean_{suffix}"] = daily["temperature_mean_daily"].rolling(
            window, min_periods=window
        ).mean()
        features[f"temperature_max_{suffix}"] = daily["temperature_max_daily"].rolling(
            window, min_periods=window
        ).max()
        features[f"temperature_min_{suffix}"] = daily["temperature_min_daily"].rolling(
            window, min_periods=window
        ).min()
        features[f"humidity_mean_{suffix}"] = daily["humidity_mean_daily"].rolling(
            window, min_periods=window
        ).mean()
        features[f"humidity_max_{suffix}"] = daily["humidity_max_daily"].rolling(
            window, min_periods=window
        ).max()
        features[f"humidity_min_{suffix}"] = daily["humidity_min_daily"].rolling(
            window, min_periods=window
        ).min()
        features[f"wind_speed_mean_{suffix}"] = daily["wind_speed_mean_daily"].rolling(
            window, min_periods=window
        ).mean()
        features[f"wind_speed_max_{suffix}"] = daily["wind_speed_max_daily"].rolling(
            window, min_periods=window
        ).max()
        if "precipitation_sum_daily" in daily.columns:
            features[f"precipitation_sum_{suffix}"] = daily[
                "precipitation_sum_daily"
            ].rolling(window, min_periods=window).sum()
        if "rain_sum_daily" in daily.columns:
            features[f"rain_sum_{suffix}"] = daily["rain_sum_daily"].rolling(
                window, min_periods=window
            ).sum()
            features[f"rain_days_{suffix}"] = (daily["rain_sum_daily"] > 0).rolling(
                window, min_periods=window
            ).sum()
            features[f"rain_max_daily_{suffix}"] = daily["rain_sum_daily"].rolling(
                window, min_periods=window
            ).max()
        if "wind_gust_max_daily" in daily.columns:
            features[f"wind_gust_max_{suffix}"] = daily["wind_gust_max_daily"].rolling(
                window, min_periods=window
            ).max()

    weather_columns = [column for column in features.columns if column != "anchor_date"]
    numeric_columns = [column for column in weather_columns if column != "weather_code_current"]
    features[numeric_columns] = features[numeric_columns].round(6)
    provenance = pd.DataFrame(
        {
            "anchor_date": features["anchor_date"],
            "current_start": features["anchor_date"],
            "current_end": features["anchor_date"],
            "lookback_3d_start": features["anchor_date"] - pd.to_timedelta(2, unit="D"),
            "lookback_3d_end": features["anchor_date"],
            "lookback_7d_start": features["anchor_date"] - pd.to_timedelta(6, unit="D"),
            "lookback_7d_end": features["anchor_date"],
            "weather_complete": ~features[weather_columns].isna().any(axis=1),
        }
    )
    return features, provenance, weather_columns


def add_calendar_features(frame: pd.DataFrame) -> pd.DataFrame:
    result = frame.copy()
    result["anchor_date"] = pd.to_datetime(result["anchor_date"], errors="raise").dt.normalize()
    result["month"] = result["anchor_date"].dt.month.astype("int16")
    result["season"] = result["month"].map(month_to_season)
    day = result["anchor_date"].dt.dayofyear
    result["day_of_year_sin"] = np.sin(2 * math.pi * day / 365.25)
    result["day_of_year_cos"] = np.cos(2 * math.pi * day / 365.25)
    return result


def build_contexts(
    daily_cases: pd.DataFrame,
    weather_features: pd.DataFrame,
    weather_columns: list[str],
    max_horizon: int = MAX_HORIZON,
) -> tuple[pd.DataFrame, list[str], dict[str, Any]]:
    patient_min = pd.Timestamp(daily_cases["date"].min()).normalize()
    patient_max = pd.Timestamp(daily_cases["date"].max()).normalize()
    last_anchor = patient_max - pd.to_timedelta(max_horizon - 1, unit="D")
    complete_weather = ~weather_features[weather_columns].isna().any(axis=1)
    available = weather_features.loc[
        complete_weather
        & (weather_features["anchor_date"] >= patient_min)
        & (weather_features["anchor_date"] <= last_anchor)
    ].copy()
    if available.empty:
        raise ValueError("No valid anchors have complete 7-day weather and H14 target coverage")
    anchor_dates = pd.DatetimeIndex(available["anchor_date"].unique()).sort_values()
    expected = pd.date_range(anchor_dates.min(), anchor_dates.max(), freq="D")
    if not anchor_dates.equals(expected):
        raise ValueError("Valid anchor universe is not a continuous daily range")

    pairs = daily_cases[["age_group", "gender"]].drop_duplicates().sort_values(
        ["age_group", "gender"], kind="mergesort"
    ).reset_index(drop=True)
    pairs["pair_code"] = [f"C{index:02d}" for index in range(len(pairs))]
    anchor_frame = pd.DataFrame({"anchor_date": anchor_dates})
    contexts = anchor_frame.merge(pairs, how="cross")
    contexts["query_id"] = (
        "Q"
        + contexts["anchor_date"].dt.strftime("%Y%m%d")
        + "_"
        + contexts["pair_code"]
    )
    contexts = contexts.merge(
        available, on="anchor_date", how="left", validate="many_to_one"
    )
    contexts = add_calendar_features(contexts)
    model_feature_columns = [
        "age_group",
        "gender",
        "month",
        "season",
        "day_of_year_sin",
        "day_of_year_cos",
        *weather_columns,
    ]
    contexts = contexts[
        ["query_id", "anchor_date", *model_feature_columns]
    ].sort_values(["anchor_date", "age_group", "gender"], kind="mergesort").reset_index(drop=True)
    if contexts["query_id"].duplicated().any():
        raise ValueError("Duplicate query_id detected")
    metadata = {
        "anchor_date_from": str(anchor_dates.min().date()),
        "anchor_date_to": str(anchor_dates.max().date()),
        "unique_anchor_dates": int(len(anchor_dates)),
        "age_gender_pairs": int(len(pairs)),
        "queries": int(len(contexts)),
        "last_patient_date": str(patient_max.date()),
        "max_target_end": str((anchor_dates.max() + pd.to_timedelta(13, unit="D")).date()),
    }
    return contexts, model_feature_columns, metadata
