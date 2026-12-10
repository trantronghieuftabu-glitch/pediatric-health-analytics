"""5E public boundary, real221-model inference, temp policy DB, no providers."""
from dataclasses import replace
from datetime import datetime
import json
import math
from pathlib import Path

from fastapi import FastAPI
from fastapi.testclient import TestClient
import pandas as pd
import pytest
from sqlalchemy import select

from app import config
from app.database import get_db
from app.models import User
from app.parent_display_schemas import DisplaySettingsUpdate
from app.routers import public, weather_ai_count_parent as routes
from app.services.weather_ai_count_parent_service import WeatherAIParentCountService, _group
from app.services.parent_display_settings import save_display_settings
from app.services.weather_ai_count_preview_service import CountPreviewError
from app.services.weather_ai_count_runtime import CountRuntimeError
from app.services.weather_ai_parent_policy_service import PolicyStorageError, WeatherAIParentPolicyService
from app.weather_ai_count_parent_schemas import ParentCountRequest
from test_weather_ai_count_preview import count  # noqa: F401
from test_weather_ai_parent_policy import db, catalog, payload, strict_read_only  # noqa: F401
from test_parent_trusted_reference_curation_service import offline_and_no_generation  # noqa: F401

PATH = '/api/public/parent-count-v2'


@pytest.fixture
def body():
    return dict(age_group='Dưới 1 tuổi', gender='Nam', top_k=5, latitude=10.8, longitude=106.6, timezone='Asia/Ho_Chi_Minh')


@pytest.fixture
def hourly():
    from zoneinfo import ZoneInfo
    anchor = datetime.now(ZoneInfo('Asia/Ho_Chi_Minh')).date()
    times = pd.date_range(pd.Timestamp(anchor)-pd.Timedelta(days=6), periods=168, freq='h')
    return {'time': times.strftime('%Y-%m-%dT%H:%M').tolist(), **{
        key: [value]*168 for key, value in [('temperature_2m',28.),('relative_humidity_2m',75.),
            ('precipitation',1.),('rain',1.),('weather_code',3.),('wind_speed_10m',5.),('wind_gusts_10m',8.)]}}


@pytest.fixture
def service(db, catalog, count, hourly):
    return WeatherAIParentCountService(count, WeatherAIParentPolicyService(db,catalog), fetch_hourly=lambda *_:hourly)


@pytest.fixture
def client(db, service, monkeypatch):
    monkeypatch.setattr(config,'WEATHER_AI_COUNT_V2_PARENT_ENABLED',True)
    monkeypatch.setattr(routes,'make_parent_count_service',lambda session:service)
    app=FastAPI();app.include_router(routes.router);app.include_router(public.router)
    app.dependency_overrides[get_db]=lambda:db
    with TestClient(app) as client: yield client


def hide_except(service, identifiers=()):
    for identifier in service.policy.catalog.by_id:
        if identifier not in identifiers:
            state = service.policy.get_policy(identifier)
            service.policy.set_policy(identifier,payload(False,state.policy_version),actor_id=2)


def enable(service, *identifiers):
    hide_except(service, identifiers)
    for identifier in identifiers: service.policy.set_policy(identifier,payload(),actor_id=2)


@pytest.mark.parametrize('top_k', [3, 5, 8, 10])
def test_configured_limit_caps_client_requests_without_changing_rank(client, service, db, body, monkeypatch, top_k):
    from app.services.weather_ai_count_preview_service import WeatherAICountPreviewService
    from app.weather_ai_count_preview_schemas import CountPreviewRequest
    expected = WeatherAICountPreviewService(service.count, service.policy, **service.weather_transport).preview(
        CountPreviewRequest(**{**body, 'top_k': top_k}, preview_mode='ALL_MODELS'))
    if top_k != 5:
        save_display_settings(db, DisplaySettingsUpdate(max_groups=top_k, expected_version=0), 2)
    with strict_read_only(db, monkeypatch):
        response = client.post(PATH, json={**body, 'top_k': 20})
    assert response.status_code == 200
    actual = response.json()
    assert actual['eligible_count'] == 221 and actual['returned_count'] == actual['top_k_requested'] == top_k
    assert [r['disease_group_id'] for r in actual['results']] == [r.disease_group_id for r in expected.results]
    assert all(len(r.explanation.factors) == 45 and r.explanation.additivity_max_abs_error <= 1e-6 for r in expected.results)
    for result, native in zip(actual['results'], expected.results, strict=True):
        assert native.explanation.output_space == 'raw_log_expected_encounter_count'
        for factor in result['explanation']['factors']:
            terms = [f.contribution_raw_log_count for f in native.explanation.factors
                     if _group(f.feature_name) == factor['factor_id']]
            signs = {math.copysign(1, value) for value in terms if value != 0}
            value = factor['contribution_log_expected_count']
            if len(signs) == 2:
                assert factor['direction'] == 'MIXED' and value is None
            else:
                assert value == math.fsum(terms)


