"""Isolated fixtures: no catalogue table exists, so group mapping cannot leak in."""
from datetime import datetime, timedelta
from unittest.mock import Mock
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, select
from sqlalchemy.orm import Session
from sqlalchemy.pool import StaticPool
from app.database import Base, get_db
from app.models import PatientRecord as P, User, UserPermission, LoginSession
from app.security import create_access_token
from app.routers.disease_analytics import router

ROOT = "/api/analytics/diseases"
VIEWS = ("seasonal", "age", "monthly", "gender", "trend", "areas")


@pytest.fixture
def harness():
    engine = create_engine("sqlite://", poolclass=StaticPool, connect_args={"check_same_thread": False})
    Base.metadata.create_all(engine, tables=[model.__table__ for model in (User, UserPermission, LoginSession, P)])
    db = Session(engine)
    db.add_all([User(id=1,username="admin-fixture",password_hash="unused",role="admin",is_active=True),
        User(id=2,username="staff-fixture",password_hash="unused",role="staff",is_active=True),
        User(id=3,username="parent-fixture",password_hash="unused",role="parent",is_active=True),
        User(id=4,username="inactive-fixture",password_hash="unused",role="admin",is_active=False),
        LoginSession(id=1,user_id=1,last_seen_at=datetime(2020,1,1)),
        LoginSession(id=2,user_id=2,last_seen_at=datetime(2020,1,1))])
    fixture = [
        ("G01","Tên trùng","2025-01",12,"1-5 tuổi","Nam","01"),
        ("G01","Tên trùng","2025-03",None,None,None,None),
        ("G01*","Tên trùng","2025-01",0,"Dưới 1 tuổi","Nữ","02"),
        ("G01*","Tên trùng","2025-01",24,"1-5 tuổi","Nam","01"),
        ("G01*","Tên trùng","2024-05",36,"1-5 tuổi","Nữ","01"),
        ("A17.0†","Tên dagger","2025-03",48,"1-5 tuổi","Nam","01"),
        ("A91","Không rõ bệnh","2025-03",18,"1-5 tuổi","Nữ","02"),
        ("B02.2",None,"2025-03",18,"1-5 tuổi","Nữ","02"),
        ("Z22.7","Không rõ bệnh",None,None,None,None,None),
        ("Q31.5","Tên đã lưu Q31.5","2025-02",12,"1-5 tuổi","Nam","01"),
        ("C56","Tên đã lưu C56","2025-03",12,"1-5 tuổi","Nữ","01"),
        ("Q38.1","Tên đã lưu Q38.1","2025-03",12,"1-5 tuổi","Nam","01"),
    ]
    for code,name,period,age,group,gender,province in fixture:
        month=int(period[-2:]) if period else None
        db.add(P(data_type="predict_current",main_icd=code,disease_name=name,disease_group="DELIBERATELY INVALID GROUP",
            period=period,year=int(period[:4]) if period else None,month=month,
            season="Mùa mưa" if month and 5<=month<=11 else "Mùa khô" if month else None,
            month_age=age,age_group=group,gender=gender,province_code=province,province_name="Tỉnh "+province if province else None))
    db.add(P(data_type="train_history",main_icd="G01",disease_name="Unrelated training"))
    db.commit()
    app=FastAPI();app.include_router(router);app.dependency_overrides[get_db]=lambda:db
    def headers(user="admin-fixture",**claims):
        return {"Authorization":"Bearer "+create_access_token({"sub":user,**claims})}
    with TestClient(app) as client:
        yield client,db,headers
    db.close();engine.dispose()


def analyse(h, view="trend", **params):
    client,_,headers=h
    return client.get(f"{ROOT}/{view}",params=params or {"codes":["G01","G01*"]},headers=headers())


def test_search_full_symbols_duplicate_names_and_pagination(harness):
    c,_,headers=harness
    r=c.get(ROOT,params={"search":"G01","limit":1},headers=headers()).json()
    assert r["total"]==2 and len(r["items"])==1 and r["items"][0]["icd_code"]=="G01*"
    r=c.get(ROOT,params={"search":"G01","offset":1,"limit":1},headers=headers()).json()
    assert r["items"][0]["icd_code"]=="G01" and r["items"][0]["encounters"]==2
    for term,code in [("g01*","G01*"),("†","A17.0†"),("A91","A91")]:
        rows=c.get(ROOT,params={"search":" "+term+" "},headers=headers()).json()["items"]
        assert [r["icd_code"] for r in rows]==[code]
    assert c.get(ROOT,params={"search":"Tên trùng"},headers=headers()).json()["total"]==2
    for term in ("%","_","[","' OR 1=1 --"):
        assert c.get(ROOT,params={"search":term},headers=headers()).json()["items"]==[]


