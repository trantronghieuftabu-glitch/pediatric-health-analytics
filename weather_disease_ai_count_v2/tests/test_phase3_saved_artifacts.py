"""Check immutable offline artifacts without training or rereading TEST inputs."""
import csv
import gzip
import json
from pathlib import Path

import numpy as np
import pandas as pd
import pytest

from evaluate_count_models import digest
from phase3_ranking_shap import feature_groups, ranking_metrics, shap_checks

W = Path(__file__).resolve().parents[1]
E = W / "evaluation/phase3"
read = lambda p: json.loads(p.read_text(encoding="utf-8"))


def test_phase2_unchanged_and_ranking_rule_lock_intact():
    baseline = read(E / "validation/safety_baseline.json")
    for relative, expected in baseline["files"].items():
        assert digest(W.parent / relative) == expected, relative
    rule = read(E / "ranking_rule_lock.json")
    assert rule["NO_TEST_BASED_SELECTION"] is True
    assert rule["ranking_metric"] == "predicted_case_count_h14_desc"
    assert rule["support_filter"] == "NONE"
    for path, expected in rule["locked_hashes"].items():
        assert digest(path) == expected, path
    manifest = read(W / "models/final_221/manifest.json")
    assert rule["disease_ids"] == manifest["disease_ids"]
    assert rule["model_manifest_hash"] == digest(W / "models/final_221/manifest.json")
    assert rule["selection_lock_hash"] == digest(W / "evaluation/phase2/selection_lock.json")


def test_ranking_validation_only_then_lock_before_one_test_benchmark():
    events = [json.loads(line) for line in (E / "validation/protocol_events.jsonl").read_text(encoding="utf-8").splitlines()]
    names = [e["event"] for e in events]
    assert names.count("ranking_rule_locked") == names.count("test_benchmark_opened") == 1
    assert names.index("validation_ranking_evaluated") < names.index("ranking_rule_locked") < names.index("test_benchmark_opened") < names.index("test_benchmark_complete")
    loads = [e for e in events if e["event"] == "saved_predictions_loaded"]
    assert [e["partition"] for e in loads] == ["validation", "test"]
    assert loads[0]["timestamp_utc"] < read(E / "ranking_rule_lock.json")["timestamp_utc"] < loads[1]["timestamp_utc"]
    status = read(E / "phase3_status.json")
    assert status["models_verified"] == 221
    assert status["models_trained"] == status["training_attempts"] == status["network_calls"] == 0
    assert status["TEST_used_to_choose_ranking_rule"] is False
    assert status["production_rule_locked"] is False


def test_validation_metrics_recompute_from_saved_candidate_predictions():
    # TEST data is not reopened by this test; its query summaries are checked below.
    with np.load(W / "evaluation/phase2/predictions/validation_poisson.npz", allow_pickle=False) as data:
        computed, _, _, _ = ranking_metrics(data["actual"], data["prediction"])
    saved = read(E / "ranking_validation_summary.json")
    for metric in ("NDCG_at_5", "NDCG_at_10", "overlap_at_5", "overlap_at_10", "CountCapture_at_3", "CountCapture_at_5", "CountCapture_at_10"):
        assert computed[metric] == pytest.approx(saved[metric])
        assert saved[metric] > saved["TRAIN_mean_baseline"][metric]
    assert saved["research_gate_pass"] is True


@pytest.mark.parametrize("partition,queries,valid", [("validation", 2748, 2304), ("test", 2772, 2310)])
def test_query_summaries_zero_exclusion_and_all_disease_metadata(partition, queries, valid):
    summary = read(E / f"ranking_{partition}_summary.json")
    rows = pd.read_csv(E / f"validation/ranking_{partition}_queries.csv")
    assert len(rows) == queries and rows.valid_ranking.sum() == valid
    assert summary["excluded_all_zero_actual_queries"] == queries - valid
    for metric in ("NDCG_at_5", "NDCG_at_10", "overlap_at_5", "overlap_at_10", "CountCapture_at_3", "CountCapture_at_5", "CountCapture_at_10"):
        assert rows.loc[~rows.valid_ranking, metric].isna().all()
        assert rows[metric].mean() == pytest.approx(summary[metric])
    per = pd.read_csv(E / "ranking_per_disease.csv", dtype={"disease_group_id": str})
    per = per[per.partition == partition]
    manifest = read(W / "models/final_221/manifest.json")
    assert len(per) == 221 and per.disease_group_id.tolist() == manifest["disease_ids"]
    assert per.predicted_top1_events.sum() == queries
    assert per.predicted_top3_events.sum() == queries * 3
    assert per.predicted_top5_events.sum() == queries * 5
    assert per.predicted_top10_events.sum() == queries * 10
    assert (per.support_group == "very_low_support").sum() == 31
    with gzip.open(E / f"ranked_results_{partition}.csv.gz", "rt", encoding="utf-8", newline="") as file:
        reader = csv.DictReader(file)
        assert {"support_group", "train_nonzero_windows", "train_encounter_count", "train_active_encounter_days", "low_support_warning"} <= set(reader.fieldnames)
        group = [next(reader) for _ in range(221)]
        assert [int(r["rank"]) for r in group] == list(range(1, 222))
        assert set(r["disease_group_id"] for r in group) == set(manifest["disease_ids"])
        assert [float(r["predicted_case_count_h14"]) for r in group] == sorted((float(r["predicted_case_count_h14"]) for r in group), reverse=True)


