from collections import Counter

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool

from app.database import Base, get_db
from app.models import LoginSession, MonthlyStatistic, PatientRecord, User, UserPermission
from app.routers.analytics_exploration import router
from app.security import create_access_token


@pytest.fixture
def client():
    engine = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine, tables=[model.__table__ for model in
                            (User, UserPermission, LoginSession, MonthlyStatistic, PatientRecord)])
    with Session(engine) as db:
        db.add_all([User(id=1, username="admin", role="admin", is_active=True, password_hash="fixture"),
                    User(id=2, username="staff", role="staff", is_active=True, password_hash="fixture"),
                    UserPermission(user_id=2, permission_code="feature.monthly_disease")])
        for index in range(130):
            name = "Đặc biệt" if index == 120 else f"Group {index:03}"
            counts = 15 if index < 10 else 6
            db.add(MonthlyStatistic(data_type="predict_current", period="2025-03", year=2025, month=3,
                                    season="Mùa khô", disease_group=name, age_group="1-5 tuổi", case_count=counts))
            db.add(PatientRecord(data_type="predict_current", period="2025-03", year=2025, month=3,
                                 season="Mùa khô", disease_group=name, main_icd=f"A{index:03}", disease_name=name,
                                 month_age=index, age_group="1-5 tuổi", gender="Nữ", province_code="01"))
        db.add_all([
            PatientRecord(data_type="predict_current", main_icd="A120*", disease_name="Đặc biệt", period="2025-01", gender=None),
            PatientRecord(data_type="predict_current", main_icd="A120", disease_name="Tên khác", period="2025-01", gender="Nam"),
            PatientRecord(data_type="predict_current", main_icd=None, disease_name="Uncoded", period="2025-03"),
            PatientRecord(data_type="train_history", main_icd="Z999", disease_name="Training only", period="2025-03"),
        ])
        db.commit()
        app = FastAPI()
        app.include_router(router)
        app.dependency_overrides[get_db] = lambda: db
        with TestClient(app) as test:
            test.headers.update(auth("admin"))
            yield test
    engine.dispose()


def auth(name):
    return {"Authorization": "Bearer " + create_access_token({"sub": name})}


def read(client, route, **params):
    response = client.get("/api/analytics/explore/" + route, params=params)
    assert response.status_code == 200, response.text
    return response.json()


def test_group_search_follows_aggregation_and_keeps_scope_and_missing_month(client):
    params = {"period": "2025-03"}
    baseline = read(client, "groups/monthly", **params)
    result = read(client, "groups/monthly", **params, search="dac biet")
    assert result["scope_count"] == 130 and result["scope_cases"] == 870
    assert result["total"] == 1 and result["items"][0]["disease_group"] == "Đặc biệt"
    row = result["items"][0]
    assert row["case_count"] == 6 and row["share"] == round(600 / 870, 4)
    assert row["previous_cases"] is None and row["difference"] is None and row["change_percent"] is None
    assert row["entity"] not in [item["entity"] for item in baseline["items"][:10]]
    drill = read(client, "groups/monthly", **params, entity=row["entity"])
    assert drill["details"] == [{"period": "2025-02", "case_count": None, "observed": False},
                                {"period": "2025-03", "case_count": 6, "observed": True}]


def test_monthly_comparison_includes_groups_that_disappear_in_an_observed_month(client):
    db = client.app.dependency_overrides[get_db]()
    db.add(MonthlyStatistic(data_type="predict_current", period="2025-02", year=2025, month=2,
                            season="Mùa khô", disease_group="Previous only", age_group="1-5 tuổi", case_count=5))
    db.commit()
    params = {"period": "2025-03", "export_all": True}
    distribution = read(client, "groups/monthly", **params)
    comparison = read(client, "groups/monthly", **params, ranking="comparison")
    assert comparison["scope_cases"] == distribution["scope_cases"] == 870
    assert comparison["scope_count"] == distribution["scope_count"] + 1
    entity = "g:Previous only"
    assert not any(item["entity"] == entity for item in distribution["items"])
    row = next(item for item in comparison["items"] if item["entity"] == entity)
    assert (row["current_cases"], row["previous_cases"], row["change_percent"], row["share"]) == (0, 5, -100, 0)
    detail = read(client, "groups/monthly", period="2025-03", ranking="comparison", entity=entity)
    assert detail["items"] == [row]
    assert detail["details"] == [{"period": "2025-02", "case_count": 5, "observed": True},
                                 {"period": "2025-03", "case_count": 0, "observed": True}]
    only_previous = read(client, "groups/monthly", period="2025-03", ranking="comparison", groups=[entity])
    assert only_previous["scope_cases"] == 0 and only_previous["items"][0]["share"] is None
    missing_month = read(client, "groups/monthly", period="2025-04", ranking="comparison")
    assert missing_month["items"] == [] and missing_month["scope_cases"] == 0