@pytest.mark.parametrize("view",VIEWS)
def test_each_view_counts_same_exact_codes_and_unknown_dimensions(harness,view):
    response=analyse(harness,view,codes=["G01","G01*","A17.0†","A91","Z22.7"])
    assert response.status_code==200,response.text
    r=response.json();expected={"G01":2,"G01*":3,"A17.0†":1,"A91":1,"Z22.7":1}
    assert {d["icd_code"]:d["encounters"] for d in r["diseases"]}==expected
    assert r["total_encounters"]==8==sum(row["encounters"] for row in r["rows"])
    for code,count in expected.items():assert sum(row["encounters"] for row in r["rows"] if row["icd_code"]==code)==count
    assert any(row["category"] is None for row in r["rows"])
    first=r["diseases"][0]
    assert first["missing_month_age"]==first["missing_gender"]==first["missing_province"]==1
    assert "disease_group" not in str(r) and "patient_id" not in str(r)


@pytest.mark.parametrize("code",["A91","B02.2","Z22.7","Q31.5","C56","Q38.1"])
def test_codes_with_no_or_wrong_catalogue_mapping_are_still_counted(harness,code):
    r=analyse(harness,codes=[code]);assert r.status_code==200 and r.json()["total_encounters"]==1


def test_observed_names_not_catalogue_names_and_no_arbitrary_name_choice(harness):
    c,db,headers=harness
    assert analyse(harness,codes=["A91"]).json()["diseases"][0]["name_status"]=="MISSING"
    db.add(P(data_type="predict_current",main_icd="G01",disease_name="Different recorded label"));db.commit()
    row=next(r for r in c.get(ROOT,params={"search":"G01"},headers=headers()).json()["items"] if r["icd_code"]=="G01")
    assert row["name_status"]=="VARIES" and row["disease_name"] is None and row["encounters"]==3
    # Searching either name returns the whole code count, not just matching-name encounters.
    row=c.get(ROOT,params={"search":"Different recorded label"},headers=headers()).json()["items"][0]
    assert row["encounters"]==3


def test_catalogue_search_paginates_codes_but_counts_all_their_name_variants(harness):
    client, db, headers = harness
    for code, name in [("X77", "Rare needle"), *[("X77", "Other recorded name")] * 9,
                       ("X77*", "Rare needle"), ("X77†", "Rare needle")]:
        db.add(P(data_type="predict_current", main_icd=code, disease_name=name))
    db.add(P(data_type="train_history", main_icd="X77", disease_name="Rare needle"))
    db.commit()
    first = client.get(ROOT, params={"search": "needle", "limit": 1}, headers=headers()).json()
    assert first["total"] == 3
    assert first["items"][0] == {"icd_code": "X77", "encounters": 10,
        "name_variants": 2, "disease_name": None, "name_status": "VARIES"}
    remaining = [client.get(ROOT, params={"search": "needle", "offset": i, "limit": 1},
        headers=headers()).json()["items"][0] for i in [1, 2]]
    assert [r["icd_code"] for r in remaining] == ["X77*", "X77†"]
    assert all(r["encounters"] == 1 and r["name_variants"] == 1 for r in remaining)
    assert client.get(ROOT, params={"search": "needle", "offset": 3}, headers=headers()).json()["items"] == []


def test_catalogue_page_metadata_handles_null_blank_and_missing_names(harness):
    client, db, headers = harness
    for code, name in [("X80", None), ("X80", "   "), ("X81", "Không rõ bệnh"),
                       ("X82", " Stable name "), ("X82", "Stable name")]:
        db.add(P(data_type="predict_current", main_icd=code, disease_name=name))
    db.commit()
    rows = client.get(ROOT, params={"search": "X8", "limit": 100}, headers=headers()).json()["items"]
    values = {r["icd_code"]: r for r in rows}
    assert values["X80"]["name_status"] == "MISSING" and values["X80"]["name_variants"] == 0
    assert values["X81"]["disease_name"] is None
    assert values["X82"]["disease_name"] == "Stable name" and values["X82"]["name_variants"] == 1


