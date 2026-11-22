"""Scheduling HTTP contract, using real auth and offline/temp database fixtures."""
import json
from datetime import datetime, timedelta
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import select, update, func
from app.database import get_db
from app.security import create_access_token
from app.routers.reference_discovery import router
from app.medical_knowledge_models import MedicalEvidenceProviderSetting as Setting
from app.services import reference_topic_service
from test_reference_discovery import db, configured, isolate_external_and_legacy_paths, setup, CATALOG, Job

def client_for(db, monkeypatch):
    monkeypatch.setattr(reference_topic_service,'load_deployed_disease_options',lambda *_:tuple(CATALOG.items()))
    app=FastAPI();app.include_router(router);app.dependency_overrides[get_db]=lambda:db
    return TestClient(app),{'Authorization':'Bearer '+create_access_token({'sub':'offline-admin'})}

def terminal_job(db,service,topic_id,status='NO_RESULT'):
    service.enqueue(topic_id)
    db.execute(update(Job).where(Job.topic_id==topic_id).values(status=status,
        next_retry_at=datetime.utcnow()+timedelta(days=30),error_code=None if status=='NO_RESULT' else 'PROVIDER_UNAVAILABLE'))
    db.commit()

def test_auto_respects_no_result_cooldown_and_repeated_reads_do_not_duplicate(db):
    service,topic_id,_=setup(db);terminal_job(db,service,topic_id)
    original=db.get(Job,topic_id).next_retry_at
    assert not any(service.enqueue(topic_id) for _ in range(100))
    assert db.scalar(select(func.count()).select_from(Job))==1
    assert db.get(Job,topic_id).status=='NO_RESULT' and db.get(Job,topic_id).next_retry_at==original

def test_manual_json_bypasses_auto_no_result_cooldown_and_returns_queued_reason(db,monkeypatch):
    service,topic_id,_=setup(db);terminal_job(db,service,topic_id)
    client,headers=client_for(db,monkeypatch)
    with client:
        response=client.post(f'/api/medical-knowledge/reference-topics/{topic_id}/search',
            headers={**headers,'Content-Type':'application/json'},content=json.dumps({'provider_ids':['PUBMED','WHO'],'keyword':'children'}))
    assert response.status_code==202 and response.json()['queued'] and response.json()['reason']=='QUEUED'
    job=db.get(Job,topic_id)
    assert job.status=='PENDING' and job.workflow=='REVIEWED' and job.keyword=='children'
    assert job.next_retry_at is None and job.attempt_count==0
    assert db.scalar(select(func.count()).select_from(Job))==1

def test_missing_json_header_reproduces_original_422_without_enqueuing(db,monkeypatch):
    _,topic_id,_=setup(db);client,headers=client_for(db,monkeypatch)
    with client:
        response=client.post(f'/api/medical-knowledge/reference-topics/{topic_id}/search',headers={**headers,'Content-Type':'text/plain;charset=UTF-8'},
            content=json.dumps({'provider_ids':['WHO'],'keyword':''}))
    assert response.status_code==422
    assert response.json()['detail'][0]['type']=='model_attributes_type'
    assert db.scalar(select(func.count()).select_from(Job))==0

@pytest.mark.parametrize('status',['PENDING','RUNNING'])
def test_manual_never_duplicates_active_job_and_returns_active_reason(db,monkeypatch,status):
    service,topic_id,_=setup(db);service.enqueue(topic_id)
    if status=='RUNNING':assert service.claim()
    before=db.get(Job,topic_id).attempt_count
    client,headers=client_for(db,monkeypatch)
    with client:
        response=client.post(f'/api/medical-knowledge/reference-topics/{topic_id}/search',headers=headers,json={'provider_ids':['WHO']})
    assert response.status_code==202 and not response.json()['queued'] and response.json()['reason']=='ACTIVE_JOB'
    assert db.get(Job,topic_id).status==status and db.get(Job,topic_id).attempt_count==before
    assert db.scalar(select(func.count()).select_from(Job))==1

def test_manual_failed_provider_keeps_backoff_and_explains_cooldown(db,monkeypatch):
    service,topic_id,_=setup(db);terminal_job(db,service,topic_id,'FAILED')
    client,headers=client_for(db,monkeypatch)
    with client:
        response=client.post(f'/api/medical-knowledge/reference-topics/{topic_id}/search',headers=headers,json={'provider_ids':['WHO']})
    assert response.status_code==202 and not response.json()['queued'] and response.json()['reason']=='COOLDOWN'
    assert response.json()['topic']['discovery']['next_retry_at']
    assert db.get(Job,topic_id).status=='FAILED'

def test_unconfigured_pubmed_returns_specific_safe_error_without_job(db,monkeypatch):
    _,topic_id,_=setup(db);monkeypatch.setattr(reference_topic_service,'NCBI_EMAIL','')
    client,headers=client_for(db,monkeypatch)
    with client:
        response=client.post(f'/api/medical-knowledge/reference-topics/{topic_id}/search',headers=headers,json={'provider_ids':['PUBMED']})
    assert response.status_code==503 and response.json()['detail']=={'code':'PUBMED_NOT_READY','message':'PubMed hiện chưa sẵn sàng.'}
    assert db.scalar(select(func.count()).select_from(Job))==0

def test_disabled_provider_has_a_different_reason(db,monkeypatch):
    _,topic_id,_=setup(db)
    db.execute(update(Setting).where(Setting.provider_id=='WHO',Setting.workflow=='REVIEWED').values(enabled=False));db.commit()
    client,headers=client_for(db,monkeypatch)
    with client:
        response=client.post(f'/api/medical-knowledge/reference-topics/{topic_id}/search',headers=headers,json={'provider_ids':['WHO']})
    assert response.status_code==409 and response.json()['detail']['code']=='PROVIDER_DISABLED'
    assert db.scalar(select(func.count()).select_from(Job))==0

def test_archived_topic_has_a_different_reason(db,monkeypatch):
    from app.reference_discovery_schemas import ReferenceTopicUpdate
    service,topic_id,_=setup(db)
    service.topics.edit(topic_id,ReferenceTopicUpdate(expected_version=1,title='',note='',archived=True),9990)
    client,headers=client_for(db,monkeypatch)
    with client:
        response=client.post(f'/api/medical-knowledge/reference-topics/{topic_id}/search',headers=headers,json={'provider_ids':['WHO']})
    assert response.status_code==202 and not response.json()['queued'] and response.json()['reason']=='TOPIC_ARCHIVED'
    assert db.scalar(select(func.count()).select_from(Job))==0

def test_invalid_topic_and_database_error_are_not_provider_errors(db,monkeypatch):
    from app.services.reference_discovery_service import ReferenceDiscoveryService
    _,topic_id,_=setup(db);client,headers=client_for(db,monkeypatch)
    with client:
        invalid=client.post('/api/medical-knowledge/reference-topics/999999/search',headers=headers,json={'provider_ids':['WHO']})
        assert invalid.status_code==422 and invalid.json()['detail']['code']=='TOPIC_VALIDATION'
        def failure(*_,**__):raise RuntimeError('private database error')
        monkeypatch.setattr(ReferenceDiscoveryService,'enqueue',failure)
        error=client.post(f'/api/medical-knowledge/reference-topics/{topic_id}/search',headers=headers,json={'provider_ids':['WHO']})
        assert error.status_code==503 and error.json()['detail']['code']=='REFERENCE_DISCOVERY_UNAVAILABLE'
        assert 'private' not in error.text
