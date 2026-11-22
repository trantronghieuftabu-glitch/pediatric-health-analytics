"""Count ranking + native Poisson TreeSHAP research, with no training path."""
from __future__ import annotations
import os
os.environ.setdefault("OMP_NUM_THREADS", "4")
import csv
import gzip
import json
from pathlib import Path
import socket
import time

import lightgbm as lgb
import numpy as np
import pandas as pd

from evaluate_count_models import digest, timestamp, write_json, selected_gzip_csv

W = Path(__file__).resolve().parents[1]
E = W / "evaluation/phase3"
P2 = W / "evaluation/phase2"
FINAL = W / "models/final_221"
GROUPS = ("demographic", "calendar", "weather_current", "weather_3d", "weather_7d")
META = ("disease_group_id", "disease_group_name", "support_group", "train_nonzero_windows", "train_encounter_count", "train_active_encounter_days", "low_support_warning")


def read(path):
    return json.loads(Path(path).read_text(encoding="utf-8"))


def frame(path, rows):
    pd.DataFrame(rows).to_csv(path, index=False, encoding="utf-8-sig", lineterminator="\n")


def event(name, **details):
    with (E / "validation/protocol_events.jsonl").open("a", encoding="utf-8") as file:
        file.write(json.dumps({"event": name, "timestamp_utc": timestamp(), **details}, ensure_ascii=False) + "\n")


def verify_phase2():
    lock = read(P2 / "selection_lock.json")
    manifest = read(FINAL / "manifest.json")
    assert digest(P2 / "selection_lock.json") == manifest["selection_lock_sha256"]
    for path, expected in lock["locked_file_hashes"].items():
        assert digest(path) == expected, path
    assert manifest["model_count"] == len(manifest["models"]) == len(list(FINAL.glob("*.txt"))) == 221
    assert manifest["objective"] == lock["chosen_objective"] == "poisson"
    assert manifest["disease_ids"] == lock["disease_ids"] == [r["disease_group_id"] for r in manifest["models"]]
    assert len(set(manifest["disease_ids"])) == 221
    assert len(manifest["feature_order"]) == 45 and manifest["feature_order"] == lock["feature_order"]
    for name in ("feature", "target"):
        assert digest(W / f"schemas/{name}_schema.json") == lock[f"{name}_schema_hash"]
    for row in manifest["models"]:
        assert row["best_iteration"] == lock["best_iteration"][row["disease_group_id"]]
        assert digest(FINAL / row["model_path"]) == row["model_sha256"]
        model = lgb.Booster(model_str=(FINAL / row["model_path"]).read_text(encoding="utf-8"))
        assert model.feature_name() == manifest["feature_order"]
        assert model.dump_model()["objective"].split()[0] == "poisson"
    return lock, manifest


class RankingBoundary:
    def __init__(self):
        self.lock_hash = None
        self.test_opens = 0

    def locked(self):
        assert self.test_opens == 0
        self.lock_hash = digest(E / "ranking_rule_lock.json")
        event("ranking_rule_locked", sha256=self.lock_hash)

    def authorize_test(self):
        if self.lock_hash is None or digest(E / "ranking_rule_lock.json") != self.lock_hash or self.test_opens:
            raise RuntimeError("Fixed ranking lock required before one TEST benchmark read")
        lock = read(E / "ranking_rule_lock.json")
        assert lock["NO_TEST_BASED_SELECTION"] is True
        for path, expected in lock["locked_hashes"].items():
            assert digest(path) == expected, path
        self.test_opens += 1
        event("test_benchmark_opened", test_open_number=self.test_opens, ranking_rule_lock_sha256=self.lock_hash)