@pytest.mark.parametrize("term", ["%", "_", "[", "!"])
def test_catalogue_literal_search_still_includes_nonmatching_rows_of_selected_code(harness, term):
    client, db, headers = harness
    for name in ["Literal 100%_ [case]!", "Another variant"]:
        db.add(P(data_type="predict_current", main_icd="X90", disease_name=name))
    db.commit()
    r = client.get(ROOT, params={"search": term}, headers=headers()).json()
    assert r["total"] == 1 and r["items"][0]["icd_code"] == "X90"
    assert r["items"][0]["encounters"] == 2 and r["items"][0]["name_variants"] == 2


@pytest.mark.parametrize("view",VIEWS)
def test_all_filters_apply_equally_to_summary_chart_and_table(harness,view):
    r=analyse(harness,view,codes=["G01","G01*"],from_period="2025-01",to_period="2025-01",
        year=2025,season="Mùa khô",gender="Nam",province="01",min_month_age=12,max_month_age=24).json()
    assert r["total_encounters"]==2==sum(row["encounters"] for row in r["rows"])
    assert all(d["encounters"]==1 for d in r["diseases"])


def test_missing_ages_are_included_until_explicitly_excluded(harness):
    included=analyse(harness,"age",codes=["G01"],min_month_age=0,max_month_age=12).json()
    assert included["total_encounters"]==2 and included["diseases"][0]["missing_month_age"]==1
    excluded=analyse(harness,"age",codes=["G01"],min_month_age=0,max_month_age=12,include_unknown_age=False).json()
    assert excluded["total_encounters"]==1 and excluded["diseases"][0]["missing_month_age"]==0
    assert analyse(harness,"areas",codes=["G01"],unknown_province=True).json()["total_encounters"]==1


def test_observed_periods_distinguish_zero_from_missing_and_no_data(harness):
    r=analyse(harness,codes=["G01"]).json()
    assert "2025-02" in r["observed_periods"] and not any(row["category"]=="2025-02" for row in r["rows"])
    assert "2024-06" not in r["observed_periods"]
    r=analyse(harness,codes=["G01"],from_period="2030-01").json()
    assert r["total_encounters"]==0 and r["rows"]==[] and r["observed_periods"]==[]


@pytest.mark.parametrize("params",[
    {"codes":["G01"]*6},{"codes":["G01","G01"]},{"codes":[" G01"]},{"codes":["X"*51]},
    {"codes":["G01"],"from_period":"2025-13"},{"codes":["G01"],"from_period":"2025-03","to_period":"2024-01"},
    {"codes":["G01"],"min_month_age":12,"max_month_age":0},{"codes":["G01"],"min_month_age":-1},
    {"codes":["G01"],"unknown_province":True,"province":"01"},
])
def test_invalid_query(harness,params):assert analyse(harness,**params).status_code==422


def test_catalogue_limits_unknown_code_and_permission(harness):
    c,db,headers=harness
    assert c.get(ROOT).status_code==401
    assert c.get(ROOT,headers=headers("parent-fixture")).status_code==403
    assert c.get(ROOT,headers=headers("inactive-fixture")).status_code==401
    assert c.get(ROOT,headers=headers("staff-fixture",role="admin")).status_code==403
    db.add(UserPermission(user_id=2,permission_code="feature.disease_analytics"));db.commit()
    assert c.get(ROOT,headers=headers("staff-fixture")).status_code==200
    assert c.get(ROOT,params={"limit":101},headers=headers()).status_code==422
    assert analyse(harness,codes=["not-an-observed-code"]).status_code==404
    assert c.get(ROOT,headers={"Authorization":"Bearer invalid"}).status_code==401
    expired=create_access_token({"sub":"admin-fixture"},timedelta(seconds=-1))
    assert c.get(ROOT,headers={"Authorization":"Bearer "+expired}).status_code==401


@pytest.mark.parametrize("sid",[999,2])
def test_missing_or_wrong_owner_session_denied(harness,sid):
    c,_,headers=harness
    assert c.get(ROOT,headers=headers(sid=sid)).status_code==401


