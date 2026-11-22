"""5D authenticated real-model preview against isolated policy/auth databases."""
from dataclasses import replace
from datetime import datetime, timedelta
import math
from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient
import numpy as np
import pandas as pd
import pytest
from sqlalchemy import select
from sqlalchemy.orm import Session

from app import config
from app.database import get_db
from app.models import LoginSession, User, UserPermission
from app.routers import weather_ai_count_preview as routes, public, weather_ai_parent_policies
from app.security import create_access_token
from app.services.weather_ai_count_catalog import load_count_policy_catalog
from app.services.weather_ai_count_preview_service import CountPreviewError, WeatherAICountPreviewService, get_preview_count_service
from app.services.weather_ai_parent_policy_service import PolicyStorageError, WeatherAIParentPolicyService
from app.weather_ai_count_preview_schemas import CountPreviewRequest
from test_weather_ai_parent_policy import db, catalog, payload, strict_read_only  # noqa: F401
from test_parent_trusted_reference_curation_service import offline_and_no_generation  # noqa: F401

BASE='/api/weather-ai/count'
ROOT=Path(__file__).resolve().parents[2]


@pytest.fixture(scope='module')
def count():
    value=get_preview_count_service()
    value.bundle.load()
    return value


@pytest.fixture(scope='module')
def request_data():
    daily=pd.read_csv(ROOT/'weather_disease_ai_count_v2/data/interim/daily_weather.csv.gz')
    rows=daily[(daily.date >= '2024-02-23') & (daily.date <= '2024-02-29')].to_dict('records')
    return dict(age_group='Dưới 1 tuổi',gender='Nam',top_k=5,preview_mode='ALL_MODELS',weather_input='LOCAL_DAILY',anchor_date='2024-02-29',daily_weather=rows,weather_context_source='observed_historical',current_day_complete=True)


@pytest.fixture
def service(db,catalog,count):
    return WeatherAICountPreviewService(count,WeatherAIParentPolicyService(db,catalog))


@pytest.fixture
def client(db,monkeypatch):
    db.add(UserPermission(user_id=4,permission_code='feature.weather_risk'))
    db.add(User(id=6,username='parent',password_hash='unused',role='parent',is_active=True))
    db.add(UserPermission(user_id=6,permission_code='feature.weather_risk'));db.commit()
    # Official Admin/Staff access must work even with the obsolete flag false.
    monkeypatch.setattr(config,'WEATHER_AI_COUNT_V2_PREVIEW_ENABLED',False)
    app=FastAPI();app.include_router(routes.router);app.include_router(public.router);app.include_router(weather_ai_parent_policies.router)
    app.dependency_overrides[get_db]=lambda:db
    with TestClient(app) as client: yield client


def auth(user='authorized',**claims):
    return {'Authorization':'Bearer '+create_access_token({'sub':user,**claims})}


@pytest.mark.parametrize('flag',[False,True])
@pytest.mark.parametrize('user',['staff','authorized'])
def test_official_count_ignores_obsolete_preview_flag(client,monkeypatch,request_data,flag,user):
    parent_flag=config.WEATHER_AI_COUNT_V2_PARENT_ENABLED
    monkeypatch.setattr(config,'WEATHER_AI_COUNT_V2_PREVIEW_ENABLED',flag)
    response=client.get(BASE+'/options',headers=auth(user))
    assert response.status_code==200,response.text
    assert response.json()['model_family']=='count_v2'
    assert response.json()['age_groups'] and response.json()['genders']
    response=client.post(BASE+'/preview',headers=auth(user),json=request_data)
    assert response.status_code==200,response.text
    assert response.json()['model_count']==221 and response.json()['returned_count']==5
    assert config.WEATHER_AI_COUNT_V2_PARENT_ENABLED is parent_flag


@pytest.mark.parametrize('method,path',[('GET','/options'),('POST','/preview')])
def test_official_count_missing_model_is_503_without_v3_fallback(client,monkeypatch,request_data,method,path):
    from app.services.weather_ai_count_runtime import CountRuntimeError
    from app.services import weather_ai_service
    def missing(): raise CountRuntimeError('COUNT_BUNDLE_MISSING')
    def forbidden(*args,**kwargs): pytest.fail('Official Count must never fall back to V3')
    monkeypatch.setattr(routes,'get_preview_count_service',missing)
    monkeypatch.setattr(weather_ai_service,'get_runtime_service',forbidden)
    monkeypatch.setattr(weather_ai_service,'get_model_registry',forbidden)
    response=client.request(method,BASE+path,headers=auth(),json=request_data if method=='POST' else None)
    assert response.status_code==503
    assert response.json()['detail']['code']=='COUNT_BUNDLE_MISSING'
    assert 'results' not in response.json()