def saved_predictions(partition, manifest, boundary=None):
    if partition == "test":
        if boundary is None:
            raise RuntimeError("TEST boundary missing")
        boundary.authorize_test()
        path = P2 / "predictions/test_final_predictions.npz"
    elif partition == "validation":
        path = P2 / "predictions/validation_poisson.npz"
    else:
        raise ValueError(partition)
    with np.load(path, allow_pickle=False) as data:
        prediction, actual = data["prediction"].copy(), data["actual"].copy()
        ids, diseases = data["query_ids"].tolist(), data["disease_ids"].tolist()
    expected_ids = pd.read_csv(W / f"data/splits/{partition}_query_ids.csv", dtype=str).query_id.tolist()
    assert ids == expected_ids and diseases == manifest["disease_ids"]
    assert prediction.shape == actual.shape == (len(ids), 221)
    assert np.isfinite(prediction).all() and (prediction >= 0).all()
    assert np.issubdtype(actual.dtype, np.integer) and (actual >= 0).all()
    contexts = selected_gzip_csv(W / "data/processed/contexts.csv.gz", ids, {"query_id": str})
    contexts = contexts.set_index("query_id", drop=False).loc[ids].reset_index(drop=True)
    event("saved_predictions_loaded", partition=partition, queries=len(ids), source_sha256=digest(path))
    return prediction, actual, contexts


def ranking_metrics(actual, prediction):
    actual, prediction = np.asarray(actual), np.asarray(prediction)
    if actual.shape != prediction.shape or actual.ndim != 2 or actual.shape[1] < 10:
        raise ValueError("Expected query x disease arrays with at least 10 diseases")
    if not np.isfinite(prediction).all() or not np.isfinite(actual).all() or (prediction < 0).any() or (actual < 0).any():
        raise ValueError("Expected finite nonnegative counts")
    order = np.argsort(-prediction, axis=1, kind="stable")
    ideal = np.argsort(-actual, axis=1, kind="stable")
    totals = actual.sum(axis=1)
    valid = totals > 0
    n = len(actual)
    rows = pd.DataFrame({"actual_total": totals, "valid_ranking": valid, "actual_positive_diseases": (actual > 0).sum(axis=1)})
    for k in (3, 5, 10):
        captured = np.take_along_axis(actual, order[:, :k], axis=1).sum(axis=1)
        rows[f"CountCapture_at_{k}"] = np.divide(captured, totals, out=np.full(n, np.nan), where=valid)
        if k in (5, 10):
            discount = 1 / np.log2(np.arange(2, k + 2))
            dcg = (np.take_along_axis(actual, order[:, :k], axis=1) * discount).sum(axis=1)
            idcg = (np.take_along_axis(actual, ideal[:, :k], axis=1) * discount).sum(axis=1)
            rows[f"NDCG_at_{k}"] = np.divide(dcg, idcg, out=np.full(n, np.nan), where=valid)
            overlap = (order[:, :k, None] == ideal[:, None, :k]).any(axis=2).sum(axis=1) / k
            rows[f"overlap_at_{k}"] = np.where(valid, overlap, np.nan)
    first_actual = np.take_along_axis(actual, order[:, :1], axis=1)[:, 0]
    competition = 1 + (actual > first_actual[:, None]).sum(axis=1)
    ordinal = np.argmax(ideal == order[:, :1], axis=1) + 1
    rows["top1_actual_competition_rank"] = np.where(valid, competition, np.nan)
    rows["top1_actual_stable_ordinal_rank"] = np.where(valid, ordinal, np.nan)
    rows["predicted_top1_actual_count"] = first_actual
    rows["predicted_top1_count"] = np.take_along_axis(prediction, order[:, :1], axis=1)[:, 0]
    a = pd.DataFrame(actual).rank(axis=1, method="average").to_numpy()
    p = pd.DataFrame(prediction).rank(axis=1, method="average").to_numpy()
    a -= a.mean(axis=1, keepdims=True); p -= p.mean(axis=1, keepdims=True)
    denom = np.sqrt((a * a).sum(axis=1) * (p * p).sum(axis=1))
    rows["spearman_average_ties"] = np.divide((a * p).sum(axis=1), denom, out=np.full(n, np.nan), where=(denom > 0) & valid)
    summary = {"queries": n, "valid_queries": int(valid.sum()), "excluded_all_zero_actual_queries": int((~valid).sum()), "diseases": actual.shape[1], "gain": "linear count", "tie_break": "stable manifest order", "metrics_exclude_all_zero_actual_queries": True}
    for name in [c for c in rows if c.startswith(("NDCG_", "overlap_", "CountCapture_"))]:
        summary[name] = float(rows[name].mean()) if valid.any() else None
    for k in (3, 5, 10):
        captured = np.take_along_axis(actual, order[:, :k], axis=1).sum(axis=1)
        summary[f"pooled_CountCapture_at_{k}"] = float(captured.sum() / totals.sum()) if valid.any() else None
    for name in ("top1_actual_competition_rank", "top1_actual_stable_ordinal_rank"):
        summary[name] = {"median": float(rows[name].median()), "p90": float(rows[name].quantile(.9)), "p99": float(rows[name].quantile(.99)), "max": float(rows[name].max())} if valid.any() else None
    rho = rows.spearman_average_ties.dropna()
    summary["spearman_mean_average_ties"] = float(rho.mean()) if len(rho) else None
    summary["spearman_defined_queries"] = len(rho)
    summary["predicted_top1_actual_zero_valid_queries"] = int(((first_actual == 0) & valid).sum())
    summary["all_zero_actual_query_predicted_total_mean"] = float(prediction[~valid].sum(axis=1).mean()) if (~valid).any() else None
    return summary, rows, order, ideal