def test_revoked_session_denied(harness):
    c,db,headers=harness
    db.get(LoginSession,1).revoked_at=datetime.utcnow();db.commit()
    assert c.get(ROOT,headers=headers(sid=1)).status_code==401


def test_end_to_end_read_only_including_sid_pending_state_and_no_catalogue(harness,monkeypatch):
    c,db,headers=harness
    session=db.get(LoginSession,1);before=session.last_seen_at
    pending=User(username="pending",password_hash="unused",role="staff",is_active=True);db.add(pending)
    flush=Mock(side_effect=AssertionError("flush forbidden"));commit=Mock(side_effect=AssertionError("commit forbidden"))
    monkeypatch.setattr(db,"flush",flush);monkeypatch.setattr(db,"commit",commit)
    def query_guard(conn,cursor,statement,params,context,many):
        assert statement.lstrip().upper().startswith("SELECT")
        assert "disease_codes" not in statement and "monthly_statistics" not in statement
    event.listen(db.get_bind(),"before_cursor_execute",query_guard)
    try:
        for suffix in ("","/options",*(f"/{view}?codes=G01&codes=G01%2A" for view in VIEWS),*(f"/{view}" for view in VIEWS)):
            response=c.get(ROOT+suffix,headers=headers(sid=1));assert response.status_code==200,response.text
        assert not flush.called and not commit.called and pending.id is None and session.last_seen_at==before
    finally:event.remove(db.get_bind(),"before_cursor_execute",query_guard)


@pytest.mark.parametrize("view", VIEWS)
def test_overview_ranks_same_top_five_from_main_icd_and_keeps_scope_total(harness, view):
    client, _, headers = harness
    response = client.get(f"{ROOT}/{view}", headers=headers())
    assert response.status_code == 200, response.text
    result = response.json()
    assert result["mode"] == "overview"
    assert [d["icd_code"] for d in result["diseases"]] == ["G01*", "G01", "A17.0†", "A91", "B02.2"]
    assert result["total_encounters"] == 8
    assert result["scope_summary"] == {"total_encounters": 12, "disease_count": 9, "missing_icd_encounters": 0}
    assert sum(row["encounters"] for row in result["rows"]) == 8


def test_overview_ranks_with_all_filters_and_changes_after_new_data(harness):
    client, db, headers = harness
    params = {"year": 2025, "gender": "Nam", "min_month_age": 12, "include_unknown_age": False}
    first = client.get(f"{ROOT}/age", params=params, headers=headers()).json()
    assert first["scope_summary"]["total_encounters"] == 5
    assert first["diseases"][0]["icd_code"] == "A17.0†"
    for _ in range(3):
        db.add(P(data_type="predict_current", main_icd="X01*", disease_name="New", year=2025, gender="Nam", month_age=12, age_group="1-5 tuổi"))
    db.commit()
    second = client.get(f"{ROOT}/age", params=params, headers=headers()).json()
    assert second["scope_summary"]["total_encounters"] == 8
    assert second["diseases"][0]["icd_code"] == "X01*"
    assert second["total_encounters"] == sum(row["encounters"] for row in second["rows"])


@pytest.mark.parametrize("view", VIEWS)
def test_overview_applies_requested_limit_after_combined_filters(harness, view):
    client, db, headers = harness
    for code in range(11):
        db.add(P(data_type="predict_current", main_icd=f"X{code:02}", year=2031, period="2031-05",
                 season="Mùa mưa", gender="Nam", month_age=0, province_code="79"))
    db.add(P(data_type="predict_current", main_icd="A00", year=2031, period="2031-05",
             season="Mùa mưa", gender="Nam", month_age=None, province_code="79"))
    db.commit()
    filters = dict(year=2031, season="Mùa mưa", gender="Nam", min_month_age=0, max_month_age=12,
                   include_unknown_age=False, province="79", from_period="2031-05", to_period="2031-05")
    for limit in (5, 8, 10):
        response = client.get(f"{ROOT}/{view}", params={**filters, "limit": limit}, headers=headers())
        assert response.status_code == 200, response.text
        result = response.json()
        assert result["top_limit"] == limit
        assert [d["icd_code"] for d in result["diseases"]] == [f"X{code:02}" for code in range(limit)]
        assert result["scope_summary"]["total_encounters"] == 11
        assert result["total_encounters"] == sum(row["encounters"] for row in result["rows"]) == limit
    manual = client.get(f"{ROOT}/{view}", params={**filters, "limit": 10, "codes": ["X10", "X00"]}, headers=headers()).json()
    assert [d["icd_code"] for d in manual["diseases"]] == ["X10", "X00"]
    assert manual["top_limit"] is None
    assert client.get(f"{ROOT}/{view}", params={"limit": 6}, headers=headers()).status_code == 422


