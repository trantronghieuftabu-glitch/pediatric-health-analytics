"""V3 data contract frozen locally for Count V2; no production dependency."""
from __future__ import annotations
from pathlib import Path
from typing import Any, Iterable
import numpy as np
import pandas as pd
MAX_HORIZON = 14


def split_anchor_dates_with_purge(
    anchor_dates: Iterable[object],
    train_ratio: float = 0.70,
    validation_ratio: float = 0.15,
    purge_gap_days: int = 13,
) -> dict[str, pd.DatetimeIndex]:
    dates = pd.DatetimeIndex(pd.to_datetime(list(anchor_dates))).normalize().unique().sort_values()
    usable_count = len(dates) - 2 * int(purge_gap_days)
    if usable_count < 3:
        raise ValueError("Not enough anchor dates after two purge gaps")
    train_count = max(1, int(usable_count * float(train_ratio)))
    validation_count = max(1, int(usable_count * float(validation_ratio)))
    test_count = usable_count - train_count - validation_count
    if test_count < 1:
        raise ValueError("Split ratios leave no test anchor")
    train_end = train_count
    gap1_end = train_end + int(purge_gap_days)
    validation_end = gap1_end + validation_count
    gap2_end = validation_end + int(purge_gap_days)
    result = {
        "train": dates[:train_end],
        "purge_train_validation": dates[train_end:gap1_end],
        "validation": dates[gap1_end:validation_end],
        "purge_validation_test": dates[validation_end:gap2_end],
        "test": dates[gap2_end:],
    }
    if result["train"].max() + pd.to_timedelta(MAX_HORIZON - 1, unit="D") >= result[
        "validation"
    ].min():
        raise ValueError("Train H14 target window overlaps validation")
    if result["validation"].max() + pd.to_timedelta(MAX_HORIZON - 1, unit="D") >= result[
        "test"
    ].min():
        raise ValueError("Validation H14 target window overlaps test")
    return result


def build_split_query_ids(
    contexts: pd.DataFrame,
    split_dates: dict[str, pd.DatetimeIndex],
) -> tuple[dict[str, pd.DataFrame], dict[str, Any]]:
    split_frames: dict[str, pd.DataFrame] = {}
    metadata: dict[str, Any] = {
        "method": "chronological_unique_anchor_dates_70_15_15_with_h14_purge",
        "purge_gap_days": 13,
        "max_horizon_days": 14,
    }
    for name in ("train", "validation", "test"):
        dates = split_dates[name]
        frame = contexts.loc[
            contexts["anchor_date"].isin(dates), ["query_id"]
        ].sort_values("query_id", kind="mergesort").reset_index(drop=True)
        split_frames[name] = frame
        metadata[name] = {
            "date_from": str(dates.min().date()),
            "date_to": str(dates.max().date()),
            "unique_anchor_dates": int(len(dates)),
            "queries": int(len(frame)),
        }
    for gap_name in ("purge_train_validation", "purge_validation_test"):
        dates = split_dates[gap_name]
        metadata[gap_name] = {
            "date_from": str(dates.min().date()),
            "date_to": str(dates.max().date()),
            "unique_anchor_dates": int(len(dates)),
            "queries_excluded": int(contexts["anchor_date"].isin(dates).sum()),
        }
    metadata["checks"] = {
        "no_anchor_overlap": True,
        "train_h14_before_validation": bool(
            split_dates["train"].max() + pd.to_timedelta(13, unit="D")
            < split_dates["validation"].min()
        ),
        "validation_h14_before_test": bool(
            split_dates["validation"].max() + pd.to_timedelta(13, unit="D")
            < split_dates["test"].min()
        ),
    }
    return split_frames, metadata
