"""Score the common disease-by-month target, not incompatible age strata."""
import time
import numpy as np
import pandas as pd
from sklearn.metrics import mean_absolute_error, mean_squared_error, r2_score

from .data import LEGACY_LABELS
from .features import FEATURES


def metrics(actual, predicted):
    y, p = np.asarray(actual, dtype=float), np.asarray(predicted, dtype=float)
    if not len(y) or not np.isfinite(y).all() or not np.isfinite(p).all():
        raise ValueError("Empty/nonfinite scoring data")
    denominator = y.sum()
    return {"n": len(y), "actual_total": float(denominator), "predicted_total": float(p.sum()),
            "mae": float(mean_absolute_error(y, p)), "rmse": float(mean_squared_error(y, p) ** .5),
            "r2": float(r2_score(y, p)) if len(y) > 1 and np.ptp(y) else None,
            "wape_pct": float(100 * abs(y - p).sum() / denominator) if denominator else None,
            "bias": float((p - y).mean()),
            "bias_pct": float(100 * (p - y).sum() / denominator) if denominator else None}


def predict(model, frame, artifact_compatibility=False):
    features = frame[FEATURES].copy()
    if artifact_compatibility:
        encoder = model.named_steps["preprocess"].named_transformers_["cat"]
        age_categories = set(encoder.categories_[list(encoder.feature_names_in_).index("age_group")])
        mapping = {label: label if label in age_categories else legacy for label, legacy in LEGACY_LABELS.items()}
        if not set(mapping.values()).issubset(age_categories):
            raise ValueError("Production artifact has unsupported age categories")
        features.age_group = features.age_group.map(mapping)
    started = time.perf_counter()
    values = np.clip(model.predict(features), 0, None)
    elapsed = time.perf_counter() - started
    if not np.isfinite(values).all():
        raise ValueError("Model returned nonfinite predictions")
    return values, elapsed


def disease_predictions(frame, values, target_index):
    predictions = frame[["period", "disease_target"]].assign(prediction=values)
    grouped = predictions.groupby(["period", "disease_target"]).prediction.sum()
    # Missing model cohorts mean no forecast was issued, not missing actual data.
    # Their actual counts stay in the scoring target and coverage is reported.
    return grouped.reindex(target_index, fill_value=0).to_numpy()


def common_target(frame, periods):
    counts = frame.groupby(["period", "disease_target"]).size()
    index = pd.MultiIndex.from_product([sorted(periods), sorted(frame.disease_target.unique())],
                                     names=["period", "disease_target"])
    return counts.reindex(index, fill_value=0).rename("actual").reset_index()


def baselines(target):
    ordered = target.sort_values(["disease_target", "period"]).copy()
    grouped = ordered.groupby("disease_target", sort=False).actual
    ordered["naive_last_month"] = grouped.shift(1)
    ordered["seasonal_naive_12"] = grouped.shift(12)
    ordered["mean_last_3"] = grouped.transform(lambda values: values.shift(1).rolling(3, min_periods=3).mean())
    return ordered.sort_values(["period", "disease_target"]).reset_index(drop=True)


def score_windows(predictions, first, last, last_may_be_partial):
    rows = []
    for name, end in [("holdout_all", last), ("holdout_excluding_last_month", str(pd.Period(last, freq="M") - 1))]:
        if name.endswith("last_month") and not last_may_be_partial:
            continue
        selected = predictions[(predictions.period >= first) & (predictions.period <= end)]
        for model, group in selected.groupby("model", sort=False):
            rows.append({"model": model, "window": name, "from": first, "to": end,
                         **metrics(group.actual, group.prediction)})
    return pd.DataFrame(rows)
