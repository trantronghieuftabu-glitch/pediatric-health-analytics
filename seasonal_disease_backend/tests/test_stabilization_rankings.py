"""Deterministic analytics ordering; fixtures never connect to production SQL."""
import json
import os
import subprocess
import sys

import pytest
from app.models import MonthlyStatistic, PatientRecord
from test_audit_analytics_boundaries import harness, headers


TIE_REPRODUCTION = r'''
import json
from sqlalchemy import create_engine, event
from sqlalchemy.orm import Session
from app.database import engine as production
from app.models import MonthlyStatistic
from app.routers.dashboard import monthly_comparison
@event.listens_for(production,"do_connect")
def forbidden(*args,**kwargs): raise AssertionError("Real DB forbidden")
engine=create_engine("sqlite://")
MonthlyStatistic.__table__.create(engine)
with Session(engine) as db:
    for group in ["Winner",*[f"Group {i:02d}" for i in range(55)]]:
        for month,count in [(3,1),(4,10 if group=="Winner" else 3)]:
            db.add(MonthlyStatistic(data_type="predict_current",period=f"2025-{month:02d}",
                year=2025,month=month,season="Mùa khô",disease_group=group,age_group="Fixture",case_count=count))
    db.commit()
    result=monthly_comparison(period="2025-04",limit=50,db=db,current_user=None)
    print(json.dumps(result,ensure_ascii=True))
engine.dispose()
'''


def test_monthly_comparison_top50_is_stable_across_process_hash_seeds():
    expected = ["Winner", *[f"Group {i:02d}" for i in range(49)]]
    for seed in ("0", "1", "21"):
        run = subprocess.run([sys.executable, "-B", "-c", TIE_REPRODUCTION],
            env={**os.environ, "PYTHONHASHSEED": seed}, capture_output=True, text=True, check=True)
        rows = json.loads(run.stdout)
        assert [row["disease_group"] for row in rows] == expected, f"hash seed={seed}"
        assert rows[0]["current_cases"] == 10 and rows[0]["previous_cases"] == 1
        assert all(row["current_cases"] == 3 and row["previous_cases"] == 1 for row in rows[1:])


@pytest.mark.parametrize("path,params", [
    ("/api/dashboard/top-disease-groups", {}),
    ("/api/dashboard/top-disease-groups-by-month", {"period":"2025-04"}),
    ("/api/dashboard/disease-percentage-by-month", {"period":"2025-04"}),
    ("/api/dashboard/seasonal-summary", {"season":"Mùa khô"}),
    ("/api/dashboard/disease-by-age-range", {}),
    ("/api/dashboard/disease-by-gender", {}),
    ("/api/dashboard/disease-season-comparison", {}),
    ("/api/areas/disease-summary", {}),
    ("/api/areas/local-risks", {}),
])
def test_group_rank_ties_keep_counts_and_use_group_name(harness, path, params):
    client, db, _ = harness
    for group in ("Group B", "Group A"):
        db.add(MonthlyStatistic(data_type="predict_current",period="2025-04",year=2025,month=4,
            disease_group=group,age_group="Fixture",season="Mùa khô",case_count=3))
        for _ in range(3):
            db.add(PatientRecord(data_type="predict_current",period="2025-04",year=2025,month=4,
                disease_group=group,month_age=12,gender="Nam"))
    db.commit()
    response = client.get(path, params={**params, "limit":2}, headers=headers())
    assert response.status_code == 200, response.text
    rows = response.json()
    assert [row["disease_group"] for row in rows] == ["Group A", "Group B"]
    assert all(next(row[key] for key in ("case_count","total_cases","recent_cases") if key in row) == 3 for row in rows)


def test_empty_monthly_comparison_keeps_empty_response(harness):
    response = harness[0].get("/api/dashboard/monthly-comparison",params={"period":"2099-12"},headers=headers())
    assert response.status_code == 200 and response.json() == []


def test_monthly_comparison_can_use_current_ranking_and_report_a_missing_previous_period(harness):
    client, db, _ = harness
    for month, group, count in [(2, "Large change", 100), (3, "Large change", 1), (3, "Current leader", 30),
                                (5, "Current leader", 15)]:
        db.add(MonthlyStatistic(data_type="predict_current", period=f"2027-{month:02}", year=2027, month=month,
                                season="Mùa khô", disease_group=group, age_group="Fixture", case_count=count))
    db.commit()
    path = "/api/dashboard/monthly-comparison"
    params = {"period": "2027-03", "limit": 1}
    assert client.get(path, params=params, headers=headers()).json()[0]["disease_group"] == "Large change"
    current = client.get(path, params={**params, "rank_by": "current"}, headers=headers()).json()[0]
    assert (current["disease_group"], current["current_cases"], current["previous_cases"]) == ("Current leader", 30, 0)
    missing = client.get(path, params={**params, "rank_by": "current", "period": "2027-05"}, headers=headers()).json()[0]
    assert missing["previous_cases"] is None and missing["change_percent"] is None


def test_disease_trend_ranks_inside_the_selected_period_and_preserves_all_matching_months(harness):
    client, db, _ = harness
    for month, group, count in [(1, "Outside leader", 90), (3, "Outside leader", 3),
                                (3, "Scoped leader", 8), (5, "Scoped leader", 2)]:
        db.add(MonthlyStatistic(data_type="predict_current", period=f"2027-{month:02}", year=2027, month=month,
                                season="Mùa khô", disease_group=group, age_group="Fixture", case_count=count))
    db.commit()
    path = "/api/dashboard/disease-trend"
    params = {"start_period": "2027-03", "end_period": "2027-05", "limit": 1}
    ranked = client.get(path, params=params, headers=headers()).json()
    assert ranked == [
        {"period": "2027-03", "disease_group": "Scoped leader", "case_count": 8},
        {"period": "2027-05", "disease_group": "Scoped leader", "case_count": 2},
    ]
    manual = client.get(path, params={**params, "disease_group": "Outside leader"}, headers=headers()).json()
    assert manual == [{"period": "2027-03", "disease_group": "Outside leader", "case_count": 3}]