def test_full_native_shap_tensor_exact_additivity_link_and_group_importance():
    schema = read(E / "validation/shap_tensor_schema.json")
    manifest = read(W / "models/final_221/manifest.json")
    config = read(W / "configs/phase3_offline_protocol.json")
    assert schema["axis0_disease_ids"] == manifest["disease_ids"]
    assert schema["axis2"] == manifest["feature_order"] + ["SHAP_BASE"]
    assert digest(E / "validation/shap_contributions.npy") == schema["sha256"]
    tensor = np.load(E / "validation/shap_contributions.npy", mmap_mode="r", allow_pickle=False)
    assert tensor.shape == (221, 2748, 46)
    metrics = pd.read_csv(E / "shap_per_disease.csv", dtype={"disease_group_id": str})
    assert metrics.disease_group_id.tolist() == manifest["disease_ids"]
    groups = feature_groups(manifest["feature_order"])
    with np.load(E / "validation/shap_model_outputs.npz", allow_pickle=False) as outputs:
        assert outputs["disease_ids"].tolist() == schema["axis0_disease_ids"]
        assert outputs["query_ids"].tolist() == schema["axis1_query_ids"]
        for i, model in enumerate(manifest["models"]):
            values = tensor[i]
            calculated = shap_checks(values, outputs["raw_score"][:, i], outputs["normal_prediction"][:, i], config)
            assert calculated["max_raw_additivity_error"] <= 1e-6
            for name, indices in groups.items():
                mass = np.abs(values[:, indices]).sum(axis=1).mean()
                assert metrics.loc[i, f"{name}_mean_sum_abs_shap"] == pytest.approx(mass)
            assert model["model_sha256"] == digest(W / "models/final_221" / model["model_path"])
    summary = read(E / "shap_validation_summary.json")
    shares = {r["group"]: r["absolute_mass_share"] for r in summary["groups"]}
    assert sum(shares[g] for g in ("demographic", "calendar", "weather_current", "weather_3d", "weather_7d")) == pytest.approx(1.)
    assert shares["weather_all"] == pytest.approx(sum(shares[g] for g in ("weather_current", "weather_3d", "weather_7d")))
    assert summary["final_models_validation_in_fit"] is True
    assert summary["holdout_performance_claim"] is False


def test_real_examples_exact45_inputs_association_and_repeat_determinism():
    examples = read(E / "shap_examples.json")
    assert examples["example_count"] == len(examples["examples"]) == 27
    models = {m["disease_group_id"]: m for m in read(W / "models/final_221/manifest.json")["models"]}
    diseases = {e["disease_group_id"] for e in examples["examples"]}
    assert len(diseases) == 9
    assert sum(models[d]["support_group"] in {"very_high_support", "high_support"} for d in diseases) == 3
    assert sum(models[d]["support_group"] == "medium_support" for d in diseases) == 3
    assert sum(models[d]["support_group"] in {"low_support", "very_low_support"} for d in diseases) == 3
    schema = read(W / "schemas/feature_schema.json")
    for example in examples["examples"]:
        assert [f["feature"] for f in example["all_45_features"]] == schema["feature_order"]
        assert len(example["all_45_features"]) == 45
        assert example["base_value"] + example["sum_shap"] == pytest.approx(example["raw_output"])
        assert np.exp(example["raw_output"]) == pytest.approx(example["predicted_count"])
        assert 1 <= example["rank_out_of_221"] <= 221
        if example["low_support_warning"]:
            assert example["reliability_warning"] == "RELIABILITY NOT ESTABLISHED"
    repeat = read(E / "validation/shap_determinism.json")
    assert repeat["status"] == "PASS" and len(repeat["checks"]) == 9
    assert all(r["max_absolute_repeat_error"] <= 1e-12 and len(r["query_ids"]) == 3 for r in repeat["checks"])
    ranking = pd.read_csv(E / "ranking_examples.csv")
    assert ranking.example.nunique() == ranking.query_id.nunique() == 5
    assert len(ranking) == 100
