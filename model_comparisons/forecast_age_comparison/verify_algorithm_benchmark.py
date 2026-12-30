"""Independent arithmetic and temporal/cohort checks of saved benchmark results."""
import argparse
import hashlib
import json
import os
from pathlib import Path

for variable in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS"):
    os.environ[variable] = "2"

import joblib
import numpy as np
import pandas as pd

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]


def digest(path):
    result = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1048576), b""):
            result.update(block)
    return result.hexdigest()


def independent_metrics(rows, scale, pooled, keys):
    y, p = rows.actual.to_numpy(float), rows.prediction.to_numpy(float)
    error = p - y
    variation = np.sum((y - np.mean(y)) ** 2)
    answer = {"n": len(y), "actual_total": y.sum(), "predicted_total": p.sum(),
              "mae": abs(error).mean(), "rmse": np.sqrt((error ** 2).mean()),
              "r2": 1 - (error ** 2).sum() / variation if variation else np.nan,
              "wape_pct": 100 * abs(error).sum() / y.sum() if y.sum() else np.nan,
              "bias": error.mean(), "bias_pct": 100 * error.sum() / y.sum() if y.sum() else np.nan,
              "mase_pooled": abs(error).mean() / pooled if pooled else np.nan}
    grouped = rows.assign(ae=abs(rows.prediction - rows.actual)).groupby(keys).ae.mean().reset_index()
    merged = grouped.merge(scale, on=keys, validate="one_to_one")
    positive = merged.mase_scale > 0
    answer["mase_macro"] = (merged.loc[positive, "ae"] / merged.loc[positive, "mase_scale"]).mean() if positive.any() else np.nan
    answer["mase_series_zero"] = int((~positive).sum())
    return answer


def replay_saved_models(manifest, monthly, saved):
    """Rebuild lag inputs independently for three origins, using saved artifacts."""
    cfg = manifest["config"]
    keys = ["disease_target", "age_group"]
    combinations = monthly.loc[monthly.period <= cfg["train_end"], keys].drop_duplicates().reset_index(drop=True)
    origins = [cfg["train_end"], "2024-10", "2025-01"]
    checked = 0
    for relative in manifest["model_sha256"]:
        path = HERE / relative
        model = joblib.load(path)
        name = path.stem
        for origin in origins:
            history = monthly.loc[monthly.period <= origin].set_index(["period", *keys]).case_count.copy()
            for horizon in range(1, 4):
                target = pd.Period(origin, freq="M") + horizon
                feature = combinations.copy()
                for lag in range(1, 6):
                    index = pd.MultiIndex.from_arrays([[str(target - lag)] * len(feature),
                                                       feature.disease_target, feature.age_group], names=["period", *keys])
                    feature[f"lag_{lag}"] = history.reindex(index, fill_value=0).to_numpy()
                feature["rolling_3"] = sum(feature[f"lag_{lag}"] for lag in range(1, 4)) / 3
                feature["rolling_5"] = sum(feature[f"lag_{lag}"] for lag in range(1, 6)) / 5
                feature["change_1"] = feature.lag_1 - feature.lag_2
                feature["target_year"], feature["target_month_num"] = target.year, target.month
                feature["target_season"] = "Mùa khô" if target.month in [12, 1, 2, 3, 4] else "Mùa mưa"
                feature["target_month_sin"] = np.sin(2 * np.pi * target.month / 12)
                feature["target_month_cos"] = np.cos(2 * np.pi * target.month / 12)
                options = {"thread_count": 2} if name == "catboost" else {}
                predicted = np.round(np.clip(model.predict(feature[manifest["feature_columns"]], **options), 0, None))
                expected = feature[keys].assign(replayed=predicted)
                actual = saved[(saved.model == name) & (saved.origin == origin) & (saved.horizon == horizon)]
                joined = actual.merge(expected, on=keys, how="inner", validate="one_to_one")
                assert len(joined) == len(combinations)
                np.testing.assert_array_equal(joined.prediction, joined.replayed, err_msg=f"{name}/{origin}/h{horizon}")
                next_rows = feature[keys].assign(period=str(target), case_count=predicted).set_index(["period", *keys]).case_count
                history = pd.concat([history, next_rows])
                checked += 1
        del model
    return checked