def test_overview_fewer_codes_missing_icd_empty_scope_and_selected_mode(harness):
    client, db, headers = harness
    db.add(P(data_type="predict_current", main_icd=None, year=2024, month=5, period="2024-05"))
    db.commit()
    r = client.get(f"{ROOT}/monthly", params={"year": 2024}, headers=headers()).json()
    assert r["scope_summary"] == {"total_encounters": 2, "disease_count": 1, "missing_icd_encounters": 1}
    assert len(r["diseases"]) == 1 and r["total_encounters"] == 1
    empty = client.get(f"{ROOT}/areas", params={"year": 2030}, headers=headers()).json()
    assert empty["diseases"] == [] and empty["rows"] == [] and empty["total_encounters"] == 0
    assert empty["scope_summary"]["total_encounters"] == 0
    selected = client.get(f"{ROOT}/age", params={"codes": ["G01", "G01*"]}, headers=headers()).json()
    assert selected["mode"] == "selected" and selected["scope_summary"] is None
    assert [d["icd_code"] for d in selected["diseases"]] == ["G01", "G01*"]


def test_analysis_name_reduction_preserves_blank_null_duplicate_and_distinct_labels(harness):
    client, db, headers = harness
    for code, name in [("X80",None),("X80"," "),("X81",None),("X81"," Stable "),
                       ("X81","Stable"),("X82","First"),("X82","Second"),("X82","First")]:
        db.add(P(data_type="predict_current",main_icd=code,disease_name=name))
    db.commit()
    result = client.get(f"{ROOT}/age", params={"codes":["X80","X81","X82"]}, headers=headers()).json()
    rows = {row["icd_code"]:row for row in result["diseases"]}
    assert rows["X80"]["name_status"] == "MISSING" and rows["X80"]["name_variants"] == 0
    assert rows["X81"]["disease_name"] == "Stable" and rows["X81"]["name_variants"] == 1
    assert rows["X82"]["disease_name"] is None and rows["X82"]["name_variants"] == 2
    assert result["total_encounters"] == 8


def test_overview_with_only_missing_codes_retains_scope_encounters(harness):
    client, db, headers = harness
    db.add(P(data_type="predict_current", main_icd=None, year=2031, period="2031-01"))
    db.commit()
    result = client.get(f"{ROOT}/age", params={"year":2031}, headers=headers()).json()
    assert result["scope_summary"] == {"total_encounters":1,"disease_count":0,"missing_icd_encounters":1}
    assert result["total_encounters"] == 0 and result["diseases"] == [] and result["rows"] == []


def test_overview_missing_code_buckets_never_displace_valid_top_five(harness):
    client, db, headers = harness
    for code in [None, ""]:
        for _ in range(10):
            db.add(P(data_type="predict_current", main_icd=code))
    db.commit()
    result = client.get(f"{ROOT}/age", headers=headers()).json()
    assert [d["icd_code"] for d in result["diseases"]] == ["G01*", "G01", "A17.0†", "A91", "B02.2"]
    assert result["scope_summary"] == {"total_encounters": 32, "disease_count": 9, "missing_icd_encounters": 20}
    assert result["total_encounters"] == 8


def test_options_dimensions_remain_independent_sorted_and_exclude_nulls(harness):
    client, db, headers = harness
    db.add_all([
        P(data_type="predict_current", year=2023, season=None, gender="Nam"),
        P(data_type="predict_current", year=None, season="Mùa khô", gender="Nữ"),
        P(data_type="predict_current", year=None, season=None, gender=None),
        P(data_type="train_history", year=2099, season="Not observed", gender="Not observed"),
    ])
    db.commit()
    result = client.get(f"{ROOT}/options", headers=headers()).json()
    assert result["years"] == [2023, 2024, 2025]
    assert result["seasons"] == ["Mùa khô", "Mùa mưa"]
    assert result["genders"] == ["Nam", "Nữ"]
    assert result["first_period"] == "2024-05" and result["last_period"] == "2025-03"
