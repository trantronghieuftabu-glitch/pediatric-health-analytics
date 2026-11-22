"""Read saved Phase2 artifacts only; never refit or reopen the TEST dataset."""
import json
from pathlib import Path

import lightgbm as lgb
import numpy as np
import pandas as pd
import pytest

from evaluate_count_models import digest, basic_metrics, ranking_metrics

W = Path(__file__).resolve().parents[1]
E = W / "evaluation/phase2"


@pytest.fixture(scope="module")
def artifacts():
    # Required artifacts must exist: missing output is a failure, not a skip.
    read = lambda p: json.loads(p.read_text(encoding="utf-8"))
    return read(E / "selection_lock.json"), read(W / "models/final_221/manifest.json")


def test_exact_221_final_models_ids_feature_order_and_hashes(artifacts):
    lock, manifest = artifacts
    schema = json.loads((W / "schemas/feature_schema.json").read_text(encoding="utf-8"))
    assert manifest["model_count"] == len(manifest["models"]) == 221
    assert len(list((W / "models/final_221").glob("*.txt"))) == 221
    assert manifest["feature_order"] == schema["feature_order"] == lock["feature_order"]
    assert len(manifest["feature_order"]) == 45
    assert manifest["disease_ids"] == lock["disease_ids"]
    assert [r["disease_group_id"] for r in manifest["models"]] == manifest["disease_ids"]
    assert len(set(manifest["disease_ids"])) == 221
    for row in manifest["models"]:
        disease = row["disease_group_id"]
        assert row["model_path"] == f"disease_{int(disease):03d}.txt"
        path = W / "models/final_221" / row["model_path"]
        assert digest(path) == row["model_sha256"]
        model = lgb.Booster(model_str=path.read_text(encoding="utf-8"))
        assert model.feature_name() == row["feature_names"] == schema["feature_order"]
        assert row["best_iteration"] == lock["best_iteration"][disease]
        assert row["actual_tree_count"] == model.num_trees() <= row["best_iteration"]
        assert row["objective"] == lock["chosen_objective"]
        assert row["target"] == "case_count_h14" and row["horizon"] == "D..D+13"
        assert row["train_queries"] == 12864 and row["final_fit_queries"] == 15612
        assert row["validation_queries_used_during_selection"] == 2748
        assert row["train_encounter_count"] > 0 and row["train_active_encounter_days"] > 0


def test_locked_inputs_code_recipe_and_all_candidates_intact(artifacts):
    lock, manifest = artifacts
    assert lock["TEST_NOT_USED_FOR_SELECTION"] is True
    assert manifest["TEST_used_in_fit"] is manifest["TEST_used_in_selection"] is False
    assert manifest["selection_lock_sha256"] == digest(E / "selection_lock.json")
    for path, expected in lock["locked_file_hashes"].items():
        assert digest(path) == expected, path
    assert len(lock["best_iteration"]) == 221
    assert {r["candidate"] for r in lock["all_validation_candidates"]} == {
        "always_zero", "train_mean", "raw_l2", "poisson", "log1p_l2"
    }
    for candidate in ("raw_l2", "poisson", "log1p_l2"):
        directory = W / "models/phase2_candidates" / candidate
        details = json.loads((directory / "manifest.json").read_text(encoding="utf-8"))
        assert details["model_count"] == len(details["models"]) == 221
        assert details["fit_partition"] == "TRAIN only"
        assert [r["disease_group_id"] for r in details["models"]] == lock["disease_ids"]
        for row in details["models"]:
            path = directory / f"disease_{int(row['disease_group_id']):03d}.txt"
            assert digest(path) == row["model_sha256"]


def test_temporal_protocol_lock_refit_then_single_test_open(artifacts):
    lock, _ = artifacts
    events = [json.loads(line) for line in (E / "protocol_events.jsonl").read_text(encoding="utf-8").splitlines()]
    names = [e["event"] for e in events]
    assert names.count("test_partition_opened") == 1
    assert names.count("selection_locked") == names.count("final_refit_complete") == 1
    locked = names.index("selection_locked")
    final = names.index("final_refit_complete")
    opened = names.index("test_partition_opened")
    assert locked < final < opened < names.index("final_test_evaluated")
    assert sum(e["event"] == "candidate_complete" for e in events[:locked]) == 3
    assert names.index("reproducibility_complete") < locked
    loaded = [e for e in events if e["event"] == "partition_loaded"]
    assert [(e["partition"], e["queries"]) for e in loaded] == [
        ("train", 12864), ("validation", 2748), ("test", 2772)
    ]
    assert loaded[0]["stage"] == loaded[1]["stage"] == "selection"
    assert loaded[2]["stage"] == "test_opened"
    assert lock["timestamp_utc"] <= events[locked]["timestamp_utc"] < events[opened]["timestamp_utc"]
    assert not any(e["event"] in {"candidate_started", "candidate_complete", "final_refit_complete"} for e in events[opened + 1:])
    assert events[-1]["no_post_test_training"] is True
    assert events[-1]["network_calls"] == 0


def test_saved_predictions_metrics_counts_and_partition_identity(artifacts):
    lock, _ = artifacts
    val_ids = pd.read_csv(W / "data/splits/validation_query_ids.csv", dtype=str).query_id.tolist()
    test_ids = pd.read_csv(W / "data/splits/test_query_ids.csv", dtype=str).query_id.tolist()
    paths = [(E / f"predictions/validation_{c}.npz", val_ids) for c in ("raw_l2", "poisson", "log1p_l2")]
    paths.append((E / "predictions/test_final_predictions.npz", test_ids))
    for path, ids in paths:
        with np.load(path, allow_pickle=False) as data:
            assert data["disease_ids"].tolist() == lock["disease_ids"]
            assert data["query_ids"].tolist() == ids
            assert data["prediction"].shape == (len(ids), 221)
            assert np.isfinite(data["prediction"]).all() and (data["prediction"] >= 0).all()
            assert np.isfinite(data["raw_count_prediction"]).all()
            actual = data["actual"]
            assert np.issubdtype(actual.dtype, np.integer) and (actual >= 0).all()
    with np.load(paths[-1][0], allow_pickle=False) as data:
        calculated = {**basic_metrics(data["actual"], data["prediction"]), **ranking_metrics(data["actual"], data["prediction"])}
        summary = json.loads((E / "test_final_summary.json").read_text(encoding="utf-8"))
        for key, value in calculated.items():
            assert summary[key] == pytest.approx(value) if value is not None else summary[key] is None


def test_very_low_support_retained_and_reproducibility_before_test(artifacts):
    _, manifest = artifacts
    rare = [row for row in manifest["models"] if row["support_group"] == "very_low_support"]
    assert len(rare) == 31
    assert all(1 <= row["train_nonzero_windows"] <= 49 and row["low_support_warning"] for row in rare)
    checks = json.loads((E / "reproducibility_checks.json").read_text(encoding="utf-8"))
    assert checks["status"] == "PASS" and checks["performed_before_TEST"] is True
    assert len(checks["representatives"]) == 3
    assert all(row["max_abs_error"] <= 1e-12 and row["real_TRAIN_data_only"] for row in checks["representatives"])
    status = json.loads((E / "research_status.json").read_text(encoding="utf-8"))
    assert status["candidate_models_trained"] == 663 and status["final_model_count"] == 221
    assert status["TEST_opens_this_run"] == 1 and status["network_calls"] == 0
    assert status["model_reliability_for_very_low_support"] == "NOT_ESTABLISHED"
