"""F01-F03 regressions; all accounts and data live in an isolated SQLite DB."""
from unittest.mock import Mock

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.models import (
    AreaDistrict, AreaProvince, AreaWard, DiseaseKnowledge, ForecastResult,
    LoginSession, MonthlyStatistic, PatientRecord, User, UserPermission,
)
from app.routers import areas, dashboard, disease_analytics, forecast, reports
from app.security import create_access_token


@pytest.fixture
def harness(monkeypatch):
    engine = create_engine("sqlite://", poolclass=StaticPool,
                           connect_args={"check_same_thread": False})
    models = (User, UserPermission, LoginSession, PatientRecord, MonthlyStatistic,
              ForecastResult, DiseaseKnowledge, AreaProvince, AreaDistrict, AreaWard)
    Base.metadata.create_all(engine, tables=[m.__table__ for m in models])
    with Session(engine) as db:
        db.add_all([
            User(id=1, username="audit-admin", password_hash="unused", role="admin", is_active=True),
            User(id=2, username="audit-staff", password_hash="unused", role="staff", is_active=True),
            User(id=3, username="audit-granted", password_hash="unused", role="staff", is_active=True),
            UserPermission(user_id=3, permission_code="feature.areas"),
            AreaProvince(code="01", name="Fixture province", is_active=True),
            PatientRecord(data_type="predict_current", disease_group="Fixture disease",
                          period="2025-04", year=2025, month=4, province_code="01"),
            DiseaseKnowledge(disease_group="Fixture disease", title="Fixture disease",
                             prevention="Fixture guidance"),
        ])
        db.commit()
        app = FastAPI()
        for module in (areas, dashboard, disease_analytics, reports, forecast):
            app.include_router(module.router)
        app.dependency_overrides[get_db] = lambda: db
        # Validation tests must never invoke the real Forecast model/write path.
        run = Mock(return_value={"fixture": True})
        monkeypatch.setattr(forecast, "run_forecast", run)
        with TestClient(app, raise_server_exceptions=False) as client:
            yield client, db, run
    engine.dispose()


def headers(username="audit-admin"):
    return {"Authorization": "Bearer " + create_access_token({"sub": username})}


@pytest.mark.parametrize("endpoint", ["local-risks", "recommendations"])
@pytest.mark.parametrize("account,status", [(None, 401), ("audit-staff", 403),
    ("audit-granted", 200), ("audit-admin", 200)])
def test_area_access_boundary_and_payload(harness, endpoint, account, status):
    client, _, _ = harness
    response = client.get("/api/areas/" + endpoint, params={"province_code": "01"},
                          headers=headers(account) if account else {})
    assert response.status_code == status, response.text
    if status == 200:
        payload = response.json()
        risks = payload if endpoint == "local-risks" else payload["top_risks"]
        assert risks[0]["disease_group"] == "Fixture disease"
        assert risks[0]["recent_cases"] == 1
        assert risks[0]["period_from"] == risks[0]["period_to"] == "2025-04"
        if endpoint == "recommendations":
            assert payload["area"]["province"]["code"] == "01"
            assert payload["recommendations"] == ["Fixture disease: Fixture guidance"]


def add_month(db, group, year, month, *age_counts, data_type="predict_current"):
    for i, count in enumerate(age_counts):
        db.add(MonthlyStatistic(data_type=data_type, disease_group=group,
            period=f"{year:04d}-{month:02d}", year=year, month=month,
            season="Fixture season", age_group=f"Age {i}", case_count=count))
    db.commit()


def peaks(harness):
    response = harness[0].get("/api/dashboard/seasonal-peak", headers=headers())
    assert response.status_code == 200, response.text
    return {item["disease_group"]: item for item in response.json()}


def test_peak_sums_age_groups_before_averaging_years(harness):
    db = harness[1]
    add_month(db, "A", 2024, 1, 30, 30)
    add_month(db, "A", 2025, 1, 40, 21)
    add_month(db, "A", 2024, 2, 50)
    add_month(db, "A", 2025, 2, 50)
    add_month(db, "A", 2025, 3, 9999, data_type="train_history")
    result = peaks(harness)["A"]
    assert result == {"disease_group": "A", "peak_month": 1,
                      "avg_cases": 60.5, "season": "Mùa khô"}


