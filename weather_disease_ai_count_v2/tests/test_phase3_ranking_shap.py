"""Offline ranking arithmetic and Poisson explanation contract; never fit models."""
import ast
import json
from pathlib import Path

import numpy as np
import pytest

import phase3_ranking_shap as phase3

W = Path(__file__).resolve().parents[1]
CONFIG = json.loads((W / "configs/phase3_offline_protocol.json").read_text(encoding="utf-8"))


def test_perfect_ranking_linear_ndcg_capture_overlap():
    actual = np.array([[9, 4, 2] + [0] * 9, [0] * 12])
    pred = actual.astype(float)
    summary, rows, order, _ = phase3.ranking_metrics(actual, pred)
    assert summary["valid_queries"] == 1
    assert summary["excluded_all_zero_actual_queries"] == 1
    for name in ("NDCG_at_5", "NDCG_at_10", "CountCapture_at_3", "CountCapture_at_5", "CountCapture_at_10", "overlap_at_5", "overlap_at_10"):
        assert summary[name] == 1
        assert np.isnan(rows.loc[1, name])
    assert order[0, :5].tolist() == [0, 1, 2, 3, 4]
    assert summary["spearman_mean_average_ties"] == pytest.approx(1.)


def test_top1_competition_rank_handles_zero_ties_separately_from_ordinal():
    actual = np.array([[9, 4, 2] + [0] * 9])
    pred = np.zeros(actual.shape); pred[0, 11] = 10
    summary, rows, _, _ = phase3.ranking_metrics(actual, pred)
    assert summary["top1_actual_competition_rank"]["median"] == 4
    assert summary["top1_actual_stable_ordinal_rank"]["median"] == 12
    assert rows.predicted_top1_actual_count.iloc[0] == 0


def test_capture_mean_vs_pooled_and_linear_gain_by_hand():
    actual = np.array([[10, 0, 0, 0, 0, 1] + [0] * 6, [0, 0, 0, 0, 0, 1] + [0] * 6])
    pred = np.tile(np.arange(12, 0, -1), (2, 1))
    summary, _, _, _ = phase3.ranking_metrics(actual, pred)
    assert summary["CountCapture_at_5"] == pytest.approx((10 / 11 + 0) / 2)
    assert summary["pooled_CountCapture_at_5"] == pytest.approx(10 / 12)
    expected_ndcg = (10 / (10 + 1 / np.log2(3)) + 0) / 2
    assert summary["NDCG_at_5"] == pytest.approx(expected_ndcg)


def test_all_zero_truth_and_constant_prediction_spearman_not_claimed_correct():
    summary, _, _, _ = phase3.ranking_metrics(np.zeros((2, 12)), np.ones((2, 12)))
    assert summary["NDCG_at_5"] is None
    assert summary["CountCapture_at_5"] is None
    assert summary["top1_actual_competition_rank"] is None
    assert summary["spearman_defined_queries"] == 0
    assert summary["all_zero_actual_query_predicted_total_mean"] == 12


@pytest.mark.parametrize("bad", [-1., float("nan"), float("inf")])
def test_invalid_predictions_rejected(bad):
    pred = np.zeros((1, 12)); pred[0, 0] = bad
    with pytest.raises(ValueError):
        phase3.ranking_metrics(np.zeros((1, 12)), pred)


def test_feature_groups_disjoint_45_weather_union_39():
    features = json.loads((W / "schemas/feature_schema.json").read_text(encoding="utf-8"))["feature_order"]
    groups = phase3.feature_groups(features)
    assert [len(groups[g]) for g in phase3.GROUPS] == [2, 4, 13, 13, 13]
    assert len(set(groups["weather_all"])) == 39
    assert sorted(i for g in phase3.GROUPS for i in groups[g]) == list(range(45))


def test_raw_shap_additivity_and_log_link_are_distinct_units():
    contrib = np.zeros((2, 46)); contrib[:, 45] = 2; contrib[:, 0] = [.2, -.3]
    raw = contrib.sum(axis=1)
    count = np.exp(raw)
    result = phase3.shap_checks(contrib, raw, count, CONFIG)
    assert result["max_raw_additivity_error"] == 0
    assert result["max_count_link_absolute_error"] == 0
    assert count[0] - np.exp(2) != pytest.approx(.2)
    with pytest.raises(AssertionError):
        phase3.shap_checks(contrib, raw + .1, count, CONFIG)
    with pytest.raises(AssertionError):
        phase3.shap_checks(contrib, raw, raw, CONFIG)


def test_shap_requires_exact_45_and_rejects_nonfinite_output():
    with pytest.raises(ValueError):
        phase3.shap_checks(np.zeros((1, 45)), np.zeros(1), np.ones(1), CONFIG)
    with pytest.raises(ValueError):
        phase3.shap_checks(np.zeros((1, 46)), np.zeros(1), np.array([np.nan]), CONFIG)


def test_test_boundary_requires_immutable_ranking_lock_and_single_open(tmp_path, monkeypatch):
    monkeypatch.setattr(phase3, "E", tmp_path)
    (tmp_path / "validation").mkdir()
    boundary = phase3.RankingBoundary()
    with pytest.raises(RuntimeError):
        boundary.authorize_test()
    phase3.write_json(tmp_path / "ranking_rule_lock.json", {"NO_TEST_BASED_SELECTION": True, "locked_hashes": {}})
    boundary.locked()
    boundary.authorize_test()
    assert boundary.test_opens == 1
    with pytest.raises(RuntimeError):
        boundary.authorize_test()


def test_changed_ranking_lock_blocks_test(tmp_path, monkeypatch):
    monkeypatch.setattr(phase3, "E", tmp_path)
    (tmp_path / "validation").mkdir()
    phase3.write_json(tmp_path / "ranking_rule_lock.json", {"NO_TEST_BASED_SELECTION": True, "locked_hashes": {}})
    boundary = phase3.RankingBoundary(); boundary.locked()
    (tmp_path / "ranking_rule_lock.json").write_text("{}", encoding="utf-8")
    with pytest.raises(RuntimeError):
        boundary.authorize_test()


def test_phase3_source_has_no_training_call_or_production_import():
    tree = ast.parse((W / "src/phase3_ranking_shap.py").read_text(encoding="utf-8"))
    prohibited = {"fit", "train", "refit", "save_model"}
    for node in ast.walk(tree):
        if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute):
            assert node.func.attr not in prohibited
        if isinstance(node, ast.ImportFrom):
            assert not (node.module or "").startswith(("app", "weather_disease_ai_v3"))
    assert CONFIG["training_allowed"] is False and CONFIG["disease_filter"].startswith("none")
