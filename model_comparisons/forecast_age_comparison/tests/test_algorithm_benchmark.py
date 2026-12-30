"""Focused tests: shared input, train-only scales/selection and faithful recursion."""
from types import SimpleNamespace
import numpy as np
import pandas as pd
import pytest

from src.features import FEATURES, make_features
from src.benchmark_models import availability, fit_model, infer
from src.benchmark_evaluation import (aggregate_a, attach_predictions, next_features,
    naive_one_step, recursive_predictions, scales, score, target_panel)
from run_algorithm_benchmark import validation_score


def fixture_monthly():
    return pd.DataFrame([dict(period=str(period), disease_target="A*†", age_group="1-5 tuổi", case_count=index + 1)
                         for index, period in enumerate(pd.period_range("2023-01", "2024-04", freq="M"))])


def test_inference_features_match_existing_rf_new_rule_and_ignore_future():
    monthly = fixture_monthly()
    full, _ = make_features(monthly, sorted(monthly.period.unique()), "2023-12")
    combinations = full[["disease_target", "age_group"]].drop_duplicates()
    expected = full[full.period == "2024-03"][FEATURES].reset_index(drop=True)
    actual = next_features(monthly, combinations, "2024-03")[FEATURES]
    pd.testing.assert_frame_equal(expected, actual, check_dtype=False)
    changed = monthly.copy()
    changed.loc[changed.period >= "2024-03", "case_count"] = 100000
    pd.testing.assert_frame_equal(actual, next_features(changed, combinations, "2024-03")[FEATURES])


def test_train_only_mase_with_zero_scale_series_keeps_its_errors():
    training = pd.DataFrame(dict(period=["2023-01", "2023-02", "2023-03"] * 2,
                                 disease_target=["A"] * 3 + ["B"] * 3, actual=[0, 2, 4, 0, 0, 0]))
    table, pooled = scales(training, "A")
    assert pooled == 1
    testing = pd.DataFrame(dict(period=["2024-01"] * 2, disease_target=["A", "B"], actual=[6, 0], prediction=[5, 1]))
    result = score(testing, table, pooled, "A")
    assert result["mae"] == result["mase_pooled"] == 1
    assert result["mase_macro"] == .5
    assert result["mase_series_zero"] == 1 and result["zero_scale_mae"] == 1


def test_mase_all_constant_training_series_is_explicitly_undefined():
    frame = pd.DataFrame(dict(period=["2023-01", "2023-02"], disease_target="A", actual=[2, 2]))
    table, pooled = scales(frame, "A")
    result = score(pd.DataFrame(dict(period=["2024-01"], disease_target="A", actual=[2], prediction=[4])), table, pooled, "A")
    assert result["mase_pooled"] is None and result["mase_macro"] is None
    assert result["mae"] == 2 and result["zero_scale_actual"] == 2


def test_panel_retains_unknown_cohorts_and_conserves_actuals_at_both_levels():
    monthly = fixture_monthly()
    panel = target_panel(monthly, sorted(monthly.period.unique()))
    actual = panel[panel.period == "2024-04"]
    selected = actual[actual.age_group == "1-5 tuổi"]
    rows = attach_predictions(actual, selected, np.array([10.0]))
    assert len(rows) == 6 and rows.actual.sum() == 16
    assert aggregate_a(rows).actual.sum() == 16
    assert (~rows.forecast_available).sum() == 5
    absent = attach_predictions(actual, selected.iloc[:0], np.array([]))
    assert absent.actual.sum() == 16 and absent.prediction.sum() == 0


def test_recursive_rounding_and_no_future_actual_injection():
    monthly = fixture_monthly()
    monthly.loc[monthly.period == "2023-12", "case_count"] = 1
    monthly.loc[monthly.period >= "2024-01", "case_count"] = 999
    panel = target_panel(monthly, sorted(monthly.period.unique()))
    combos = monthly[["disease_target", "age_group"]].drop_duplicates()
    model = SimpleNamespace(predict=lambda features: features.lag_1.to_numpy() + .6)
    recursive, _ = recursive_predictions(model, monthly, combos, panel, "2024-01", "2024-03", 3)
    first_origin = recursive[(recursive.origin == "2023-12") & (recursive.age_group == "1-5 tuổi")]
    assert first_origin.prediction.tolist() == [2, 3, 4]
    assert first_origin.actual.tolist() == [999] * 3
    assert recursive.groupby("horizon").origin.nunique().to_dict() == {1: 3, 2: 2, 3: 1}


def test_missing_optional_library_is_not_reported_as_success(monkeypatch):
    def missing(name):
        raise ModuleNotFoundError("fixture module absent")
    monkeypatch.setattr("src.benchmark_models.importlib.import_module", missing)
    result = availability(["xgboost"])
    assert result["xgboost"]["status"] == "NOT_AVAILABLE"


