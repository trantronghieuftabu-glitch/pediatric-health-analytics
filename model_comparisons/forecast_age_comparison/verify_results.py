"""Independently recompute metrics/conservation/hashes; no training or database IO."""
import argparse
import hashlib
import json
from pathlib import Path

import numpy as np
import pandas as pd

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]


def digest(path):
    result = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            result.update(block)
    return result.hexdigest()


def verify(run_id):
    if not run_id or any(char not in "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-" for char in run_id):
        raise ValueError("Invalid run-id")
    folder = HERE / "results" / run_id
    manifest = json.loads((folder / "manifest.json").read_text(encoding="utf-8"))
    assert manifest["status"] == "COMPLETE"
    for relative, expected in manifest["input_sha256"].items():
        assert digest(REPO / relative) == expected, relative
    for relative, expected in {**manifest["source_sha256"], **manifest["model_sha256"]}.items():
        assert digest(HERE / relative) == expected, relative
    predictions = pd.read_csv(folder / "holdout_predictions.csv.gz")
    scores = pd.read_csv(folder / "metrics.csv")
    assert not predictions.duplicated(["model", "period", "disease_target"]).any()
    assert np.isfinite(predictions[["actual", "prediction"]]).all().all()
    targets = []
    for _, rows in predictions.groupby("model"):
        targets.append(rows.sort_values(["period", "disease_target"])[["period", "disease_target", "actual"]].reset_index(drop=True))
    for target in targets[1:]:
        pd.testing.assert_frame_equal(targets[0], target)
    for _, row in scores.iterrows():
        selected = predictions[(predictions.model == row.model) &
                               (predictions.period >= row["from"]) & (predictions.period <= row["to"])]
        y, p = selected.actual.to_numpy(), selected.prediction.to_numpy()
        error = p - y
        expected = {"n": len(y), "mae": np.mean(abs(error)), "rmse": np.sqrt(np.mean(error ** 2)),
                    "r2": 1 - np.sum(error ** 2) / np.sum((y - y.mean()) ** 2),
                    "wape_pct": 100 * np.sum(abs(error)) / np.sum(y), "bias": error.mean(),
                    "bias_pct": 100 * error.sum() / y.sum(), "actual_total": y.sum(), "predicted_total": p.sum()}
        for key, value in expected.items():
            assert np.isclose(row[key], value, rtol=1e-10, atol=1e-10), (row.model, row.window, key)
    old = pd.read_csv(folder / "monthly_old.csv.gz").groupby(["period", "disease_target"]).case_count.sum().sort_index()
    new = pd.read_csv(folder / "monthly_new.csv.gz").groupby(["period", "disease_target"]).case_count.sum().sort_index()
    pd.testing.assert_series_equal(old, new)
    audit = json.loads((folder / "data_audit.json").read_text(encoding="utf-8"))
    assert int(old.sum()) == audit["raw_rows"]
    split = pd.read_csv(folder / "period_split.csv")
    assert split.loc[split.partition == "train", "period"].max() < split.loc[split.partition == "test", "period"].min()
    expected_truth = old.reindex(pd.MultiIndex.from_frame(targets[0][["period", "disease_target"]]), fill_value=0)
    assert np.array_equal(expected_truth.to_numpy(), targets[0].actual.to_numpy())
    result = {"status": "PASS", "run_id": run_id, "metric_rows_recomputed": len(scores),
              "models_have_identical_actuals": True, "encounters_conserved": int(old.sum()),
              "input_hashes_unchanged": True, "source_and_model_hashes_valid": True,
              "chronological_split_valid": True, "verifier_sha256": digest(Path(__file__))}
    (folder / "verification.json").write_text(json.dumps(result, indent=2), encoding="utf-8")
    print(json.dumps(result, indent=2))


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run-id")
    argument = parser.parse_args()
    verify(argument.run_id or (HERE / "results/latest_run.txt").read_text(encoding="utf-8").strip())
