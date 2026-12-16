"""Forecast age compatibility; predictions run in RAM, writes only in SQLite memory."""
from datetime import datetime
from types import SimpleNamespace
from unittest.mock import Mock

import joblib
import numpy as np
import pandas as pd
import pytest
from sqlalchemy import create_engine, event, select
from sqlalchemy.orm import Session

from app.database import engine as production_engine
from app.models import ForecastResult, ImportLog, MonthlyStatistic, PatientRecord
from app.routers.forecast import get_forecast_results, get_group_summary
from app.services import forecast_service as forecast
from test_audit_analytics_boundaries import harness, headers


@pytest.fixture(autouse=True)
def forbid_real_database():
    def reject(*args, **kwargs):
        raise AssertionError("Tests must not connect to the Graduation database")

    event.listen(production_engine, "do_connect", reject)
    yield
    event.remove(production_engine, "do_connect", reject)


@pytest.fixture(scope="module")
def real_model():
    return forecast._load_forecast_model_cached(str(forecast.MODEL_PATH), forecast.MODEL_PATH.stat().st_mtime)


@pytest.fixture
def db():
    engine = create_engine("sqlite://")
    for model in (PatientRecord, MonthlyStatistic, ForecastResult, ImportLog):
        model.__table__.create(engine)
    with Session(engine) as session:
        yield session
    engine.dispose()


def prediction_input(model, age_groups):
    encoder = model.named_steps["preprocess"].named_transformers_["cat"]
    disease = encoder.categories_[list(encoder.feature_names_in_).index("disease_target")][0]
    monthly = pd.DataFrame([
        dict(period=f"2025-{month:02d}", disease_group=disease, age_group=age, case_count=10)
        for age in age_groups for month in range(1, 5)
    ])
    combinations = monthly[["disease_group", "age_group"]].drop_duplicates()
    return forecast.build_prediction_input(monthly, combinations, "2025-05")


def encoded_ages(model, features):
    encoder = model.named_steps["preprocess"].named_transformers_["cat"]
    columns = list(encoder.feature_names_in_)
    index = columns.index("age_group")
    start = sum(len(values) for values in encoder.categories_[:index])
    encoded = encoder.transform(features[columns])
    return np.asarray(encoded[:, start:start + len(encoder.categories_[index])].sum(axis=1)).ravel()


def test_real_encoder_recognizes_all_six_groups_and_input_is_not_mutated(real_model):
    original = prediction_input(real_model, list(forecast._AGE_MODEL_ALIASES))
    snapshot = original.copy(deep=True)
    features = forecast._prepare_model_features(real_model, original)
    assert encoded_ages(real_model, original).tolist() == [1] * 6
    assert encoded_ages(real_model, features).tolist() == [1] * 6
    assert features.age_group.tolist() == list(forecast._AGE_MODEL_ALIASES)
    pd.testing.assert_frame_equal(original, snapshot)
    pd.testing.assert_frame_equal(features.drop(columns="age_group"), original[forecast.FEATURE_COLS].drop(columns="age_group"))


def test_real_predictions_before_after_and_explicit_trained_labels_agree(real_model):
    original = prediction_input(real_model, list(forecast._AGE_MODEL_ALIASES))
    before = real_model.predict(original[forecast.FEATURE_COLS])
    after = real_model.predict(forecast._prepare_model_features(real_model, original))
    direct = original[forecast.FEATURE_COLS].copy()
    # Parallel forest reduction may differ at machine precision between calls.
    np.testing.assert_allclose(after, real_model.predict(direct), rtol=1e-12, atol=1e-12)
    assert np.isfinite(before).all() and np.isfinite(after).all()
    np.testing.assert_allclose(before, after, rtol=1e-12, atol=1e-12)


def test_adapter_accepts_canonical_artifact_categories_without_corrupting_them(real_model):
    from sklearn.compose import ColumnTransformer
    from sklearn.preprocessing import OneHotEncoder

    original = prediction_input(real_model, list(forecast._AGE_MODEL_ALIASES))
    preprocess = ColumnTransformer([("cat", OneHotEncoder(handle_unknown="ignore"),
                                    ["disease_target", "age_group", "target_season"])])
    preprocess.fit(original)
    model = SimpleNamespace(named_steps={"preprocess": preprocess})
    pd.testing.assert_frame_equal(forecast._prepare_model_features(model, original), original[forecast.FEATURE_COLS])


