"""Offline multi-algorithm comparison on the frozen new-age Forecast dataset."""
import os
for variable in ("OMP_NUM_THREADS", "OPENBLAS_NUM_THREADS", "MKL_NUM_THREADS", "NUMEXPR_NUM_THREADS"):
    os.environ[variable] = "2"  # this research process only, no persistent config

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

from src.features import FEATURES, make_features
from src.benchmark_models import availability, fit_model, infer
from src.benchmark_evaluation import (KEYS_B, aggregate_a, attach_predictions, levels,
    naive_one_step, naive_recursive, recursive_predictions, scales, score, scored_tables, target_panel)
from src.benchmark_reporting import make_report

sys.stdout.reconfigure(encoding="utf-8")
HERE, REPO = Path(__file__).resolve().parent, Path(__file__).resolve().parents[2]


def digest(path):
    result = hashlib.sha256()
    with path.open("rb") as stream:
        for block in iter(lambda: stream.read(1048576), b""):
            result.update(block)
    return result.hexdigest()


def json_file(path, value):
    path.write_text(json.dumps(value, indent=2, ensure_ascii=False, allow_nan=False), encoding="utf-8")


def scale_data(panel, end):
    return {level: scales(rows[rows.period <= end], level) for level, rows in levels(panel).items()}


def validation_score(actual, features, values, scale_tables, baseline_metrics):
    predicted = attach_predictions(actual, features, values)
    detail, ratios = {}, []
    for level, rows in {"A": aggregate_a(predicted), "B": predicted}.items():
        measured = score(rows, *scale_tables[level], level)
        detail[level] = measured
        for metric in ("rmse", "wape_pct"):
            denominator = baseline_metrics[level][metric]
            ratios.append(measured[metric] / denominator if denominator else measured[metric])
    return float(np.mean(ratios)), detail


