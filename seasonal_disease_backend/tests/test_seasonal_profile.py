"""Season-only aggregates and API boundaries on synthetic SQLite data."""
from unittest.mock import Mock

import pytest
from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session

from app.database import engine as production_engine
from app.models import MonthlyStatistic, UserPermission
from app.services.seasonal_analytics_service import seasonal_profile
from app.services.data_processing_service import month_to_season_vn
from test_audit_analytics_boundaries import harness, headers


@pytest.fixture(autouse=True)
def forbid_real_database():
    def reject(*args, **kwargs):
        raise AssertionError("Real Graduation database access forbidden")
    event.listen(production_engine, "do_connect", reject)
    yield
    event.remove(production_engine, "do_connect", reject)


@pytest.fixture
def db():
    engine = create_engine("sqlite://")
    MonthlyStatistic.__table__.create(engine)
    with Session(engine) as session:
        yield session
    engine.dispose()


def add(db, group, year, month, age, count, data_type="predict_current"):
    db.add(MonthlyStatistic(data_type=data_type, period=f"{year}-{month:02d}", year=year,
        month=month, season=month_to_season_vn(month), disease_group=group, age_group=age, case_count=count))


def test_all_charts_reconcile_and_top_does_not_truncate_totals(db):
    add(db, "A", 2024, 1, "1-5 tuổi", 10)
    add(db, "A", 2024, 5, "Dưới 1 tuổi", 5)
    add(db, "B", 2025, 6, "Không rõ", 3)
    add(db, "Train only", 2025, 1, "1-5 tuổi", 999, "train_history")
    db.commit()
    p = seasonal_profile(db, limit=1)
    assert p["total_cases"] == 18 and p["observed_periods"] == 3
    assert all(sum(r["case_count"] for r in p[key]) == 18 for key in ["monthly", "seasons", "ages"])
    assert len(p["groups"]) == len(p["contrast"]) == 1
    assert p["groups"][0]["case_count"] == 15
    assert sum(row["share"] for row in p["seasons"]) == pytest.approx(100)
    assert any(row["age_group"] == "Không rõ" for row in p["ages"])


@pytest.mark.parametrize("season,expected", [("Mùa mưa", 8), ("Mùa khô", 10)])
def test_season_filter_applies_to_every_dataset(db, season, expected):
    add(db, "A", 2024, 1, "1-5 tuổi", 10)
    add(db, "A", 2024, 5, "1-5 tuổi", 8)
    db.commit()
    p = seasonal_profile(db, season)
    assert p["total_cases"] == expected
    assert all(sum(row["case_count"] for row in p[key]) == expected for key in ["monthly", "seasons", "ages", "groups"])
    assert {row["season"] for row in [*p["seasons"], *p["ages"], *p["peaks"]]} == {season}
    outside = "dry_season_cases" if season == "Mùa mưa" else "rainy_season_cases"
    assert p["contrast"][0][outside] is None  # Excluded, not a fabricated zero.


def test_observed_zero_sparse_group_and_missing_month_are_distinct(db):
    add(db, "A", 2024, 1, "1-5 tuổi", 100)
    add(db, "B", 2025, 1, "1-5 tuổi", 1)
    add(db, "A", 2024, 2, "1-5 tuổi", 60)
    add(db, "A", 2024, 3, "1-5 tuổi", 0)
    db.commit()
    p = seasonal_profile(db)
    a = next(row for row in p["peaks"] if row["disease_group"] == "A")
    assert a["peak_month"] == 2 and a["avg_cases"] == 60  # Jan average includes observed sparse zero.
    assert any(row["month"] == 3 and row["case_count"] == 0 for row in p["monthly"])
    assert not any(row["month"] == 4 for row in p["monthly"])


def test_empty_and_inconsistent_source_fail_honestly(db):
    p = seasonal_profile(db)
    assert p["total_cases"] == 0 and p["monthly"] == p["ages"] == []
    add(db, "A", 2024, 1, "1-5 tuổi", 1)
    db.flush()
    db.query(MonthlyStatistic).update({"season": "Mùa mưa"})
    db.commit()
    with pytest.raises(ValueError, match="chưa nhất quán"):
        seasonal_profile(db)


def test_read_is_bounded_and_never_commits_or_flushes(db, monkeypatch):
    monkeypatch.setattr(db, "commit", Mock(side_effect=AssertionError("commit")))
    monkeypatch.setattr(db, "flush", Mock(side_effect=AssertionError("flush")))
    statements = []
    def observe(conn, cursor, statement, params, context, many):
        statements.append(statement.lstrip().split()[0].upper())
    event.listen(db.bind, "before_cursor_execute", observe)
    try:
        assert seasonal_profile(db)["total_cases"] == 0
    finally:
        event.remove(db.bind, "before_cursor_execute", observe)
    assert statements == ["SELECT"]


@pytest.mark.parametrize("account,status", [(None, 401), ("audit-staff", 403), ("audit-granted", 200), ("audit-admin", 200)])
def test_endpoint_uses_only_seasonal_permission(harness, account, status):
    client, db, _ = harness
    db.add(UserPermission(user_id=3, permission_code="feature.seasonal"));db.commit()
    result = client.get("/api/dashboard/seasonal-profile", headers=headers(account) if account else {})
    assert result.status_code == status


@pytest.mark.parametrize("query", ["season=unknown", "limit=0", "limit=101"])
def test_invalid_filters_are_rejected(harness, query):
    assert harness[0].get('/api/dashboard/seasonal-profile?' + query, headers=headers()).status_code == 422
