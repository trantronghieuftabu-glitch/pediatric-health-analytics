"""Comparable A/B targets, train-only MASE scales and backend-faithful recursion."""
import numpy as np
import pandas as pd

from .data import AGE_LABELS
from .evaluation import metrics
from .features import season
from .benchmark_models import infer

KEYS_B = ["disease_target", "age_group"]


def target_panel(monthly, periods):
    index = pd.MultiIndex.from_product([sorted(periods), sorted(monthly.disease_target.unique()), AGE_LABELS],
                                     names=["period", *KEYS_B])
    return monthly.set_index(["period", *KEYS_B]).case_count.reindex(index, fill_value=0).rename("actual").reset_index()


def levels(panel):
    return {"A": panel.groupby(["period", "disease_target"], as_index=False).actual.sum(), "B": panel.copy()}


def scales(training_panel, level):
    keys = ["disease_target"] if level == "A" else KEYS_B
    ordered = training_panel.sort_values([*keys, "period"])
    differences = ordered.groupby(keys).actual.diff().abs()
    table = ordered.assign(difference=differences).groupby(keys).agg(
        mase_scale=("difference", "mean"), train_count=("actual", "sum"))
    # Mean training lag-1 error across the fixed panel; includes zero scales.
    return table.reset_index(), float(differences.mean())


def score(rows, scale_table, pooled_scale, level):
    keys = ["disease_target"] if level == "A" else KEYS_B
    base = metrics(rows.actual, rows.prediction)
    joined = rows.merge(scale_table, on=keys, validate="many_to_one", how="left")
    if joined.mase_scale.isna().any():
        raise ValueError("Missing training scale")
    errors = joined.assign(absolute_error=abs(joined.prediction - joined.actual))
    per_series = errors.groupby(keys).agg(mae=("absolute_error", "mean"), scale=("mase_scale", "first"))
    scalable = per_series.scale > 0
    zero = joined.mase_scale <= 0
    base.update(mase_pooled=base["mae"] / pooled_scale if pooled_scale > 0 else None,
                mase_macro=float((per_series.loc[scalable, "mae"] / per_series.loc[scalable, "scale"]).mean()) if scalable.any() else None,
                mase_scale_pooled=pooled_scale, mase_series_scaled=int(scalable.sum()),
                mase_series_zero=int((~scalable).sum()),
                zero_scale_actual=float(joined.loc[zero, "actual"].sum()),
                zero_scale_mae=float(abs(joined.loc[zero, "prediction"] - joined.loc[zero, "actual"]).mean()) if zero.any() else None,
                abs_error_p95=float(np.quantile(abs(rows.prediction - rows.actual), .95)),
                abs_error_p99=float(np.quantile(abs(rows.prediction - rows.actual), .99)),
                abs_error_max=float(abs(rows.prediction - rows.actual).max()))
    return base


def attach_predictions(actual_panel, feature_rows, predictions):
    estimated = feature_rows[["period", *KEYS_B]].assign(prediction=predictions)
    merged = actual_panel.merge(estimated, on=["period", *KEYS_B], how="left", validate="one_to_one")
    merged["forecast_available"] = merged.prediction.notna()
    # Cohorts unsupported by the fitted model have no forecast. Their entire
    # actual remains scored, exactly as in the earlier rf_new_rule experiment.
    merged["prediction"] = merged.prediction.fillna(0)
    return merged


def aggregate_a(rows):
    return rows.groupby(["period", "disease_target"], as_index=False)[["actual", "prediction"]].sum()


def naive_one_step(panel, first, last):
    ordered = panel.sort_values([*KEYS_B, "period"]).copy()
    ordered["prediction"] = ordered.groupby(KEYS_B).actual.shift(1)
    selected = ordered[(ordered.period >= first) & (ordered.period <= last)].copy()
    if selected.prediction.isna().any():
        raise ValueError("Naive baseline lacks prior month")
    selected["forecast_available"] = True
    return selected