@pytest.mark.parametrize('user,status',[(None,401),('missing',401),('inactive',401),('parent',403)])
@pytest.mark.parametrize('suffix',['/options','/preview'])
def test_auth_boundary(client,request_data,user,status,suffix):
    response=client.request('GET' if suffix=='/options' else 'POST',BASE+suffix,headers=auth(user) if user else {},json=request_data if suffix=='/preview' else None)
    assert response.status_code==status


@pytest.mark.parametrize('user',['staff','authorized','restricted','legacy'])
def test_staff_admin_feature_preview_allowed_without_governance_grant(client,request_data,user):
    response=client.post(BASE+'/preview',headers=auth(user),json=request_data)
    assert response.status_code==200,response.text
    assert response.json()['model_family']=='count_v2'
    if user=='staff': assert client.get('/api/admin/weather-ai/parent-eligibility',headers=auth(user)).status_code==403


@pytest.mark.parametrize('method,path',[('GET','/options'),('POST','/preview')])
def test_staff_missing_feature_permission_denied(client,db,request_data,method,path):
    db.query(UserPermission).filter(UserPermission.user_id==4,UserPermission.permission_code=='feature.weather_risk').delete();db.commit()
    assert client.request(method,BASE+path,headers=auth('staff'),json=request_data if method=='POST' else None).status_code==403


@pytest.mark.parametrize('kind',['expired','revoked','missing_sid','wrong_owner','invalid_signature','spoof'])
def test_token_and_session_checks(client,request_data,kind):
    headers=auth(sid={'revoked':2,'missing_sid':999,'wrong_owner':3}.get(kind,1))
    if kind=='expired': headers={'Authorization':'Bearer '+create_access_token({'sub':'authorized'},expires_delta=timedelta(seconds=-1))}
    if kind=='invalid_signature': headers={'Authorization':'Bearer invalid.signature.token'}
    if kind=='spoof': headers=auth('parent',role='admin')
    assert client.post(BASE+'/preview',headers=headers,json=request_data).status_code==(403 if kind=='spoof' else 401)


def test_end_to_end_preview_read_only_auth_pending_state(client,db,request_data,monkeypatch):
    db.add(User(username='pending',role='staff',password_hash='unused'))
    with strict_read_only(db,monkeypatch):
        response=client.post(BASE+'/preview',headers=auth(sid=1),json={**request_data,'preview_mode':'PARENT_ELIGIBLE'})
        assert response.status_code==200
        with db.no_autoflush: assert db.scalar(select(LoginSession.last_seen_at).where(LoginSession.id==1))==datetime(2020,1,1)
    db.rollback()


def test_all_models_predict221_shap_top5_no_policy(service,request_data,monkeypatch):
    predicted=[];explained=[];predict=service.count.predict;explain=service.count.explain
    def predict_all(context):
        values=predict(context);predicted.extend(values);return values
    def selected(identifier,context): explained.append(identifier);return explain(identifier,context)
    monkeypatch.setattr(service.count,'predict',predict_all);monkeypatch.setattr(service.count,'explain',selected)
    monkeypatch.setattr(service.policy,'get_parent_eligibility_snapshot',lambda:pytest.fail('ALL does not require policy DB'))
    result=service.preview(CountPreviewRequest(**request_data))
    assert len(predicted)==221 and len(explained)==5
    assert result.eligible_count is None and result.policy_snapshot_revision is None
    assert [x.disease_group_id for x in result.results]==[x.disease_group_id for x in sorted(predicted,key=lambda p:-p.estimated_count_h14)[:5]]
    for item in result.results:
        e=item.explanation
        assert len(e.factors)==45 and abs(e.base_raw_log_count+sum(f.contribution_raw_log_count for f in e.factors)-e.raw_log_count)<=1e-6
        assert math.exp(e.raw_log_count)==pytest.approx(item.estimated_count_h14,abs=1e-9)
    assert 'ranking_score' not in result.model_dump_json() and 'probability' not in result.model_dump_json()