def test_explicit_hidden_top_result_is_excluded_without_hiding_missing_policies(client, service, body):
    original = client.post(PATH, json=body).json()
    identifier = original['results'][0]['disease_group_id']
    service.policy.set_policy(identifier, payload(False), actor_id=2)
    after = client.post(PATH, json=body).json()
    assert after['eligible_count'] == 220 and after['returned_count'] == body['top_k']
    assert identifier not in [r['disease_group_id'] for r in after['results']]
    assert [r['disease_group_id'] for r in after['results'][:4]] == [r['disease_group_id'] for r in original['results'][1:]]


@pytest.mark.parametrize('body_value',[{},None,{'include_disabled':True}])
def test_T5E_B01_flag_off_before_session_bundle_weather_or_validation(client,monkeypatch,body_value):
    monkeypatch.setattr(config,'WEATHER_AI_COUNT_V2_PARENT_ENABLED',False)
    client.app.dependency_overrides[get_db]=lambda:pytest.fail('OFF must not create session')
    monkeypatch.setattr(routes,'make_parent_count_service',lambda *_:pytest.fail('OFF must not read bundle/catalog'))
    response=client.post(PATH+'?enabled=true&model=count_v2',json=body_value)
    assert response.status_code==404 and response.json()['detail']['code']=='COUNT_PARENT_V2_DISABLED'


def test_T5E_B02_v3_public_parent_is_retired_even_when_count_disabled(client,monkeypatch,body):
    monkeypatch.setattr(config,'WEATHER_AI_COUNT_V2_PARENT_ENABLED',False)
    response=client.post('/api/public/parent-risk',json=body)
    assert response.status_code==410 and response.json()['detail']['code']=='PARENT_V3_RETIRED'


def test_T5E_B03_to_B07_predict221_snapshot_filter_topk_rare_and_identity(client,service,body,catalog,monkeypatch):
    events=[];predict=service.count.predict;explain=service.count.explain;snapshot=service.policy.get_parent_eligibility_snapshot
    def all_models(ctx):
        values=predict(ctx);events.append(('predict',len(values)));return values
    def snap(): events.append(('snapshot',1));return snapshot()
    def shap(identifier,ctx): events.append(('shap',identifier));return explain(identifier,ctx)
    monkeypatch.setattr(service.count,'predict',all_models);monkeypatch.setattr(service.count,'explain',shap)
    monkeypatch.setattr(service.policy,'get_parent_eligibility_snapshot',snap)
    # First collect native manifest predictions; default policy remains empty.
    native=[]
    def capture(ctx):
        values=all_models(ctx);native.extend(values);return values
    monkeypatch.setattr(service.count,'predict',capture)
    assert client.post(PATH,json=body).status_code==200
    ordered=sorted(native,key=lambda p:-p.estimated_count_h14)
    low=next(p for p in reversed(ordered) if p.support.support_group=='very_low_support')
    lower=ordered[8]
    enable(service,lower.disease_group_id,low.disease_group_id)
    events.clear();response=client.post(PATH,json=body)
    assert response.status_code==200,response.text
    result=response.json();assert events[:2]==[('predict',221),('snapshot',1)]
    assert result['returned_count']==result['eligible_count']==2
    assert [row['disease_group_id'] for row in result['results']]==[lower.disease_group_id,low.disease_group_id]
    assert ordered[0].disease_group_id not in [r['disease_group_id'] for r in result['results']]
    assert result['results'][1]['limited_training_data'] is True
    assert len([e for e in events if e[0]=='shap'])==2
    for rank,row in enumerate(result['results'],1):
        assert row['rank']==rank and row['knowledge_identity']=={'disease_group_id':row['disease_group_id'],'disease_name':row['disease_name']}
        assert row['explanation']['disease_group_id']==row['disease_group_id']
        assert row['explanation']['disease_name']==row['disease_name']
        assert all(s['disease_group_id']==row['disease_group_id'] for s in row['reference_selectors'])
        assert len(row['explanation']['factors'])==8
    for forbidden in ['ranking_score','estimated_count_h14','raw_log_count','train_encounter','day_of_year_sin','day_of_year_cos','positive_factors','generated_prose']:
        assert forbidden not in response.text