def support_analysis(actual, prediction, query_metrics, order, models):
    strata = np.array([m["support_group"] for m in models])
    groups = strata[order[:, :5]]
    broad_low = np.isin(groups, ["medium_support", "low_support", "very_low_support"]).any(axis=1)
    cases = []
    for name, mask in (("top5_all_very_high_or_high", ~broad_low), ("top5_has_medium_low_or_very_low", broad_low)):
        selected = query_metrics.loc[mask]
        valid = selected.loc[selected.valid_ranking]
        cases.append({"stratum": name, "queries": int(mask.sum()), "valid_queries": len(valid), **{c: float(valid[c].mean()) if len(valid) else None for c in ["NDCG_at_5", "NDCG_at_10", "CountCapture_at_5", "CountCapture_at_10", "overlap_at_5"]}})
    rare_events = []
    for q, ranked in enumerate(order[:, :5]):
        for rank, d in enumerate(ranked, 1):
            if strata[d] in {"low_support", "very_low_support"}:
                rare_events.append({"query_index": q, "rank": rank, **{k: models[d][k] for k in META}, "predicted_count": float(prediction[q, d]), "actual_count": int(actual[q, d]), "query_all_zero_actual": bool(not query_metrics.valid_ranking.iloc[q])})
    rare = [r for r in rare_events if r["support_group"] == "very_low_support"]
    summary = {"top5_query_strata": cases, "very_low_top5_events": len(rare), "very_low_top5_distinct_queries": len({r["query_index"] for r in rare}), "very_low_top5_actual_count_sum": sum(r["actual_count"] for r in rare), "very_low_top5_actual_zero_events": sum(r["actual_count"] == 0 for r in rare), "very_low_top5_events_in_all_zero_queries": sum(r["query_all_zero_actual"] for r in rare), "rare_diseases_removed": 0, "false_high_definition": "predicted Top5 with actual=0; descriptive, not clinical false-positive diagnosis"}
    return summary, rare_events


def disease_audit(partition, actual, prediction, order, ideal, models):
    rows = []
    for i, model in enumerate(models):
        top5 = (order[:, :5] == i).any(axis=1)
        n_top5 = int(top5.sum())
        zero_events = int(((actual[:, i] == 0) & top5).sum())
        actual_top5 = (ideal[:, :5] == i).any(axis=1)
        row = {"partition": partition, **{k: model[k] for k in META}, "mean_predicted_count": float(prediction[:, i].mean()), "mean_actual_count": float(actual[:, i].mean()), "prediction_bias": float((prediction[:, i] - actual[:, i]).mean()), "MAE": float(np.abs(prediction[:, i] - actual[:, i]).mean()), "actual_count_sum": int(actual[:, i].sum()), "predicted_count_sum": float(prediction[:, i].sum()), "peak_predicted_count": float(prediction[:, i].max()), "predicted_top5_actual_zero_events": zero_events, "actual_top5_events": int(actual_top5.sum()), "missed_actual_top5_events": int((actual_top5 & ~top5).sum()), "predicted_top5_mean_actual_count": float(actual[top5, i].mean()) if n_top5 else None, "frequent_top5_zero_actual_flag": n_top5 >= 10 and zero_events / n_top5 >= .5, "actual_top5_more_frequent_than_predicted": int(actual_top5.sum()) > n_top5}
        row.update({f"predicted_top{k}_events": int((order[:, :k] == i).any(axis=1).sum()) for k in (1, 3, 5, 10)})
        rows.append(row)
    return rows