def next_features(history, combinations, period):
    """Exact five-month lag/rolling formula, without reading future actuals."""
    target = pd.Period(period, freq="M")
    indexed = history.loc[history.period < str(target)].set_index(["period", *KEYS_B]).case_count
    result = combinations.copy().reset_index(drop=True)
    for lag in range(1, 6):
        index = pd.MultiIndex.from_arrays([[str(target - lag)] * len(result), result.disease_target, result.age_group],
                                         names=["period", *KEYS_B])
        result[f"lag_{lag}"] = indexed.reindex(index, fill_value=0).to_numpy()
    result["rolling_3"] = result[["lag_1", "lag_2", "lag_3"]].mean(axis=1)
    result["rolling_5"] = result[[f"lag_{lag}" for lag in range(1, 6)]].mean(axis=1)
    result["change_1"] = result.lag_1 - result.lag_2
    result["target_year"], result["target_month_num"] = target.year, target.month
    result["target_month_sin"] = np.sin(2 * np.pi * target.month / 12)
    result["target_month_cos"] = np.cos(2 * np.pi * target.month / 12)
    result["target_season"], result["period"] = season(target.month), str(target)
    return result


def recursive_predictions(model, monthly, combinations, panel, first, last, max_horizon):
    frames, seconds = [], 0.0
    for origin in pd.period_range(pd.Period(first, freq="M") - 1, pd.Period(last, freq="M") - 1, freq="M"):
        working = monthly[monthly.period <= str(origin)].copy()
        for horizon in range(1, max_horizon + 1):
            period = str(origin + horizon)
            if period > last:
                break
            features = next_features(working, combinations, period)
            predicted, elapsed = infer(model, features)
            seconds += elapsed
            # Production rounds each age-cell and feeds those integers back.
            rounded = np.round(predicted).astype(int)
            rows = attach_predictions(panel[panel.period == period], features, rounded)
            frames.append(rows.assign(origin=str(origin), horizon=horizon))
            working = pd.concat([working, features[["period", *KEYS_B]].assign(case_count=rounded)], ignore_index=True)
    return pd.concat(frames, ignore_index=True), seconds


def naive_recursive(panel, first, last, max_horizon):
    frames = []
    for origin in pd.period_range(pd.Period(first, freq="M") - 1, pd.Period(last, freq="M") - 1, freq="M"):
        previous = panel[panel.period == str(origin)][KEYS_B + ["actual"]].rename(columns={"actual": "prediction"})
        for horizon in range(1, max_horizon + 1):
            period = str(origin + horizon)
            if period > last:
                break
            rows = panel[panel.period == period].merge(previous, on=KEYS_B, validate="one_to_one")
            frames.append(rows.assign(origin=str(origin), horizon=horizon, forecast_available=True))
    return pd.concat(frames, ignore_index=True)


def scored_tables(predictions, scale_data, first, last):
    summary, monthly, ages, support, outliers = [], [], [], [], []
    for name, subset in predictions.groupby("model", sort=False):
        panels = {"A": aggregate_a(subset), "B": subset}
        for level, rows in panels.items():
            table, pooled = scale_data[level]
            for window, selected in [("all", rows), ("excluding_2025_04", rows[rows.period < last])]:
                summary.append({"model": name, "level": level, "window": window, **score(selected, table, pooled, level)})
            for period, selected in rows.groupby("period"):
                monthly.append({"model": name, "level": level, "period": period, **score(selected, table, pooled, level)})
            keys = ["disease_target"] if level == "A" else KEYS_B
            joined = rows.merge(table[keys + ["train_count"]], on=keys, validate="many_to_one")
            joined["support"] = pd.cut(joined.train_count, [-1, 0, 10, 50, 200, np.inf], labels=["zero", "1-10", "11-50", "51-200", ">200"])
            for bucket, selected in joined.groupby("support", observed=True):
                local = table.merge(selected[keys].drop_duplicates(), on=keys, validate="one_to_one")
                support.append({"model": name, "level": level, "support": str(bucket),
                                **score(selected, local, float(local.mase_scale.mean()), level)})
            top = rows.assign(abs_error=abs(rows.prediction - rows.actual), signed_error=rows.prediction - rows.actual).nlargest(30, "abs_error")
            outliers.append(top.assign(model=name, level=level))
        for age, selected in subset.groupby("age_group"):
            local = scale_data["B"][0].loc[lambda values: values.age_group == age]
            ages.append({"model": name, "age_group": age,
                         **score(selected, local, float(local.mase_scale.mean()), "B")})
    return {"metrics": pd.DataFrame(summary), "monthly_metrics": pd.DataFrame(monthly),
            "age_metrics": pd.DataFrame(ages), "support_metrics": pd.DataFrame(support),
            "largest_errors": pd.concat(outliers, ignore_index=True)}