def test_peak_zero_in_observed_period_but_not_in_unobserved_period(harness):
    db = harness[1]
    add_month(db, "A", 2024, 1, 100)
    add_month(db, "A", 2024, 2, 60)
    # Jan 2025 is observed in this import, but A has no encounters that month.
    add_month(db, "Coverage", 2025, 1, 1)
    add_month(db, "A", 2025, 2, 60)
    # No 2023, Mar or Feb 2026 observations: do not invent zero periods.
    result = peaks(harness)["A"]
    assert result["peak_month"] == 2 and result["avg_cases"] == 60


def test_peak_explicit_zero_counts_in_average(harness):
    db = harness[1]
    add_month(db, "A", 2024, 1, 100)
    add_month(db, "A", 2025, 1, 0)
    add_month(db, "A", 2024, 2, 60)
    add_month(db, "A", 2025, 2, 60)
    assert peaks(harness)["A"]["peak_month"] == 2


def test_peak_ties_choose_earliest_observed_month_and_stable_group_order(harness):
    db = harness[1]
    for group in ("B", "A"):
        add_month(db, group, 2025, 8, 10)
        add_month(db, group, 2025, 2, 10)
    response = harness[0].get("/api/dashboard/seasonal-peak", headers=headers()).json()
    assert [(r["disease_group"], r["peak_month"]) for r in response] == [("A", 2), ("B", 2)]


def test_peak_empty_database(harness):
    assert peaks(harness) == {}


# All monthly query parameters, including optional range bounds and Forecast
# read selectors; existing specific-disease validation is covered here too.
PERIOD_QUERIES = [
    ("/api/dashboard/" + path, "period", {}) for path in (
        "top-disease-groups-by-month", "disease-percentage-by-month", "monthly-comparison",
        "cases-by-age-range", "disease-by-age-range", "cases-by-gender",
        "disease-by-gender", "summary-card")
] + [
    ("/api/dashboard/disease-trend", parameter, {"disease_group": "Fixture disease"})
    for parameter in ("start_period", "end_period")
] + [
    ("/api/reports/by-age-months", parameter, {}) for parameter in ("period_from", "period_to")
] + [
    ("/api/forecast/" + path, "forecast_period", {}) for path in ("results", "group-summary", "accuracy")
] + [
    ("/api/analytics/diseases/seasonal", parameter, {}) for parameter in ("from_period", "to_period")
]


@pytest.mark.parametrize("path,parameter,extra", PERIOD_QUERIES)
@pytest.mark.parametrize("bad", ["not-a-period", "2025-00", "2025-13", "", "2025-1", "2025-04-01", "2025-04\n"])
def test_invalid_month_query_is_422(harness, path, parameter, extra, bad):
    response = harness[0].get(path, params={**extra, parameter: bad}, headers=headers())
    assert response.status_code == 422, (path, parameter, bad, response.text)
    assert any(error["loc"][-1] == parameter for error in response.json()["detail"])


@pytest.mark.parametrize("bad", ["not-a-period", "2025-00", "2025-13", ""])
def test_invalid_forecast_run_period_never_invokes_model(harness, bad):
    client, _, run = harness
    response = client.post("/api/forecast/run", params={"last_completed_period": bad}, headers=headers())
    assert response.status_code == 422, response.text
    run.assert_not_called()


def test_valid_periods_and_optional_defaults_preserve_responses(harness):
    client, db, _ = harness
    add_month(db, "Fixture disease", 2025, 3, 4)
    add_month(db, "Fixture disease", 2025, 4, 3, 5)
    for path, parameter, extra in PERIOD_QUERIES:
        response = client.get(path, params={**extra, parameter: "2025-04"}, headers=headers())
        # Forecast accuracy has no saved results in this fixture; valid 404.
        assert response.status_code in (200, 404), (path, response.text)
    summary = client.get("/api/dashboard/summary-card", params={"period": "2025-04"}, headers=headers()).json()
    assert summary["total_cases"] == 8 and summary["previous_month_cases"] == 4
    for path in ("cases-by-age-range", "disease-by-age-range", "cases-by-gender", "disease-by-gender"):
        assert client.get("/api/dashboard/" + path, headers=headers()).status_code == 200
    assert client.get("/api/areas/provinces").status_code == 200


@pytest.mark.parametrize("value", [None, "auto", "2025-04"])
def test_forecast_auto_and_valid_period_contract_unchanged(harness, value):
    client, _, run = harness
    response = client.post("/api/forecast/run", params={} if value is None else {"last_completed_period": value}, headers=headers())
    assert response.status_code == 200, response.text
    assert run.call_args.kwargs["last_completed_period"] == (value or "auto")