def hide_except(policy, identifiers=()):
    for identifier in policy.catalog.by_id:
        if identifier not in identifiers:
            state = policy.get_policy(identifier)
            policy.set_policy(identifier,payload(False,state.policy_version),actor_id=2)


def test_policy_filter_after221_refills_lower_enabled_no_support_filter(service,request_data,catalog,monkeypatch):
    all_results=service.preview(CountPreviewRequest(**request_data)).results
    enabled=all_results[3].disease_group_id
    low=next(d.disease_group_id for d in catalog.diseases if d.support.support_group=='very_low_support' and d.disease_group_id!=enabled)
    hide_except(service.policy, {enabled,low})
    service.policy.set_policy(enabled,payload(),actor_id=2);service.policy.set_policy(low,payload(),actor_id=2)
    order=[];predict=service.count.predict;snapshot=service.policy.get_parent_eligibility_snapshot
    def predict_all(context):
        result=predict(context);order.append(('predict',len(result)));return result
    def snap(): order.append(('snapshot',1));return snapshot()
    monkeypatch.setattr(service.count,'predict',predict_all);monkeypatch.setattr(service.policy,'get_parent_eligibility_snapshot',snap)
    result=service.preview(CountPreviewRequest(**{**request_data,'preview_mode':'PARENT_ELIGIBLE'}))
    assert order==[('predict',221),('snapshot',1)]
    assert result.returned_count==result.eligible_count==2
    assert {x.disease_group_id for x in result.results}=={enabled,low}
    assert all(x.parent_enabled is True for x in result.results)
    assert all_results[0].disease_group_id not in {x.disease_group_id for x in result.results}


def test_all_disabled_explicit_empty_predict221_no_shap(service,request_data,monkeypatch):
    hide_except(service.policy)
    called=[];predict=service.count.predict
    def predict_all(context): values=predict(context);called.append(len(values));return values
    monkeypatch.setattr(service.count,'predict',predict_all)
    monkeypatch.setattr(service.count,'explain',lambda *a:pytest.fail('No SHAP for empty results'))
    result=service.preview(CountPreviewRequest(**{**request_data,'preview_mode':'PARENT_ELIGIBLE'}))
    assert called==[221] and result.results==[] and result.returned_count==result.eligible_count==0
    assert result.empty_reason=='NO_ELIGIBLE_DISEASES' and result.policy_snapshot_revision


def test_one_snapshot_held_during_shap_next_request_reads_new(service,db,catalog,request_data,monkeypatch):
    hide_except(service.policy, {'169'})
    service.policy.set_policy('169',payload(),actor_id=2)
    snap=service.policy.get_parent_eligibility_snapshot();original=service.count.explain;calls=[]
    def mutate_during_shap(identifier,context):
        if not calls:
            with Session(db.bind) as other: WeatherAIParentPolicyService(other,catalog).set_policy('169',payload(False,1),actor_id=2)
        calls.append(identifier);return original(identifier,context)
    monkeypatch.setattr(service.count,'explain',mutate_during_shap)
    first=service.preview(CountPreviewRequest(**{**request_data,'preview_mode':'PARENT_ELIGIBLE'}))
    second=service.preview(CountPreviewRequest(**{**request_data,'preview_mode':'PARENT_ELIGIBLE'}))
    assert first.policy_snapshot_revision==snap.revision and [r.disease_group_id for r in first.results]==['169']
    assert second.results==[] and second.policy_snapshot_revision!=first.policy_snapshot_revision


def test_commit_during_predict_seen_at_post_prediction_snapshot(service,db,catalog,request_data,monkeypatch):
    hide_except(service.policy)
    original=service.count.predict
    def change(context):
        values=original(context)
        with Session(db.bind) as other: WeatherAIParentPolicyService(other,catalog).set_policy('169',payload(True,1),actor_id=2)
        return values
    monkeypatch.setattr(service.count,'predict',change)
    result=service.preview(CountPreviewRequest(**{**request_data,'preview_mode':'PARENT_ELIGIBLE'}))
    assert [r.disease_group_id for r in result.results]==['169']