def verify(run_id):
    if not run_id or any(c not in "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-" for c in run_id):
        raise ValueError("Invalid run-id")
    folder = HERE / "results" / run_id
    manifest = json.loads((folder / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["status"] == "COMPLETE"
    for path, expected in manifest["protected_sha256"].items():
        assert digest(REPO / path) == expected, path
    for path, expected in {**manifest["source_sha256"], **manifest["model_sha256"]}.items():
        assert digest(HERE / path) == expected, path
    base = pd.read_csv(REPO / manifest["data_source"])
    periods = sorted(base.period.unique())
    groups = sorted(base.disease_target.unique())
    # Age vocabulary is a declared static domain, not inferred from future counts.
    age_labels = ["Dưới 1 tuổi", "1-5 tuổi", "6-10 tuổi", "11-15 tuổi", "Trên 15 tuổi", "Không rõ"]
    keys_b = ["disease_target", "age_group"]
    index = pd.MultiIndex.from_product([periods, groups, age_labels], names=["period", *keys_b])
    panel = base.set_index(["period", *keys_b]).case_count.reindex(index, fill_value=0).rename("actual").reset_index()
    cfg = manifest["config"]
    test = panel[(panel.period >= cfg["test_start"]) & (panel.period <= cfg["test_end"])]
    predictions = pd.read_csv(folder / "predictions_B.csv.gz")
    assert not predictions.duplicated(["model", "period", *keys_b]).any()
    assert np.isfinite(predictions[["actual", "prediction"]]).all().all()
    assert (predictions.prediction >= 0).all()
    source_truth = test.sort_values(["period", *keys_b]).reset_index(drop=True)
    for model, rows in predictions.groupby("model"):
        actual = rows[["period", *keys_b, "actual"]].sort_values(["period", *keys_b]).reset_index(drop=True)
        pd.testing.assert_frame_equal(actual, source_truth, check_dtype=False)
    scale_data = {}
    for level in ("A", "B"):
        keys = ["disease_target"] if level == "A" else keys_b
        counts = panel.groupby(["period", *keys], as_index=False).actual.sum()
        training = counts[counts.period <= cfg["train_end"]].sort_values([*keys, "period"])
        diffs = training.groupby(keys).actual.diff().abs()
        scale = training.assign(change=diffs).groupby(keys).agg(mase_scale=("change", "mean")).reset_index()
        stored = pd.read_csv(folder / f"mase_train_scales_{level}.csv")
        compared = stored.merge(scale, on=keys, suffixes=("_stored", "_expected"), validate="one_to_one")
        np.testing.assert_allclose(compared.mase_scale_stored, compared.mase_scale_expected, rtol=1e-12, atol=1e-12)
        np.testing.assert_allclose(stored.pooled_scale, float(diffs.mean()), rtol=1e-12)
        scale_data[level] = (keys, scale, float(diffs.mean()))
    checked = 0
    for table_name, input_file, recursive in [("metrics.csv", "predictions_B.csv.gz", False),
                                             ("recursive_metrics.csv", "recursive_predictions_B.csv.gz", True)]:
        saved = pd.read_csv(folder / table_name)
        raw = pd.read_csv(folder / input_file)
        for _, row in saved.iterrows():
            selected = raw[raw.model == row.model]
            if recursive:
                selected = selected[selected.horizon == row.horizon]
            if row.window != "all":
                selected = selected[selected.period < cfg["test_end"]]
            keys, scale, pooled = scale_data[row.level]
            selected = selected.groupby(["period", *keys], as_index=False)[["actual", "prediction"]].sum()
            actual = independent_metrics(selected, scale, pooled, keys)
            for key, value in actual.items():
                assert np.isclose(row[key], value, rtol=1e-10, atol=1e-10, equal_nan=True), (table_name, row.model, row.level, key)
            checked += 1
    recursive = pd.read_csv(folder / "recursive_predictions_B.csv.gz")
    assert not recursive.duplicated(["model", "origin", "horizon", *keys_b]).any()
    assert (recursive.prediction == np.round(recursive.prediction)).all()
    for horizon, rows in recursive.groupby("horizon"):
        expected_period = pd.PeriodIndex(rows.origin, freq="M") + int(horizon)
        assert (expected_period.astype(str) == rows.period).all()
    validation = json.loads((folder / "validation_results.json").read_text(encoding="utf-8"))
    for model, parameters in manifest["selected_parameters"].items():
        candidates = [entry for entry in validation if entry["model"] == model]
        winner = min(candidates, key=lambda entry: (entry["selection_score"], entry["candidate"]))
        assert winner["parameters"] == parameters
    training = pd.read_csv(folder / "training_features.csv.gz")
    testing = pd.read_csv(folder / "test_features.csv.gz")
    assert len(training) == 29367 and training.period.max() <= cfg["train_end"]
    assert len(testing) == 9036 and testing.period.min() >= cfg["test_start"]
    replays = replay_saved_models(manifest, base, recursive)
    result = {"status": "PASS", "metric_rows_independently_recomputed": checked,
              "actuals_identical_across_algorithms_and_levels": True,
              "train_only_MASE_scales_verified": True, "validation_selection_verified": True,
              "old_experiment_and_production_hashes_unchanged": True,
              "recursive_integer_feedback_and_horizons_verified": True,
              "saved_model_recursive_batches_replayed": replays,
              "source_encounters": int(base.case_count.sum()), "test_encounters": int(test.actual.sum()),
              "verifier_sha256": digest(Path(__file__))}
    (folder / "verification.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run-id", required=True)
    verify(parser.parse_args().run_id)