def test_unknown_age_is_rejected_instead_of_silently_encoding_zero(real_model):
    original = prediction_input(real_model, ["Unknown external age"])
    with pytest.raises(ValueError, match="contract"):
        forecast._prepare_model_features(real_model, original)


def test_incompatible_artifact_age_categories_fail_closed(real_model):
    from sklearn.compose import ColumnTransformer
    from sklearn.preprocessing import OneHotEncoder

    original = prediction_input(real_model, ["1-5 tuổi"])
    preprocess = ColumnTransformer([("cat", OneHotEncoder(), ["age_group"])])
    preprocess.fit(original)
    with pytest.raises(ValueError, match="category"):
        forecast._prepare_model_features(SimpleNamespace(named_steps={"preprocess": preprocess}), original)


@pytest.mark.parametrize("months,expected", [
    (0, "Dưới 1 tuổi"), (11, "Dưới 1 tuổi"), (12, "1-5 tuổi"),
    (60, "1-5 tuổi"), (61, "1-5 tuổi"), (65, "1-5 tuổi"),
    (69, "1-5 tuổi"), (71, "1-5 tuổi"), (72, "6-10 tuổi"),
    (120, "6-10 tuổi"), (121, "6-10 tuổi"), (131, "6-10 tuổi"),
    (132, "11-15 tuổi"), (180, "11-15 tuổi"), (191, "11-15 tuổi"), (192, "Trên 15 tuổi"),
])
def test_raw_month_age_benchmark_boundaries(months, expected):
    birth = pd.Timestamp("2010-01-15")
    visit = birth + pd.DateOffset(months=months, days=10)
    frame = pd.DataFrame([dict(check_in_date=visit, month_age=months, date_of_birth=None, disease_group="Fixture")])
    result = forecast._forecast_monthly_from_patients(frame)
    assert result.age_group.tolist() == [expected]
    assert result.case_count.sum() == 1


@pytest.mark.parametrize("months", [None, -1, 1.5, float("inf"), "invalid"])
def test_invalid_raw_age_never_falls_back_to_valid_birth_date(months):
    frame = pd.DataFrame([dict(check_in_date=datetime(2025, 1, 1),
        month_age=months, date_of_birth=datetime(2020, 1, 1), disease_group="Fixture")])
    assert forecast._forecast_monthly_from_patients(frame).age_group.tolist() == ["Không rõ"]


@pytest.mark.parametrize("field,value", [("check_in_date", None), ("disease_group", None)])
def test_incomplete_history_is_not_silently_dropped(field, value):
    record = dict(check_in_date=datetime(2025, 1, 1), month_age=None, disease_group="Fixture")
    record[field] = value
    with pytest.raises(ValueError, match="thiếu"):
        forecast._forecast_monthly_from_patients(pd.DataFrame([record]))


def test_empty_patient_history_returns_empty_monthly_frame(db):
    result = forecast.get_monthly_stats_df(db, "predict_current")
    assert result.empty and "case_count" in result.columns


def test_forecast_counts_use_sql_month_age_without_changing_stored_analytics_or_flushing(db):
    row = PatientRecord(data_type="predict_current", check_in_date=datetime(2025, 1, 25),
                        disease_group="Fixture",
                        age_group="6-10 tuổi", month_age=71)
    stored = MonthlyStatistic(data_type="predict_current", period="2025-01", year=2025,
                              month=1, season="Mùa khô", disease_group="Fixture",
                              age_group="6-10 tuổi", case_count=1)
    db.add_all([row, stored, PatientRecord(data_type="other", check_in_date=datetime(2025, 1, 25),
                                         disease_group="Other")])
    db.commit()
    row.month_age = 998  # SQL query must still read the committed 71, without a flush.
    statements = []
    connection = db.connection()
    def record_sql(c, cursor, statement, parameters, context, many):
        statements.append(statement.lstrip().split()[0].upper())
    event.listen(connection, "before_cursor_execute", record_sql)
    try:
        result = forecast.get_monthly_stats_df(db, "predict_current")
    finally:
        event.remove(connection, "before_cursor_execute", record_sql)
    assert set(statements) == {"SELECT"}
    assert result.age_group.tolist() == ["1-5 tuổi"] and result.case_count.sum() == 1
    assert row in db.dirty
    with db.no_autoflush:
        assert row.age_group == stored.age_group == "6-10 tuổi" and stored.case_count == 1


