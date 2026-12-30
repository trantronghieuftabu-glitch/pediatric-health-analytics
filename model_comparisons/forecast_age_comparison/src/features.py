"""Notebook-compatible lag features; cohort discovery uses training months only."""
import numpy as np
import pandas as pd

CATEGORICAL = ["disease_target", "age_group", "target_season"]
NUMERIC = ["target_year", "target_month_num", "target_month_sin", "target_month_cos",
           "lag_1", "lag_2", "lag_3", "lag_4", "lag_5", "rolling_3", "rolling_5", "change_1"]
FEATURES = CATEGORICAL + NUMERIC


def season(month):
    return "Mùa khô" if month in (12, 1, 2, 3, 4) else "Mùa mưa"


def make_features(monthly, periods, cohort_end):
    expected = pd.period_range(min(periods), max(periods), freq="M").astype(str).tolist()
    if sorted(periods) != expected:
        raise ValueError("Missing source months: do not silently replace unavailable periods with zeros")
    combos = monthly.loc[monthly.period <= cohort_end, ["disease_target", "age_group"]].drop_duplicates()
    dense = combos.merge(pd.DataFrame({"period": expected}), how="cross").merge(
        monthly, on=["disease_target", "age_group", "period"], how="left", validate="one_to_one")
    # Within an observed source month, an absent encounter combination is a zero count.
    dense["case_count"] = dense.case_count.fillna(0).astype(int)
    dense = dense.sort_values(["disease_target", "age_group", "period"]).reset_index(drop=True)
    grouped = dense.groupby(["disease_target", "age_group"], sort=False)
    for lag in range(1, 6):
        dense[f"lag_{lag}"] = grouped.case_count.shift(lag)
    for window in (3, 5):
        dense[f"rolling_{window}"] = grouped.case_count.transform(
            lambda values: values.shift(1).rolling(window, min_periods=1).mean())
    dense["change_1"] = dense.lag_1 - dense.lag_2
    index = pd.PeriodIndex(dense.period, freq="M")
    dense["target_year"], dense["target_month_num"] = index.year, index.month
    dense["target_season"] = dense.target_month_num.map(season)
    dense["target_month_sin"] = np.sin(2 * np.pi * dense.target_month_num / 12)
    dense["target_month_cos"] = np.cos(2 * np.pi * dense.target_month_num / 12)
    usable = dense.dropna(subset=["lag_1"]).copy()
    usable[NUMERIC] = usable[NUMERIC].fillna(0)
    covered = monthly.merge(combos, on=["disease_target", "age_group"], how="inner")
    return usable, {
        "cohort_combinations": len(combos), "cohort_known_by": cohort_end,
        "unforecastable_future_encounters": int(monthly.case_count.sum() - covered.case_count.sum()),
    }