def test_T5E_B08_zero_enabled_200_no_shap(client,service,db,body,monkeypatch):
    hide_except(service)
    monkeypatch.setattr(service.count,'explain',lambda *_:pytest.fail('Empty must not compute SHAP'))
    db.add(User(username='pending-unrelated',password_hash='unused',role='parent'))
    with strict_read_only(db,monkeypatch) as (calls,sql):
        response=client.post(PATH,json=body)
        assert response.status_code==200,response.text
        value=response.json()
        assert value['status']=='NO_ELIGIBLE_DISEASES' and value['results']==[]
        assert value['eligible_count']==value['returned_count']==0 and value['policy_snapshot_revision']
        assert len(sql)==2 and calls=={'flush':0,'commit':0}
    db.rollback()


def test_T5E_B09_shortfall_no_disabled_refill(client,service,body):
    enable(service,'169')
    response=client.post(PATH,json={**body,'top_k':20})
    assert response.status_code==200 and response.json()['returned_count']==1
    assert response.json()['results'][0]['disease_group_id']=='169'


@pytest.mark.parametrize('failure',['policy','bundle','predict','shap','wrong_shap_id','wrong_name','wrong_order','nonfinite','weather','continuity','unexpected'])
def test_T5E_B11_B12_errors_sanitized_no_fallback(client,service,body,monkeypatch,hourly,failure):
    enable(service,'169')
    def throw(exc):
        def fail(*_,**__):raise exc
        return fail
    expected=503
    if failure=='policy':monkeypatch.setattr(service.policy,'get_parent_eligibility_snapshot',throw(PolicyStorageError('SECRET_DB_PATH')))
    elif failure=='bundle':monkeypatch.setattr(routes,'make_parent_count_service',throw(CountRuntimeError('SECRET_MODEL_PATH')))
    elif failure in {'predict','shap'}:monkeypatch.setattr(service.count,'predict' if failure=='predict' else 'explain',throw(CountRuntimeError('SECRET_DETAIL')))
    elif failure=='wrong_shap_id':
        original=service.count.explain
        monkeypatch.setattr(service.count,'explain',lambda *args:replace(original(*args),disease_group_id='999'))
    elif failure in {'wrong_name','wrong_order','nonfinite'}:
        original=service.count.predict
        def invalid(ctx):
            rows=list(original(ctx))
            if failure=='wrong_order':rows.reverse()
            elif failure=='nonfinite':rows[0]=replace(rows[0],estimated_count_h14=float('nan'))
            else:rows[0]=replace(rows[0],disease_name='Wrong group')
            return rows
        monkeypatch.setattr(service.count,'predict',invalid)
    elif failure=='weather':service.weather_transport['fetch_hourly']=throw(CountPreviewError('COUNT_WEATHER_UNAVAILABLE',502));expected=502
    elif failure=='continuity':hourly['time']=hourly['time'][:-1];expected=422
    else:monkeypatch.setattr(service.count,'predict',throw(RuntimeError('SECRET_PATH_TOKEN')))
    response=client.post(PATH,json=body)
    assert response.status_code==expected,response.text
    assert 'SECRET' not in response.text and 'results' not in response.json()


@pytest.mark.parametrize('field,value',[('include_disabled',True),('preview_mode','ALL_MODELS'),('model','v3'),('disease_group_ids',['169']),('enabled',True),('weather',{}),('anchor_date','2024-02-29'),('daily_weather',[])])
def test_T5E_B13_B14_no_public_bypass_or_partial_manual_weather(client,body,field,value):
    response=client.post(PATH,json={**body,field:value})
    assert response.status_code==422


