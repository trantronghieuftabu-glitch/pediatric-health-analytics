"""Run an isolated, reproducible Forecast age comparison. No application imports."""
import argparse
from datetime import datetime, timezone
import gc
import hashlib
import json
from pathlib import Path
import platform
import sys
import time

import joblib
import numpy as np
import pandas as pd
import sklearn

from src.data import load_and_audit, monthly_counts
from src.features import make_features
from src.training import train_model
from src.evaluation import baselines, common_target, disease_predictions, metrics, predict, score_windows
from src.reporting import write_report, plot_results

if hasattr(sys.stdout, "reconfigure"):
    sys.stdout.reconfigure(encoding="utf-8")

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[1]


def sha256(path):
    digest = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1024 * 1024), b""):
            digest.update(block)
    return digest.hexdigest()


def write_json(path, value):
    path.write_text(json.dumps(value, ensure_ascii=False, indent=2, allow_nan=False), encoding="utf-8")


def run(run_id):
    started = time.perf_counter()
    config_path = HERE / "configs/experiment.json"
    config = json.loads(config_path.read_text(encoding="utf-8"))
    result_dir, model_dir = HERE / "results" / run_id, HERE / "models" / run_id
    # Never overwrite an earlier experiment, including partial/failed runs.
    result_dir.mkdir(parents=True, exist_ok=False)
    model_dir.mkdir(parents=True, exist_ok=False)
    write_json(result_dir / "config.json", config)
    input_paths = [REPO / config[key] for key in ("patient_workbook", "notebook", "production_model")]
    input_paths += [REPO / "seasonal_disease_backend/app/services" / name
                    for name in ("forecast_service.py", "data_processing_service.py")]
    input_hashes = {str(path.relative_to(REPO)): sha256(path) for path in input_paths}
    manifest = {"run_id": run_id, "input_sha256": input_hashes,
                "versions": {"python": platform.python_version(), "numpy": np.__version__,
                             "pandas": pd.__version__, "scikit_learn": sklearn.__version__,
                             "joblib": joblib.__version__},
                "status": "RUNNING", "production_modified": False, "database_connections": 0}
    write_json(result_dir / "manifest.json", manifest)
    print("Auditing workbook; no raw patient rows are exported", flush=True)
    patients, audit, transitions, differences = load_and_audit(REPO / config["patient_workbook"])
    write_json(result_dir / "data_audit.json", audit)
    transitions.to_csv(result_dir / "age_transitions.csv", encoding="utf-8-sig")
    differences.to_csv(result_dir / "age_month_differences.csv", index=False)
    print("AUDIT", json.dumps(audit, ensure_ascii=True), flush=True)
    monthly = {rule: monthly_counts(patients, rule) for rule in ("old", "new")}
    periods = sorted(patients.period.unique())
    if not (config["train_end"] < config["test_start"] <= config["test_end"]):
        raise ValueError("Invalid chronological split")
    if config["test_end"] != max(periods):
        raise ValueError("Configured holdout end must match the audited source end")
    target = baselines(common_target(patients, periods))
    common = target[(target.period >= config["test_start"]) & (target.period <= config["test_end"])].copy()
    target_index = pd.MultiIndex.from_frame(common[["period", "disease_target"]])
    del patients
    gc.collect()
    pd.DataFrame({"period": periods, "partition": ["train" if p <= config["train_end"] else "test" for p in periods]}).to_csv(result_dir / "period_split.csv", index=False)
    predictions, timings, cohorts = [], {}, {}
    for name in ("naive_last_month", "seasonal_naive_12", "mean_last_3"):
        if common[name].isna().any():
            raise ValueError(f"Baseline {name} has insufficient history")
        predictions.append(common[["period", "disease_target", "actual"]].assign(model=name, prediction=common[name]))
    for rule in ("old", "new"):
        monthly[rule].to_csv(result_dir / f"monthly_{rule}.csv.gz", index=False, compression="gzip")
        features, coverage = make_features(monthly[rule], periods, config["train_end"])
        training = features[features.period <= config["train_end"]]
        testing = features[(features.period >= config["test_start"]) & (features.period <= config["test_end"])]
        name = f"rf_{rule}_rule"
        print(f"Training {name}: {len(training)} rows; holdout {len(testing)} rows", flush=True)
        model, fit_seconds = train_model(training, config["random_forest"], model_dir / f"{name}.joblib")
        values, inference_seconds = predict(model, testing)
        output = disease_predictions(testing, values, target_index)
        predictions.append(common[["period", "disease_target", "actual"]].assign(model=name, prediction=output))
        timings[name] = {"fit_seconds": fit_seconds, "prediction_seconds": inference_seconds,
                         "train_rows": len(training), "prediction_rows": len(testing),
                         "prediction_seconds_per_1000_rows": 1000 * inference_seconds / len(testing)}
        cohorts[name] = coverage
        del model, features, training, testing
        gc.collect()
    # The production artifact learned the full period. These are diagnostic,
    # contaminated scores, intentionally excluded from the fair comparison.
    print("Reading existing production artifact for in-sample diagnostic only", flush=True)
    artifact = joblib.load(REPO / config["production_model"])
    original_params = artifact.named_steps["model"].get_params()
    artifact.named_steps["model"].set_params(n_jobs=config["random_forest"]["n_jobs"])
    reference, _ = make_features(monthly["old"], periods, max(periods))
    reference_target = target[target.period.isin(reference.period.unique())].copy()
    reference_index = pd.MultiIndex.from_frame(reference_target[["period", "disease_target"]])
    reference_rows = []
    for compatible in (False, True):
        values, seconds = predict(artifact, reference, artifact_compatibility=compatible)
        label = "artifact_raw_labels_IN_SAMPLE" if not compatible else "artifact_age_adapter_IN_SAMPLE"
        output = disease_predictions(reference, values, reference_index)
        record = reference_target[["period", "disease_target", "actual"]].assign(model=label, prediction=output)
        reference_rows.append(record)
        selected = record[(record.period >= config["test_start"]) & (record.period <= config["test_end"])]
        reference_rows_metrics = {"model": label, "independent_test": False,
                                 "full_in_sample": metrics(record.actual, record.prediction),
                                 "overlapping_holdout": metrics(selected.actual, selected.prediction),
                                 "prediction_seconds": seconds, "prediction_rows": len(reference)}
        write_json(result_dir / f"{label}.json", reference_rows_metrics)
    encoder = artifact.named_steps["preprocess"].named_transformers_["cat"]
    manifest["production_artifact"] = {"estimator": type(artifact.named_steps["model"]).__name__,
        "parameters": original_params, "fit_row_count_from_bootstrap_tree": float(artifact.named_steps["model"].estimators_[0].tree_.weighted_n_node_samples[0]),
        "reconstructed_full_fit_rows": len(reference),
        "encoder_age_categories": encoder.categories_[list(encoder.feature_names_in_).index("age_group")].tolist(),
        "independent_test": False, "training_time": "Not recorded; cannot recover honestly"}
    pd.concat(reference_rows).to_csv(result_dir / "artifact_diagnostic_predictions.csv.gz", index=False, compression="gzip")
    del artifact, reference, reference_rows, encoder
    gc.collect()
    all_predictions = pd.concat(predictions, ignore_index=True)
    scored = score_windows(all_predictions, config["test_start"], config["test_end"], audit["source_last_month_may_be_partial"])
    scored.to_csv(result_dir / "metrics.csv", index=False)
    all_predictions.to_csv(result_dir / "holdout_predictions.csv.gz", index=False, compression="gzip")
    per_month = [{"model": name, "period": period, **metrics(rows.actual, rows.prediction)}
                 for (name, period), rows in all_predictions.groupby(["model", "period"])]
    pd.DataFrame(per_month).to_csv(result_dir / "monthly_metrics.csv", index=False)
    if config["final_candidate_refit"]:
        print("Refitting experimental new-rule candidate on full history; NOT an independent evaluation", flush=True)
        final_features, final_coverage = make_features(monthly["new"], periods, max(periods))
        candidate, elapsed = train_model(final_features, config["random_forest"], model_dir / "candidate_new_full_history.joblib")
        timings["candidate_new_full_history"] = {"fit_seconds": elapsed, "train_rows": len(final_features),
                                                  "independent_test": False, **final_coverage}
        del candidate, final_features
        gc.collect()
    write_json(result_dir / "timings.json", timings)
    write_json(result_dir / "cohort_coverage.json", cohorts)
    manifest["model_sha256"] = {str(p.relative_to(HERE)): sha256(p) for p in model_dir.glob("*.joblib")}
    manifest["source_sha256"] = {str(p.relative_to(HERE)): sha256(p) for p in [HERE / "run_experiment.py", *sorted((HERE / "src").glob("*.py")), config_path]}
    after = {str(p.relative_to(REPO)): sha256(p) for p in input_paths}
    if after != input_hashes:
        raise RuntimeError("A protected input changed during the experiment; results require review")
    manifest.update(status="COMPLETE", elapsed_seconds=time.perf_counter() - started, input_hashes_unchanged=True)
    write_json(result_dir / "manifest.json", manifest)
    plot_results(result_dir, scored, all_predictions)
    write_report(result_dir, config, audit, scored, timings, cohorts, manifest)
    (HERE / "results/latest_run.txt").write_text(run_id + "\n", encoding="utf-8")
    print("COMPLETE", result_dir, flush=True)
    print(scored.to_string(index=False), flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run-id", default=datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ"))
    args = parser.parse_args()
    if not args.run_id or any(char not in "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-" for char in args.run_id):
        parser.error("run-id must be a plain directory name")
    run(args.run_id)