def test_recursive_forecast_and_read_api_keep_canonical_age_labels(db, real_model, monkeypatch):
    age = "1-5 tuổi"
    template = prediction_input(real_model, [age])
    disease = template.disease_target.iloc[0]
    for month in range(12, 17):
        visit = pd.Timestamp("2024-01-01") + pd.DateOffset(months=month)
        db.add(PatientRecord(data_type="predict_current", check_in_date=visit,
                             month_age=36, disease_group=disease))
    db.commit()
    train = pd.DataFrame([dict(disease_group=disease, age_group=age)])
    monkeypatch.setattr(forecast, "get_train_monthly_stats_df", lambda: train.copy())
    spy = Mock(side_effect=lambda features: np.full(len(features), 7.0))
    monkeypatch.setattr(forecast, "_load_forecast_model_cached", lambda *args: SimpleNamespace(named_steps=real_model.named_steps, predict=spy))
    response = forecast.run_forecast(db, "2025-05", 2)  # isolated SQLite only
    assert response == dict(last_completed_period="2025-05", forecast_periods=["2025-06", "2025-07"],
                            rows=2, untrained_groups_count=0, untrained_groups=[])
    assert spy.call_count == 2
    assert all(call.args[0].age_group.tolist() == ["1-5 tuổi"] for call in spy.call_args_list)
    assert spy.call_args_list[1].args[0].lag_1.tolist() == [7]
    stored = db.scalars(select(ForecastResult)).all()
    assert len(stored) == 2 and all(row.age_group == age for row in stored)
    assert get_forecast_results("2025-06", db, None)[0].age_group == age
    summary = get_group_summary("2025-06", db, None)
    assert summary[0]["predicted_cases"] == 7 and summary[0]["previous_cases"] == 1


def test_bundled_history_matches_every_saved_training_count():
    # Audit only: aggregate historical training data, never predict real patients.
    train = forecast.get_train_monthly_stats_df()
    saved_path = forecast.APP_ROOT.parents[1] / "model_comparisons/forecast_age_comparison/results/20261119_algorithms_v1/monthly_counts.csv.gz"
    if not saved_path.exists():
        saved_path = saved_path.parent.parent / "20261119_age_rules_v1/monthly_new.csv.gz"
    saved = pd.read_csv(saved_path).rename(columns={"disease_target": "disease_group"})
    saved = saved[(saved.case_count > 0) & (saved.period <= "2024-04")].copy()
    keys = ["period", "disease_group", "age_group"]
    compared = train.merge(saved, on=keys, how="outer", suffixes=("_actual", "_expected"), validate="one_to_one")
    assert not compared[["case_count_actual", "case_count_expected"]].isna().any().any()
    assert (compared.case_count_actual == compared.case_count_expected).all()
    assert train.case_count.sum() == saved.case_count.sum()


def test_updated_persistence_regression_with_real_model_in_memory(db, real_model, monkeypatch):
    from test_sqlserver_integration import test_real_forecast_model_and_persisted_results

    train = forecast.get_train_monthly_stats_df()
    disease = train.loc[train.age_group == "1-5 tuổi", "disease_group"].iloc[0]
    for period in pd.period_range("2024-12", "2025-04", freq="M"):
        visit = period.to_timestamp() + pd.Timedelta(days=14)
        db.add(PatientRecord(data_type="predict_current", check_in_date=visit,
                             month_age=36, disease_group=disease))
    db.commit()
    monkeypatch.setattr(forecast.joblib, "load", lambda path: real_model)
    # Exercise the revised assertion on SQLite memory without invoking the
    # SQL Server fixture or writing to any actual SQL Server database.
    test_real_forecast_model_and_persisted_results(db)
    assert all("?" not in row.age_group for row in db.scalars(select(ForecastResult)))