def ranked_csv(partition, actual, prediction, contexts, order, models):
    with gzip.open(E / f"ranked_results_{partition}.csv.gz", "wt", encoding="utf-8", newline="") as file:
        writer = csv.writer(file)
        writer.writerow(["partition", "query_id", "anchor_date", "age_group", "gender", "rank", *META, "predicted_case_count_h14", "actual_case_count_h14"])
        metadata = [[m[k] for k in META] for m in models]
        for q, context in enumerate(contexts.itertuples(index=False)):
            for rank, d in enumerate(order[q], 1):
                writer.writerow([partition, context.query_id, context.anchor_date, context.age_group, context.gender, rank, *metadata[d], float(prediction[q, d]), int(actual[q, d])])


def ranking_examples(actual, prediction, contexts, rows, order, ideal, models):
    available = list(np.flatnonzero(rows.valid_ranking.to_numpy()))
    scores = rows.NDCG_at_5.to_numpy()
    rare = np.array([m["support_group"] == "very_low_support" for m in models])
    chosen = []
    criteria = [
        ("ranking_rất_tốt", lambda q: (-scores[q], q)),
        ("ranking_trung_bình", lambda q: (abs(scores[q] - np.nanmedian(scores)), q)),
        ("ranking_xấu", lambda q: (scores[q], q)),
        ("nhiều_actual_diseases", lambda q: (-int((actual[q] > 0).sum()), q)),
        ("rare_disease_đáng_chú_ý", lambda q: (-int((rare[order[q, :5]]).any()), -int(actual[q, rare].sum()), q)),
    ]
    for name, key in criteria:
        q = min(available, key=key); available.remove(q); chosen.append((name, q))
    examples = []
    for name, q in chosen:
        context = contexts.iloc[q]
        for listing, indices in (("predicted", order[q, :10]), ("actual", ideal[q, :10])):
            for rank, d in enumerate(indices, 1):
                examples.append({"example": name, "query_index": q, "query_id": context.query_id, "anchor_date": context.anchor_date, "age_group": context.age_group, "gender": context.gender, "listing": listing, "list_rank": rank, **{k: models[d][k] for k in META}, "predicted_count": float(prediction[q, d]), "actual_count": int(actual[q, d]), "NDCG_at_5": float(scores[q]), "CountCapture_at_5": float(rows.CountCapture_at_5.iloc[q])})
    return examples


def feature_groups(features):
    indices = {g: [] for g in GROUPS}
    for i, f in enumerate(features):
        if f in {"age_group", "gender"}: g = "demographic"
        elif f in {"month", "season", "day_of_year_sin", "day_of_year_cos"}: g = "calendar"
        elif f.endswith("_current"): g = "weather_current"
        elif f.endswith("_3d"): g = "weather_3d"
        elif f.endswith("_7d"): g = "weather_7d"
        else: raise ValueError("Ungrouped feature: " + f)
        indices[g].append(i)
    assert sorted(i for v in indices.values() for i in v) == list(range(45))
    assert [len(indices[g]) for g in GROUPS] == [2, 4, 13, 13, 13]
    indices["weather_all"] = indices["weather_current"] + indices["weather_3d"] + indices["weather_7d"]
    return indices