@pytest.mark.parametrize('field,value',[('top_k',0),('top_k',21),('top_k',True),('gender','invalid'),('age_group','invalid'),('preview_mode','PUBLIC'),('latitude',91),('timezone','UTC')])
def test_input_boundaries_422(client,request_data,field,value):
    response=client.post(BASE+'/preview',headers=auth(),json={**request_data,field:value})
    assert response.status_code==422,response.text


@pytest.mark.parametrize('failure',['gap','nan','bundle','shap','policy','forecast_fetch','forecast_continuity'])
def test_failures_no_fallback_or_stale_payload(client,request_data,monkeypatch,failure):
    from app.services.weather_ai_count_runtime import CountRuntimeError
    count=get_preview_count_service();body=dict(request_data)
    if failure=='gap': body['daily_weather']=body['daily_weather'][:-1]
    elif failure=='nan':
        original=count.bundle._models[count.bundle.disease_order[0]]
        class Bad:
            def predict(self,*args,**kwargs): return np.array([float('nan')])
        monkeypatch.setitem(count.bundle._models,count.bundle.disease_order[0],Bad())
    elif failure=='bundle': monkeypatch.setattr(routes,'get_preview_count_service',lambda:(_ for _ in ()).throw(CountRuntimeError('COUNT_MODEL_HASH_MISMATCH')))
    elif failure=='shap': monkeypatch.setattr(count,'explain',lambda *args:(_ for _ in ()).throw(CountRuntimeError('COUNT_SHAP_INVALID')))
    elif failure=='policy':
        body['preview_mode']='PARENT_ELIGIBLE'
        monkeypatch.setattr(WeatherAIParentPolicyService,'get_parent_eligibility_snapshot',lambda *args:(_ for _ in ()).throw(PolicyStorageError('unavailable')))
    else:
        body={k:v for k,v in body.items() if k not in {'daily_weather','anchor_date','weather_context_source','current_day_complete'}}
        body.update(weather_input='REALTIME_FORECAST',latitude=10,longitude=106)
        def fetch(*args):
            if failure=='forecast_fetch': raise CountPreviewError('COUNT_WEATHER_UNAVAILABLE',502)
            return {'time':[]}
        policy=WeatherAIParentPolicyService(client.app.dependency_overrides[get_db](),load_count_policy_catalog())
        client.app.dependency_overrides[routes.get_preview_service]=lambda:WeatherAICountPreviewService(count,policy,fetch_hourly=fetch)
    response=client.post(BASE+'/preview',headers=auth(),json=body)
    assert response.status_code in {422,502,503} and 'results' not in response.json()
    # Graduation retired V3: an Admin Count failure must not revive it.
    retired=client.post('/api/public/parent-risk',json={'age_group':'1-5 tuổi','gender':'Nam','latitude':10.8,'longitude':106.6})
    assert retired.status_code==410 and retired.json()['detail']['code']=='PARENT_V3_RETIRED'


def test_realtime_fetch_once_and_provenance(service,request_data,monkeypatch):
    hourly=pd.read_csv(ROOT/'weather_disease_ai_count_v2/data/raw/weather/weather_hcm_history.csv',skiprows=3)
    # Raw historical hourly values shifted to today's local calendar solely as a
    # mocked provider response. They are explicitly marked forecast, not observed.
    anchor=datetime.now(__import__('zoneinfo').ZoneInfo('Asia/Ho_Chi_Minh')).date()
    times=pd.date_range(pd.Timestamp(anchor)-pd.Timedelta(days=6),periods=168,freq='h')
    names=['temperature_2m','relative_humidity_2m','precipitation','rain','weather_code','wind_speed_10m','wind_gusts_10m']
    values={'time':times.strftime('%Y-%m-%dT%H:%M').tolist()}
    for name in names: values[name]=[1.]*168
    calls=[]
    service.fetch_hourly=lambda *args:(calls.append(args) or values)
    result=service.preview(CountPreviewRequest(age_group='Dưới 1 tuổi',gender='Nam',latitude=10,longitude=106,top_k=1))
    assert len(calls)==1 and result.weather_context_provenance['weather_context_source']=='forecast_runtime'
    assert not result.weather_context_provenance['current_day_complete']


def test_isolated_admin_router_keeps_legacy_paths_without_adding_public_count(client):
    paths=client.app.openapi()['paths']
    assert BASE+'/preview' in paths and '/api/public/parent-risk' in paths
    assert not any('count' in p for p in paths if p.startswith('/api/public/'))