@pytest.mark.parametrize("direction", ["asc", "desc"])
def test_paging_and_export_match_including_tied_counts(client, direction):
    query = dict(period="2025-03", direction=direction, limit=50)
    pages = [read(client, "groups/monthly", **query, offset=offset) for offset in (0, 50, 100)]
    export = read(client, "groups/monthly", **query, export_all=True)
    rows = [row for page in pages for row in page["items"]]
    assert rows == export["items"] and len(rows) == 130
    assert Counter(row["entity"] for row in rows).most_common(1)[0][1] == 1


def test_icd_alias_search_exact_drilldown_and_observed_zero(client):
    names = read(client, "icd/trend", search="DAC BIET")
    assert [row["icd_code"] for row in names["items"]] == ["A120", "A120*"]
    assert names["scope_count"] == 131 and names["scope_cases"] == 132
    assert names["items"][0]["disease_name"] is None  # two recorded names
    drill = read(client, "icd/trend", entity="A120*", from_period="2025-01", to_period="2025-03")
    assert drill["details"] == [{"period": "2025-01", "case_count": 1, "observed": True},
                                {"period": "2025-02", "case_count": None, "observed": False},
                                {"period": "2025-03", "case_count": 0, "observed": True}]
    assert read(client, "icd/trend", codes=["A120"], entity="A120*")["total"] == 0
    assert read(client, "icd/age", province="01", min_month_age=119, max_month_age=123,
                include_unknown_age=False, search="đặc biệt")["total"] == 1
    assert read(client, "icd/areas", search="invented code")["items"] == []


def test_permissions_and_invalid_queries(client):
    assert client.get("/api/analytics/explore/groups/monthly?period=2025-03", headers=auth("staff")).status_code == 200
    assert client.get("/api/analytics/explore/icd/monthly", headers=auth("staff")).status_code == 403
    assert client.get("/api/analytics/explore/groups/areas", headers=auth("staff")).status_code == 403
    assert client.get("/api/analytics/explore/icd/age?min_month_age=9&max_month_age=2").status_code == 422
    assert client.get("/api/analytics/explore/icd/trend?limit=25").status_code == 422


@pytest.mark.parametrize("route,params", [
    ("groups/gender", {"period": "2025-03"}),
    ("groups/age", {"period": "2025-03"}),
    ("groups/areas", {}),
    ("icd/trend", {"from_period": "2025-01", "to_period": "2025-03"}),
    ("icd/age", {}),
    ("icd/areas", {}),
])
def test_drilldown_preserves_filtered_list_denominator(client, route, params):
    result = read(client, route, **params)
    selected = result["items"][0]
    detail = read(client, route, **params, entity=selected["entity"])
    assert detail["scope_count"] == result["scope_count"] > 1
    assert detail["scope_cases"] == result["scope_cases"] > selected["case_count"]
    assert detail["items"] == [selected]
    assert sum(row["case_count"] or 0 for row in detail["details"]) == selected["case_count"]


def test_drilldown_requests_refresh_if_data_changes_between_queries(client, monkeypatch):
    from app.services import analytics_exploration_service as service

    original = service.group_counts

    def changed(db, view, filters, **kwargs):
        result = original(db, view, filters, **kwargs)
        if kwargs["entity"] is not None:
            result[0]["encounters"] += 1
        return result

    monkeypatch.setattr(service, "group_counts", changed)
    response = client.get("/api/analytics/explore/groups/age",
                          params={"period": "2025-03", "entity": "g:Group 000"})
    assert response.status_code == 409
    assert response.json()["detail"]["code"] == "ANALYTICS_SCOPE_CHANGED"