def shap_checks(contributions, raw, count, protocol):
    if not np.isfinite(raw).all() or not np.isfinite(count).all():
        raise ValueError("Nonfinite raw/count model output")
    if contributions.shape != (len(raw), 46) or not np.isfinite(contributions).all():
        raise ValueError("Expected exactly45 finite contributions and one base")
    error = np.abs(contributions[:, :45].sum(axis=1) + contributions[:, 45] - raw)
    transformed = np.exp(raw)
    link_error = np.abs(transformed - count)
    relative = link_error / np.maximum(1., np.abs(count))
    if not np.isfinite(transformed).all() or (count < 0).any():
        raise AssertionError("Poisson prediction invalid")
    if error.max() > protocol["raw_additivity_absolute_tolerance"]:
        raise AssertionError("Raw TreeSHAP additivity failed")
    if relative.max() > protocol["count_link_relative_tolerance"]:
        raise AssertionError("Empirical exp(raw_score) != normal Poisson prediction")
    return {"max_raw_additivity_error": float(error.max()), "max_count_link_absolute_error": float(link_error.max()), "max_count_link_scaled_error": float(relative.max())}


def shap_study(contexts, actual, manifest, protocol):
    config = read(W / "configs/dataset_config.json")
    features = manifest["feature_order"]
    X = contexts[features].copy()
    for name, mapping in config["category_mappings"].items():
        X[name] = X[name].map(mapping)
    assert list(X.columns) == features and np.isfinite(X.to_numpy(dtype=float)).all()
    groups = feature_groups(features)
    models = manifest["models"]
    tensor_path = E / "validation/shap_contributions.npy"
    tensor = np.lib.format.open_memmap(tensor_path, mode="w+", dtype=np.float64, shape=(221, len(X), 46))
    normal = np.empty(actual.shape); raw = np.empty(actual.shape)
    records = []; started = time.perf_counter()
    event("shap_validation_started", queries=len(X), models=221, in_final_fit=True)
    for d, info in enumerate(models):
        model = lgb.Booster(model_str=(FINAL / info["model_path"]).read_text(encoding="utf-8"))
        assert model.feature_name() == features
        normal[:, d] = model.predict(X, num_threads=4, validate_features=True)
        raw[:, d] = model.predict(X, raw_score=True, num_threads=4, validate_features=True)
        contrib = np.asarray(model.predict(X, pred_contrib=True, num_threads=4, validate_features=True))
        diagnostics = shap_checks(contrib, raw[:, d], normal[:, d], protocol)
        tensor[d] = contrib
        row = {**{k: info[k] for k in META}, **diagnostics, "queries": len(X), "base_min": float(contrib[:, 45].min()), "base_max": float(contrib[:, 45].max())}
        total_mass = np.abs(contrib[:, :45]).sum(axis=1).mean()
        for name, ix in groups.items():
            mass = float(np.abs(contrib[:, ix]).sum(axis=1).mean())
            row[f"{name}_mean_sum_abs_shap"] = mass
            row[f"{name}_mean_abs_net_shap"] = float(np.abs(contrib[:, ix].sum(axis=1)).mean())
            row[f"{name}_absolute_mass_share"] = mass / total_mass if total_mass else 0.
        row["reliability_warning"] = "RELIABILITY NOT ESTABLISHED" if info["low_support_warning"] else "not a clinical validation"
        records.append(row)
        if (d + 1) % 10 == 0 or d == 220:
            tensor.flush()
            print(f"SHAP full VALIDATION: {d+1}/221; {time.perf_counter()-started:.1f}s", flush=True)
    tensor.flush()
    np.savez_compressed(E / "validation/shap_model_outputs.npz", normal_prediction=normal, raw_score=raw, actual=actual, disease_ids=np.asarray(manifest["disease_ids"]), query_ids=contexts.query_id.to_numpy(dtype=str))
    frame(E / "shap_per_disease.csv", records)
    write_json(E / "validation/shap_tensor_schema.json", {"shape": list(tensor.shape), "axis0_disease_ids": manifest["disease_ids"], "axis1_query_ids": contexts.query_id.tolist(), "axis2": features + ["SHAP_BASE"], "units": "raw log expected count; not additive encounters", "dtype": "float64", "sha256": digest(tensor_path), "final_models_validation_in_fit": True})
    group_rows = []
    for name in groups:
        mass = float(np.mean([r[f"{name}_mean_sum_abs_shap"] for r in records]))
        denom = sum(np.mean([r[f"{g}_mean_sum_abs_shap"] for r in records]) for g in GROUPS)
        group_rows.append({"group": name, "mean_sum_abs_shap": mass, "absolute_mass_share": mass / denom if denom else 0., "mean_abs_net_shap": float(np.mean([r[f"{name}_mean_abs_net_shap"] for r in records])), "overlaps_other_groups": name == "weather_all"})
    summary = {"status": "PASS", "lightgbm_version": lgb.__version__, "models": 221, "queries": len(X), "model_query_pairs": int(actual.size), "feature_contributions": 45, "algorithm": "native LightGBM exact TreeSHAP (tree-path-dependent)", "SHAP_output_space": "raw log expected encounter count", "empirical_inverse_link": "normal_prediction = exp(raw_score)", "final_models_validation_in_fit": True, "holdout_performance_claim": False, "groups": group_rows, "max_raw_additivity_error": max(r["max_raw_additivity_error"] for r in records), "max_count_link_absolute_error": max(r["max_count_link_absolute_error"] for r in records), "max_count_link_scaled_error": max(r["max_count_link_scaled_error"] for r in records), "weather_causal_or_ablation_claim": False}
    # Select diseases only by TRAIN support, not TEST or medical eligibility.
    by_support = lambda indices: sorted(indices, key=lambda d: (-models[d]["train_nonzero_windows"], d))
    high = by_support([d for d, m in enumerate(models) if m["support_group"] in {"very_high_support", "high_support"}])
    medium = by_support([d for d, m in enumerate(models) if m["support_group"] == "medium_support"])
    low = by_support([d for d, m in enumerate(models) if m["support_group"] == "low_support"])
    rare = by_support([d for d, m in enumerate(models) if m["support_group"] == "very_low_support"])
    representatives = high[:3] + [medium[0], medium[len(medium)//2], medium[-1]] + [low[0], rare[0], rare[-1]]
    rank_order = np.argsort(-normal, axis=1, kind="stable")
    final_ranks = np.argsort(rank_order, axis=1, kind="stable") + 1
    examples = []; repeat_errors = []
    for d in representatives:
        ordered = np.argsort(normal[:, d], kind="stable")
        positive = ordered[actual[ordered, d] > 0]
        qlist = [int(ordered[-1])]
        pool = [int(q) for q in (positive if len(positive) else ordered) if q not in qlist]
        qlist.append(pool[len(pool)//2])
        qlist.append(next(int(q) for q in ordered if q not in qlist))
        model = lgb.Booster(model_str=(FINAL / models[d]["model_path"]).read_text(encoding="utf-8"))
        repeat = np.asarray(model.predict(X.iloc[qlist], pred_contrib=True, num_threads=4, validate_features=True))
        error = float(np.abs(repeat - tensor[d, qlist, :]).max())
        assert error <= protocol["determinism_absolute_tolerance"]
        repeat_errors.append({"disease_group_id": models[d]["disease_group_id"], "max_absolute_repeat_error": error, "query_ids": contexts.iloc[qlist].query_id.tolist()})
        for q in qlist:
            values = tensor[d, q]
            factors = [{"feature_index": j, "feature": f, "actual_input_value": contexts.iloc[q][f].item() if isinstance(contexts.iloc[q][f], np.generic) else contexts.iloc[q][f], "encoded_input_value": float(X.iloc[q, j]), "raw_log_count_contribution": float(values[j])} for j, f in enumerate(features)]
            positive_factors = sorted([f for f in factors if f["raw_log_count_contribution"] > 0], key=lambda f: -f["raw_log_count_contribution"])[:3]
            negative_factors = sorted([f for f in factors if f["raw_log_count_contribution"] < 0], key=lambda f: f["raw_log_count_contribution"])[:3]
            examples.append({**{k: models[d][k] for k in META}, "query_id": str(contexts.iloc[q].query_id), "anchor_date": str(contexts.iloc[q].anchor_date), "age_group": str(contexts.iloc[q].age_group), "gender": str(contexts.iloc[q].gender), "predicted_count": float(normal[q, d]), "actual_h14_count": int(actual[q, d]), "rank_out_of_221": int(final_ranks[q, d]), "ranking_context": "final-model predictions on VALIDATION rows included in fit; explanatory example, not heldout ranking metric", "base_value": float(values[45]), "sum_shap": float(values[:45].sum()), "raw_output": float(raw[q, d]), "transformed_predicted_count": float(np.exp(raw[q, d])), "additivity_error": float(abs(values.sum() - raw[q, d])), "group_signed_raw_contributions": {g: float(values[ix].sum()) for g, ix in groups.items()}, "top_positive": positive_factors, "top_negative": negative_factors, "all_45_features": factors, "reliability_warning": "RELIABILITY NOT ESTABLISHED" if models[d]["low_support_warning"] else "not a clinical validation"})
    summary["deterministic_repeat_max_error"] = max(r["max_absolute_repeat_error"] for r in repeat_errors)
    summary["determinism_representative_diseases"] = 9
    summary["determinism_representative_queries_per_disease"] = 3
    write_json(E / "shap_validation_summary.json", summary)
    write_json(E / "shap_examples.json", {"example_count": len(examples), "examples": examples})
    write_json(E / "validation/shap_determinism.json", {"status": "PASS", "checks": repeat_errors})
    event("shap_validation_complete", **{k: summary[k] for k in ("max_raw_additivity_error", "max_count_link_absolute_error", "deterministic_repeat_max_error")})
    return summary


def run():
    if (E / "ranking_rule_lock.json").exists():
        raise RuntimeError("Ranking rule already locked: refusing another decision/TEST run")
    E.mkdir(parents=True, exist_ok=True); (E / "validation").mkdir(exist_ok=True)
    attempts = {"network": 0, "training": 0}
    def no_network(*args, **kwargs):
        attempts["network"] += 1
        raise RuntimeError("Phase3 forbids network")
    def no_training(*args, **kwargs):
        attempts["training"] += 1
        raise RuntimeError("Phase3 forbids training/refit/update")
    socket.socket.connect = socket.socket.connect_ex = no_network
    lgb.train = lgb.engine.train = lgb.LGBMModel.fit = lgb.Booster.refit = lgb.Booster.update = no_training
    protocol_path = W / "configs/phase3_offline_protocol.json"
    protocol = read(protocol_path)
    assert lgb.__version__ == "4.7.0" and protocol["training_allowed"] is False
    _, manifest = verify_phase2()
    baseline = read(E / "validation/safety_baseline.json")
    for path, expected in baseline["files"].items():
        assert digest(W.parent / path) == expected, path
    event("phase3_verified_started", model_count=221, feature_count=45, models_trained=0)
    boundary = RankingBoundary()
    pred, actual, contexts = saved_predictions("validation", manifest)
    summary, query_rows, order, ideal = ranking_metrics(actual, pred)
    support, rare_events = support_analysis(actual, pred, query_rows, order, manifest["models"])
    summary.update(partition="validation", prediction_source="Phase2 TRAIN-only Poisson candidate; not final refit predictions", support_analysis=support, historical_validation_reuse=True)
    audit = pd.read_csv(W / "validation/pre_phase2_audit/disease_count_support_221.csv", usecols=["disease_group_id", "train_target_mean"], dtype={"disease_group_id": str}).set_index("disease_group_id")
    train_mean = np.array([audit.loc[d, "train_target_mean"] for d in manifest["disease_ids"]])
    baseline_summary, _, _, _ = ranking_metrics(actual, np.tile(train_mean, (len(actual), 1)))
    summary["TRAIN_mean_baseline"] = baseline_summary
    required = ("NDCG_at_5", "NDCG_at_10", "CountCapture_at_5", "CountCapture_at_10")
    gate = all(summary[m] > baseline_summary[m] for m in required)
    summary["research_gate_pass"] = bool(gate)
    write_json(E / "ranking_validation_summary.json", summary)
    frame(E / "validation/ranking_validation_queries.csv", [{"query_id": contexts.iloc[i].query_id, **row} for i, row in enumerate(query_rows.to_dict("records"))])
    val_diseases = disease_audit("validation", actual, pred, order, ideal, manifest["models"])
    frame(E / "ranking_per_disease.csv", val_diseases)
    frame(E / "ranking_examples.csv", ranking_examples(actual, pred, contexts, query_rows, order, ideal, manifest["models"]))
    frame(E / "validation/low_support_top5_validation_events.csv", rare_events)
    ranked_csv("validation", actual, pred, contexts, order, manifest["models"])
    event("validation_ranking_evaluated", gate=bool(gate), NDCG_at_5=summary["NDCG_at_5"], CountCapture_at_5=summary["CountCapture_at_5"])
    print("VALIDATION ranking:", json.dumps(summary, ensure_ascii=False), flush=True)
    shap_summary = shap_study(contexts, actual, manifest, protocol)
    if not gate:
        write_json(E / "phase3_status.json", {"status": "NEEDS_RESEARCH", "reason": "Fixed direct-count rule did not clear predeclared validation research gate", "ranking_rule_locked": False, "TEST_loaded": False, "models_trained": 0, "network_calls": attempts["network"], "SHAP_status": shap_summary["status"]})
        return
    locked_paths = [Path(__file__), protocol_path, FINAL / "manifest.json", P2 / "selection_lock.json", W / "schemas/feature_schema.json", W / "schemas/target_schema.json", P2 / "predictions/validation_poisson.npz", P2 / "predictions/test_final_predictions.npz"]
    rule = {"ranking_metric": protocol["ranking_metric"], "tie_break": protocol["tie_break"], "disease_ids": manifest["disease_ids"], "support_filter": "NONE", "feature_schema_hash": digest(W / "schemas/feature_schema.json"), "model_manifest_hash": digest(FINAL / "manifest.json"), "selection_lock_hash": digest(P2 / "selection_lock.json"), "validation_metrics": summary, "timestamp_utc": timestamp(), "NO_TEST_BASED_SELECTION": True, "scope": "OFFLINE RESEARCH ONLY; not a production rule authorization", "reason": "Fixed user-requested raw count sorting clears declared VALIDATION ranking/capture gate over TRAIN-mean; no formula/top_k/threshold/filter selection", "TEST_history": "Previously evaluated Phase2 TEST, not a new untouched holdout", "locked_hashes": {str(p.resolve()): digest(p) for p in locked_paths}}
    write_json(E / "ranking_rule_lock.json", rule, exclusive=True)
    boundary.locked()
    pred_t, actual_t, contexts_t = saved_predictions("test", manifest, boundary)
    test, tq, order_t, ideal_t = ranking_metrics(actual_t, pred_t)
    support_t, rare_t = support_analysis(actual_t, pred_t, tq, order_t, manifest["models"])
    test.update(partition="test", prediction_source="Phase2 final TRAIN+VALIDATION models; immutable stored TEST predictions", support_analysis=support_t, NO_TEST_BASED_SELECTION=True, ranking_rule_lock_sha256=boundary.lock_hash)
    write_json(E / "ranking_test_summary.json", test)
    frame(E / "ranking_per_disease.csv", val_diseases + disease_audit("test", actual_t, pred_t, order_t, ideal_t, manifest["models"]))
    frame(E / "validation/ranking_test_queries.csv", [{"query_id": contexts_t.iloc[i].query_id, **row} for i, row in enumerate(tq.to_dict("records"))])
    frame(E / "validation/low_support_top5_test_events.csv", rare_t)
    ranked_csv("test", actual_t, pred_t, contexts_t, order_t, manifest["models"])
    assert digest(E / "ranking_rule_lock.json") == boundary.lock_hash
    verify_phase2()
    assert attempts == {"network": 0, "training": 0}
    event("test_benchmark_complete", ranking_rule_unchanged=True, models_trained=0, network_calls=0)
    write_json(E / "phase3_status.json", {"status": "PASS_WITH_FINDINGS", "ranking_rule_locked": True, "production_rule_locked": False, "models_verified": 221, "models_trained": 0, "TEST_used_to_choose_ranking_rule": False, "TEST_benchmark_opens": boundary.test_opens, "network_calls": 0, "training_attempts": 0, "SHAP_status": "PASS", "no_production_integration": True})
    print("FINAL TEST ranking:", json.dumps(test, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    run()