@pytest.mark.parametrize("horizon", [1, 2, 3])
def test_extra_trees_real_recursive_predictions_use_only_synthetic_history(db, real_model, monkeypatch, horizon):
    disease = prediction_input(real_model, ["1-5 tuổi"]).disease_target.iloc[0]
    for period in pd.period_range("2025-01", "2025-05", freq="M"):
        for _ in range(3):
            db.add(PatientRecord(data_type="predict_current", check_in_date=period.to_timestamp(),
                                 month_age=71, disease_group=disease))
    db.commit()
    train = pd.DataFrame([dict(disease_group=disease, age_group="1-5 tuổi")])
    monkeypatch.setattr(forecast, "get_train_monthly_stats_df", lambda: train.copy())
    result = forecast.run_forecast(db, "2025-05", horizon)
    assert result["rows"] == horizon and len(result["forecast_periods"]) == horizon
    rows = db.scalars(select(ForecastResult)).all()
    assert len(rows) == horizon and all(r.predicted_cases >= 0 and r.age_group == "1-5 tuổi" for r in rows)


def test_extra_trees_identity_order_importance_and_legacy_backup(real_model):
    assert type(real_model.named_steps["model"]).__name__ == "ExtraTreesRegressor"
    assert list(real_model.feature_names_in_) == forecast.FEATURE_COLS
    importance = real_model.named_steps["model"].feature_importances_
    assert len(importance) == 244 and np.isfinite(importance).all()
    assert np.isclose(importance.sum(), 1)
    assert (forecast.APP_ROOT / "ml/seasonal_disease_forecast_model.pkl").is_file()


@pytest.mark.parametrize("endpoint", ["results", "group-summary"])
@pytest.mark.parametrize("account,status", [(None, 401), ("audit-staff", 403),
                                           ("audit-admin", 200), ("audit-granted", 200)])
def test_read_api_contract_and_forecast_permission(harness, endpoint, account, status):
    from app.models import UserPermission

    client, session, _ = harness
    session.add_all([
        UserPermission(user_id=3, permission_code="feature.forecast"),
        ForecastResult(forecast_period="2025-05", disease_group="Fixture", age_group="1-5 tuổi",
                       previous_cases=1, predicted_cases=2, trend="Tăng", risk_level="Thấp"),
    ])
    session.commit()  # harness uses SQLite memory, never the real database
    response = client.get(f"/api/forecast/{endpoint}", params={"forecast_period": "2025-05"},
                          headers=headers(account) if account else {})
    assert response.status_code == status, response.text
    if status == 200:
        row = response.json()[0]
        assert row["disease_group"] == "Fixture" and row["predicted_cases"] == 2
        if endpoint == "results":
            assert row["age_group"] == "1-5 tuổi"


def test_forecast_status_warns_about_low_latest_volume_without_shifting_period():
    from datetime import datetime

    from sqlalchemy import create_engine
    from sqlalchemy.orm import Session

    from app.models import MonthlyStatistic, PatientRecord
    from app.routers.forecast import _forecast_window, _source_coverage

    engine = create_engine("sqlite:///:memory:")
    for model in (MonthlyStatistic, PatientRecord):
        model.__table__.create(engine)
    with Session(engine) as db:
        db.add(PatientRecord(data_type="predict_current", check_in_date=datetime(2025, 4, 30),
            disease_group="Synthetic", age_group="Unknown", period="2025-04",
            year=2025, month=4, season="Spring"))
        db.add_all(MonthlyStatistic(data_type="predict_current", period=period,
            year=int(period[:4]), month=int(period[-2:]), case_count=count,
            season="Spring", disease_group="Synthetic", age_group="Unknown")
            for period, count in (("2024-12", 90), ("2025-01", 100), ("2025-02", 100),
                                  ("2025-03", 110), ("2025-04", 65)))
        db.commit()
        latest, next_period = _forecast_window(db)
        assert (latest, next_period) == ("2025-04", "2025-05")
        assert _source_coverage(db, latest) == {
            "source_missing_periods": [], "source_coverage_warning": True,
        }
        db.query(MonthlyStatistic).filter_by(period="2025-03").delete()
        db.commit()
        assert _source_coverage(db, latest) == {
            "source_missing_periods": ["2025-03"], "source_coverage_warning": False,
        }