def run(run_id, resume_missing=False):
    started = time.perf_counter()
    config_path = HERE / "configs/algorithms.json"
    config = json.loads(config_path.read_text(encoding="utf-8"))
    prior = HERE / "results" / config["base_run"]
    result, model_dir = HERE / "results" / run_id, HERE / "models" / run_id
    previous = None
    if resume_missing:
        previous = json.loads((result / "manifest.json").read_text(encoding="utf-8"))
        if previous["status"] != "COMPLETE" or previous["config"] != config:
            raise ValueError("Resume requires a completed run with the identical predeclared config")
        for relative, expected in {**previous["protected_sha256"]}.items():
            if digest(REPO / relative) != expected:
                raise ValueError(f"Protected file changed before resume: {relative}")
        for relative, expected in previous["model_sha256"].items():
            if digest(HERE / relative) != expected:
                raise ValueError(f"Completed model changed before resume: {relative}")
    else:
        result.mkdir(parents=True, exist_ok=False)
        model_dir.mkdir(parents=True, exist_ok=False)
    if not (config["validation_train_end"] < config["validation_start"] <= config["validation_end"] == config["train_end"] < config["test_start"] <= config["test_end"]):
        raise ValueError("Invalid chronological validation/test boundaries")
    prior_manifest = json.loads((prior / "manifest.json").read_text(encoding="utf-8"))
    protected = set(prior.rglob("*")) | set((HERE / "models" / config["base_run"]).rglob("*"))
    protected |= {HERE / path for path in prior_manifest["source_sha256"]}
    protected |= {REPO / path for path in prior_manifest["input_sha256"]}
    protected |= {HERE / "README.md", HERE / "tests/test_experiment.py", HERE / "verify_results.py"}
    protected_hashes = {str(p.relative_to(REPO)): digest(p) for p in protected if p.is_file()}
    if previous and protected_hashes != previous["protected_sha256"]:
        raise ValueError("The protected input inventory changed")
    source = [Path(__file__), config_path, *sorted((HERE / "src").glob("benchmark_*.py"))]
    source_hashes = {str(p.relative_to(HERE)): digest(p) for p in source}
    status = availability(config["candidate_parameters"])
    manifest = {"run_id": run_id, "status": "RUNNING", "environment": {"python": sys.version,
        "executable": sys.executable, "platform": platform.platform(), "numpy": np.__version__,
        "pandas": pd.__version__, "sklearn": sklearn.__version__, "joblib": joblib.__version__, "threads": 2},
        "libraries": status, "protected_sha256": protected_hashes, "source_sha256": source_hashes,
        "data_source": str((prior / "monthly_new.csv.gz").relative_to(REPO)),
        "data_sha256": digest(prior / "monthly_new.csv.gz"), "config": config,
        "database_connections": 0, "packages_installed": False}
    if previous:
        for name in ("numpy", "pandas", "sklearn", "joblib", "executable"):
            if manifest["environment"][name] != previous["environment"][name]:
                raise ValueError(f"Core environment changed: {name}")
        config_key = str(config_path.relative_to(HERE))
        if source_hashes[config_key] != previous["source_sha256"][config_key]:
            raise ValueError("Cannot change candidates after seeing test results")
        evaluation_key = str(Path("src") / "benchmark_evaluation.py")
        if source_hashes[evaluation_key] != previous["source_sha256"][evaluation_key]:
            raise ValueError("Cannot change evaluation mathematics during continuation")
        manifest["continuation"] = {"reason": "User approved missing XGBoost/CatBoost installation after the initial run started",
            "source_sha256_before": previous["source_sha256"], "preserved_models": previous["model_sha256"],
            "previous_elapsed_seconds": previous["elapsed_seconds"],
            "note": "Reuse four completed fits and validation selections. Only fit missing algorithms; no parameter grid/data changes."}
    install_evidence = result / "environment_after_install.json"
    if install_evidence.exists():
        manifest["approved_installation"] = json.loads(install_evidence.read_text(encoding="utf-8"))
        manifest["packages_installed"] = True
    json_file(result / "manifest.json", manifest)
    json_file(result / "config.json", config)
    print("ENVIRONMENT", json.dumps(manifest["environment"], ensure_ascii=True), flush=True)
    print("AVAILABILITY", json.dumps(status, ensure_ascii=True), flush=True)
    monthly = pd.read_csv(prior / "monthly_new.csv.gz")
    if int(monthly.case_count.sum()) != 257771:
        raise ValueError("Frozen dataset encounter count changed")
    periods = sorted(monthly.period.unique())
    panel = target_panel(monthly, periods)
    full_features, coverage = make_features(monthly, periods, config["train_end"])
    training = full_features[full_features.period <= config["train_end"]].copy()
    testing = full_features[(full_features.period >= config["test_start"]) & (full_features.period <= config["test_end"])].copy()
    if (len(training), len(testing), coverage["cohort_combinations"]) != (29367, 9036, 753):
        raise ValueError("Feature cohort differs from rf_new_rule")
    # Export aggregate feature evidence; no individual patient information.
    for name, frame in [("training", training), ("test", testing)]:
        path = result / f"{name}_features.csv.gz"
        if previous:
            pd.testing.assert_frame_equal(frame.reset_index(drop=True), pd.read_csv(path), check_dtype=False, rtol=1e-12, atol=1e-12)
        else:
            frame.to_csv(path, index=False, compression="gzip")
    manifest["cohort"] = coverage
    manifest["feature_count"] = len(FEATURES)
    manifest["feature_columns"] = FEATURES
    validation_features, validation_coverage = make_features(monthly, periods, config["validation_train_end"])
    val_train = validation_features[validation_features.period <= config["validation_train_end"]]
    val_test = validation_features[(validation_features.period >= config["validation_start"]) & (validation_features.period <= config["validation_end"])]
    validation_actual = panel[(panel.period >= config["validation_start"]) & (panel.period <= config["validation_end"])]
    test_actual = panel[(panel.period >= config["test_start"]) & (panel.period <= config["test_end"])]
    validation_scales = scale_data(panel, config["validation_train_end"])
    test_scales = scale_data(panel, config["train_end"])
    for level, (table, pooled) in test_scales.items():
        table.assign(pooled_scale=pooled).to_csv(result / f"mase_train_scales_{level}.csv", index=False)
    naive_val = naive_one_step(panel, config["validation_start"], config["validation_end"])
    validation_baseline = {level: score(rows, *validation_scales[level], level)
                           for level, rows in {"A": aggregate_a(naive_val), "B": naive_val}.items()}
    timer = time.perf_counter()
    naive = naive_one_step(panel, config["test_start"], config["test_end"])
    naive_seconds = time.perf_counter() - timer
    predictions = [naive.assign(model="naive_last_month")]
    timer = time.perf_counter()
    recursive = [naive_recursive(panel, config["test_start"], config["test_end"], config["max_horizon"]).assign(model="naive_last_month")]
    timings = [{"model": "naive_last_month", "train_rows": 0, "test_feature_rows": len(naive),
                "validation_fit_seconds": 0.0, "train_seconds": 0.0, "predict_seconds": naive_seconds,
                "predict_ms_per_1000_rows": 1e6 * naive_seconds / len(naive),
                "recursive_predict_seconds": time.perf_counter() - timer, "encoded_columns": 0, "artifact_mb": 0.0}]
    validation_records, selected = [], {}
    if previous:
        predictions = [pd.read_csv(result / "predictions_B.csv.gz")]
        recursive = [pd.read_csv(result / "recursive_predictions_B.csv.gz")]
        timings = pd.read_csv(result / "timings.csv").to_dict("records")
        validation_records = json.loads((result / "validation_results.json").read_text(encoding="utf-8"))
        selected = json.loads((result / "selected_parameters.json").read_text(encoding="utf-8"))
    for name, candidates in config["candidate_parameters"].items():
        if name in selected:
            print("REUSE completed model and locked parameters:", name, flush=True)
            continue
        if status[name]["status"] != "AVAILABLE":
            continue
        print(f"VALIDATION {name} ({len(candidates)} predeclared configurations)", flush=True)
        candidate_records = []
        for index, parameters in enumerate(candidates):
            model, seconds = fit_model(name, parameters, val_train)
            values, inference_time = infer(model, val_test)
            objective, measured = validation_score(validation_actual, val_test, values, validation_scales, validation_baseline)
            record = {"model": name, "candidate": index, "parameters": parameters,
                      "selection_score": objective, "fit_seconds": seconds, "predict_seconds": inference_time,
                      "metrics": measured}
            candidate_records.append(record)
            print(name, index, "validation_score", objective, "fit_seconds", round(seconds, 3), flush=True)
            del model
            gc.collect()
        winner = min(candidate_records, key=lambda row: (row["selection_score"], row["candidate"]))
        selected[name] = winner["parameters"]
        validation_records.extend(candidate_records)
        # Parameters locked using validation only. Test is first accessed here.
        json_file(result / "selected_parameters.json", selected)
        json_file(result / "validation_results.json", validation_records)
        print("FINAL TRAIN", name, "train_end", config["train_end"], flush=True)
        model, train_seconds = fit_model(name, winner["parameters"], training)
        values, predict_seconds = infer(model, testing)
        records = attach_predictions(test_actual, testing, values).assign(model=name)
        predictions.append(records)
        combos = training[KEYS_B].drop_duplicates()
        rec, rec_seconds = recursive_predictions(model, monthly, combos, panel, config["test_start"], config["test_end"], config["max_horizon"])
        recursive.append(rec.assign(model=name))
        destination = model_dir / f"{name}.joblib"
        joblib.dump(model, destination, compress=3)
        encoded_features = len(model.named_steps["preprocess"].get_feature_names_out())
        timings.append({"model": name, "train_rows": len(training), "test_feature_rows": len(testing),
                        "validation_fit_seconds": sum(row["fit_seconds"] for row in candidate_records),
                        "train_seconds": train_seconds, "predict_seconds": predict_seconds,
                        "predict_ms_per_1000_rows": 1e6 * predict_seconds / len(testing),
                        "recursive_predict_seconds": rec_seconds, "encoded_columns": encoded_features,
                        "artifact_mb": destination.stat().st_size / 1048576})
        pd.DataFrame(timings).to_csv(result / "timings.csv", index=False)
        pd.concat(predictions, ignore_index=True).to_csv(result / "predictions_B.csv.gz", index=False, compression="gzip")
        pd.concat(recursive, ignore_index=True).to_csv(result / "recursive_predictions_B.csv.gz", index=False, compression="gzip")
        del model
        gc.collect()
    all_predictions = pd.concat(predictions, ignore_index=True)
    all_recursive = pd.concat(recursive, ignore_index=True)
    tables = scored_tables(all_predictions, test_scales, config["test_start"], config["test_end"])
    for key, table in tables.items():
        table.to_csv(result / f"{key}.csv", index=False)
    stability = []
    for (name, level), measured in tables["monthly_metrics"].groupby(["model", "level"]):
        for window, chosen in [("all", measured), ("excluding_2025_04", measured[measured.period < config["test_end"]])]:
            worst = chosen.loc[chosen.wape_pct.idxmax()]
            stability.append({"model": name, "level": level, "window": window,
                "monthly_WAPE_mean": chosen.wape_pct.mean(), "monthly_WAPE_std": chosen.wape_pct.std(ddof=0),
                "worst_month": worst.period, "worst_WAPE": worst.wape_pct, "worst_RMSE": chosen.rmse.max()})
    pd.DataFrame(stability).to_csv(result / "stability.csv", index=False)
    recursive_metrics = []
    for (name, horizon), cells in all_recursive.groupby(["model", "horizon"]):
        for level, rows in {"A": aggregate_a(cells), "B": cells}.items():
            for window, chosen in [("all", rows), ("excluding_2025_04", rows[rows.period < config["test_end"]])]:
                recursive_metrics.append({"model": name, "horizon": horizon, "level": level,
                    "window": window, "from": chosen.period.min(), "to": chosen.period.max(),
                    **score(chosen, *test_scales[level], level)})
    pd.DataFrame(recursive_metrics).to_csv(result / "recursive_metrics.csv", index=False)
    for relative, expected in protected_hashes.items():
        if digest(REPO / relative) != expected:
            raise RuntimeError(f"Protected previous result/input changed: {relative}")
    for relative, expected in source_hashes.items():
        if digest(HERE / relative) != expected:
            raise RuntimeError(f"Benchmark source changed during execution: {relative}")
    if previous:
        for relative, expected in previous["model_sha256"].items():
            if digest(HERE / relative) != expected:
                raise RuntimeError(f"A completed model was overwritten: {relative}")
    manifest.update(status="COMPLETE", elapsed_seconds=time.perf_counter() - started + (previous["elapsed_seconds"] if previous else 0),
        input_hashes_unchanged=True, model_sha256={str(p.relative_to(HERE)): digest(p) for p in model_dir.glob("*.joblib")},
        validation_cohort=validation_coverage, selected_parameters=selected)
    json_file(result / "manifest.json", manifest)
    make_report(result)
    (HERE / "results/latest_algorithm_run.txt").write_text(run_id + "\n", encoding="utf-8")
    print("COMPLETE", result, flush=True)


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--run-id", default=datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ_algorithms"))
    parser.add_argument("--resume-missing", action="store_true", help="Reuse completed models; fit newly available algorithms only with identical config/core environment")
    args = parser.parse_args()
    if not args.run_id or any(char not in "abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789_-" for char in args.run_id):
        parser.error("Invalid run-id")
    run(args.run_id, args.resume_missing)