@pytest.mark.parametrize('field,value',[('top_k',0),('top_k',21),('top_k',True),('age_group','invalid'),('gender','invalid'),('latitude',91),('longitude',181),('timezone','UTC')])
def test_input_bounds_before_weather(client,service,body,field,value):
    service.weather_transport['fetch_hourly']=lambda *_:pytest.fail('Invalid input must not fetch')
    assert client.post(PATH,json={**body,field:value}).status_code==422


def test_one_weather_fetch_no_enrichment_or_discovery(client,service,body,hourly):
    calls=[];service.weather_transport['fetch_hourly']=lambda *args:(calls.append(args) or hourly)
    enable(service,'169');response=client.post(PATH,json=body)
    assert response.status_code==200 and len(calls)==1
    assert response.json()['weather_provenance']['current_day_complete'] is False
    assert response.json()['caveats']==['FORECAST_DAY_NOT_OBSERVED_COMPLETE','GEOGRAPHIC_CALIBRATION_NOT_ESTABLISHED','NOT_DIAGNOSIS_OR_PERSONAL_PROBABILITY']


def test_enabled_read_only_and_current_reference_selector_contract(client,service,db,body,monkeypatch):
    from app.trusted_reference_schemas import TrustedReferenceBatchRequest
    enable(service,'169');db.add(User(username='unflushed',password_hash='unused',role='parent'))
    with strict_read_only(db,monkeypatch) as (calls,sql):
        response=client.post(PATH+'?preview_mode=ALL_MODELS&include_disabled=true&model=v3',json=body)
        assert response.status_code==200,response.text
        value=response.json();assert [r['disease_group_id'] for r in value['results']]==['169']
        selectors=value['results'][0]['reference_selectors']
        if selectors:
            parsed=TrustedReferenceBatchRequest(items=selectors)
            assert all(s.disease_group_id=='169' for s in parsed.items)
        assert len(sql)==2 and calls=={'flush':0,'commit':0}
    db.rollback()


@pytest.mark.parametrize('field',['latitude','longitude','age_group','gender'])
def test_missing_required_fields(client,body,field):
    body.pop(field)
    assert client.post(PATH,json=body).status_code==422


def test_manifest_ties_are_stable_before_topk(client,service,body,monkeypatch,catalog):
    ids=[d.disease_group_id for d in catalog.diseases[:3]];enable(service,*ids)
    original=service.count.predict
    def ties(ctx):return tuple(replace(p,estimated_count_h14=1.,raw_log_count=0.) for p in original(ctx))
    monkeypatch.setattr(service.count,'predict',ties)
    # Ranking is tested before SHAP; return matching native explanation with only
    # its count fields adjusted to the synthetic tied prediction (no model edits).
    explain=service.count.explain
    monkeypatch.setattr(service.count,'explain',lambda *a:replace(explain(*a),estimated_count_h14=1.,raw_log_count=0.))
    response=client.post(PATH,json={**body,'top_k':2})
    assert response.status_code==200,response.text
    assert [r['disease_group_id'] for r in response.json()['results']]==ids


def test_snapshot_is_held_during_shap(client,service,body,db,catalog,monkeypatch):
    from sqlalchemy.orm import Session
    enable(service,'169');before=service.policy.get_parent_eligibility_snapshot()
    explain=service.count.explain;calls=[]
    def revoke(identifier,ctx):
        with Session(db.bind) as other:WeatherAIParentPolicyService(other,catalog).set_policy('169',payload(False,1),actor_id=2)
        calls.append(identifier);return explain(identifier,ctx)
    monkeypatch.setattr(service.count,'explain',revoke)
    first=client.post(PATH,json=body).json();second=client.post(PATH,json=body).json()
    assert calls==['169'] and first['policy_snapshot_revision']==before.revision
    assert first['results'][0]['disease_group_id']=='169' and second['status']=='NO_ELIGIBLE_DISEASES'


def test_public_contract_fixture_for_frontend(client,service,body):
    enable(service,'169');value=client.post(PATH,json=body).json()
    assert value['status']=='OK'
    out=Path(__file__).resolve().parents[2]/'weather_disease_ai_count_v2/integration/phase5e/validation'
    # Evidence runner may opt in to saving the actual, fully validated DTO. Normal
    # unit tests do not write artifacts into the source tree.
    import os
    if os.getenv('COUNT_5E_SAVE_FIXTURE')=='1':
        (out/'public_response_fixture.json').write_text(json.dumps(value,ensure_ascii=False,indent=2),encoding='utf-8')