@pytest.mark.parametrize("algorithm,options", [
    ("random_forest", dict(n_estimators=3, min_samples_leaf=2, random_state=42, n_jobs=1)),
    ("extra_trees", dict(n_estimators=3, min_samples_leaf=2, random_state=42, n_jobs=1)),
    ("hist_gradient_boosting", dict(max_iter=3, early_stopping=False, random_state=42)),
    ("lightgbm", dict(n_estimators=3, num_leaves=3, verbosity=-1, random_state=42, n_jobs=1)),
])
def test_available_estimators_use_the_same_feature_information(algorithm, options):
    monthly = fixture_monthly()
    features, _ = make_features(monthly, sorted(monthly.period.unique()), "2023-12")
    model, _ = fit_model(algorithm, options, features[features.period <= "2023-12"])
    values, _ = infer(model, features[features.period > "2023-12"])
    assert len(values) == 4 and np.isfinite(values).all()
    assert model.named_steps["preprocess"].feature_names_in_.tolist() == FEATURES


def test_validation_selection_computes_both_levels_without_test_data():
    monthly = fixture_monthly()
    panel = target_panel(monthly, sorted(monthly.period.unique()))
    target = panel[panel.period == "2024-01"]
    feature_rows = monthly[monthly.period == "2024-01"]
    scale_tables = {"A": scales(aggregate_a(panel.assign(prediction=0))[lambda values: values.period < "2024-01"], "A"),
                    "B": scales(panel[panel.period < "2024-01"], "B")}
    baseline = {level: {"rmse": 2.0, "wape_pct": 10.0} for level in ("A", "B")}
    objective, detail = validation_score(target, feature_rows, np.array([13.0]), scale_tables, baseline)
    assert objective == 0 and set(detail) == {"A", "B"}


def test_naive_uses_last_actual_not_same_month():
    monthly = fixture_monthly()
    panel = target_panel(monthly, sorted(monthly.period.unique()))
    rows = naive_one_step(panel, "2024-01", "2024-02")
    assert rows[rows.age_group == "1-5 tuổi"].sort_values("period").prediction.tolist() == [12, 13]


@pytest.mark.parametrize("algorithm,options", [
    ("xgboost", dict(n_estimators=3, max_depth=2, objective="count:poisson", random_state=42, n_jobs=1)),
    ("catboost", dict(iterations=3, depth=2, loss_function="Poisson", random_seed=42,
                       thread_count=2, verbose=False, allow_writing_files=False)),
])
def test_approved_optional_estimators_produce_count_not_log_count(algorithm, options):
    pytest.importorskip(algorithm)
    monthly = fixture_monthly()
    features, _ = make_features(monthly, sorted(monthly.period.unique()), "2023-12")
    model, _ = fit_model(algorithm, options, features[features.period <= "2023-12"])
    selected = features[features.period > "2023-12"]
    prediction, _ = infer(model, selected)
    assert len(prediction) == 4 and np.isfinite(prediction).all() and (prediction > 0).all()
    if algorithm == "catboost":
        encoded = model.named_steps["preprocess"].transform(selected[FEATURES])
        raw = model.named_steps["model"].predict(encoded, prediction_type="RawFormulaVal", thread_count=2)
        np.testing.assert_allclose(prediction, np.exp(raw), rtol=1e-12)


def test_recommendation_rejects_unstable_multistep_even_with_better_one_step():
    from src.benchmark_reporting import recommend

    records = [dict(model=model, level=level, window=window, wape_pct=error, rmse=error)
               for model, error in [("random_forest", 10), ("extra_trees", 8)]
               for level in ("A", "B") for window in ("all", "excluding_2025_04")]
    recursive = pd.DataFrame([dict(model=model, level=level, horizon=3, window="all", wape_pct=error, rmse=error)
                              for model, error in [("random_forest", 10), ("extra_trees", 20)] for level in ("A", "B")])
    support = pd.DataFrame([dict(model=model, level="A", support="1-10", mae=error, n=10, mase_scale_pooled=2)
                            for model, error in [("random_forest", 1), ("extra_trees", .8)]])
    gates = dict(minimum_WAPE_relative_improvement_both_levels=.03, maximum_RMSE_ratio_both_levels=1.02,
                 maximum_partial_excluded_RMSE_ratio=1.02, maximum_horizon3_WAPE_and_RMSE_ratio=1.05,
                 maximum_low_support_MASE_ratio=1.1)
    result = recommend(pd.DataFrame(records), recursive, support, gates)
    assert result["recommended_candidate"] == "random_forest" and not result["convincing_replacement_for_rf"]
    import json
    assert json.loads(json.dumps(result))["recommended_candidate"] == "random_forest"
