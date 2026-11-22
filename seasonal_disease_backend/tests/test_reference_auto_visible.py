"""Real HTTP read + durable enqueue + production worker, offline WHO/NCBI fixtures."""
from dataclasses import replace
from datetime import datetime, timedelta
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import func, select, update
from sqlalchemy.orm import sessionmaker
from app.database import get_db
from app.routers.public import router
from app.medical_knowledge_models import MedicalKnowledgeTopic as Topic, MedicalKnowledgeTopicSource as Membership
from app.parent_trusted_reference_models import ParentTrustedReferenceApprovalEvent as Event
from app.reference_document_models import ReferenceDocumentState as State
from app.services.reference_document_service import ReferenceDocumentService
from app.services.reference_discovery_service import ReferenceDiscoveryService, schedule_reference_discovery, selector_of
from app.services.reference_topic_service import ReferenceTopicService
from app.reference_discovery_schemas import ReferenceTopicCreate
from app.services import reference_discovery_worker as worker
from test_reference_discovery import (
    db, isolate_external_and_legacy_paths, configured, setup, record, Registry, Kind,
    Source, Content, Approval, Job, User, CATALOG,
)

SELECTOR = dict(disease_group_id='5', factor_type='WEATHER', factor_key='humidity', factor_value=None)

def harness(db, monkeypatch, records, selector=SELECTOR):
    _, topic_id, providers = setup(db, records)
    if selector != SELECTOR:
        topic_id = ReferenceTopicService(db, catalog=CATALOG).create(ReferenceTopicCreate(**selector),9990)['id']
    monkeypatch.setenv('REFERENCE_DISCOVERY_AUTO_APPROVAL_ALLOWED_PROVIDERS','WHO,PUBMED')
    monkeypatch.setenv('REFERENCE_DISCOVERY_AUTO_APPROVAL_ACTOR_ID','9990')
    monkeypatch.setattr(worker,'SessionLocal',sessionmaker(bind=db.bind))
    def service(session):
        return ReferenceDiscoveryService(session,catalog=CATALOG)
    monkeypatch.setattr('app.routers.public.schedule_reference_discovery',schedule_reference_discovery)
    monkeypatch.setattr('app.services.reference_discovery_service.ReferenceDiscoveryService',service)
    monkeypatch.setattr(worker,'ReferenceDiscoveryService',lambda session,**kw: ReferenceDiscoveryService(
        session,catalog=CATALOG,registry_factory=lambda:Registry(**providers)))
    app=FastAPI();app.include_router(router);app.dependency_overrides[get_db]=lambda:db
    return TestClient(app),topic_id,providers

def read(client, selector=SELECTOR):
    response=client.post('/api/public/trusted-references',json={'items':[selector]})
    assert response.status_code==200
    return response.json()['items'][0]['references']

@pytest.mark.parametrize('provider,identifier',[('WHO','101'),('PUBMED','123')])
def test_first_empty_worker_saves_visible_second_request_reads(db,monkeypatch,provider,identifier):
    client,topic_id,providers=harness(db,monkeypatch,[record(provider,identifier)])
    with client:
        assert read(client)==[]
        assert db.get(Job,topic_id).status=='PENDING'
        assert not any(p.queries for p in providers.values())
        assert worker.process_reference_discovery_once();db.expire_all()
        references=read(client)
        assert len(references)==1 and references[0]['provider_id']==provider
        assert db.scalar(select(State)).visible and not db.scalar(select(State)).deleted
        for table in (Membership,Source,Content,State,Job): assert db.scalar(select(func.count()).select_from(table))==1
        assert db.scalar(select(func.count()).select_from(Approval))==0
        assert db.scalar(select(func.count()).select_from(Event))==0


def test_enabling_who_refreshes_old_pubmed_only_failed_slot_once(db,monkeypatch):
    from app.medical_knowledge_models import MedicalEvidenceProviderSetting as Setting
    from app.config import AUTO_MEDICAL_KNOWLEDGE_MAX_RETRIES
    client,topic_id,_=harness(db,monkeypatch,[record()])
    db.execute(update(Setting).where(Setting.provider_id=='WHO').values(enabled=False));db.commit()
    with client:
        assert read(client)==[]
        db.execute(update(Job).where(Job.topic_id==topic_id).values(status='FAILED',attempt_count=AUTO_MEDICAL_KNOWLEDGE_MAX_RETRIES,next_retry_at=datetime.utcnow()+timedelta(days=30)));db.commit()
        assert read(client)==[] and db.get(Job,topic_id).status=='FAILED'
        db.execute(update(Setting).where(Setting.provider_id=='WHO').values(enabled=True));db.commit()
        assert read(client)==[];db.expire_all()
        assert db.get(Job,topic_id).status=='PENDING'
        assert read(client)==[] and db.scalar(select(func.count()).select_from(Job))==1
        assert worker.process_reference_discovery_once();db.expire_all()
        assert len(read(client))==1 and db.get(Job,topic_id).attempt_count==1

@pytest.mark.parametrize('fault',['fake_host','no_retrieval','unsupported_kind','mismatched_identity'])
def test_negative_who_is_not_saved_or_parent_visible(db,monkeypatch,fault):
    item=record()
    if fault=='fake_host':item=replace(item,canonical_url='https://who.int.attacker.invalid/publications/b/101')
    if fault=='no_retrieval':item=replace(item,retrieved_at=None)
    if fault=='unsupported_kind':item=replace(item,source_kind=Kind.OTHER)
    if fault=='mismatched_identity':item=replace(item,provenance={**item.provenance,'external_id':'wrong'})
    client,topic_id,_=harness(db,monkeypatch,[item])
    with client:
        assert read(client)==[];assert worker.process_reference_discovery_once();db.expire_all()
        assert read(client)==[] and db.scalar(select(func.count()).select_from(Source))==0
        assert db.get(Job,topic_id).status=='NO_RESULT'


def test_multiple_snapshots_do_not_require_proof_selection(db,monkeypatch):
    item=record();client,topic_id,_=harness(db,monkeypatch,[item])
    source=Source(provider_id='WHO',source_type='WHO',external_id=item.external_id,source_kind=item.source_kind.value,title=item.title,abstract_text=item.abstract_text,url=item.canonical_url)
    db.add(source);db.flush()
    for snapshot in (item,replace(item,evidence_text='Second provider excerpt')):
        db.add(Content(source_id=source.id,content_kind=snapshot.content_kind,content_origin=snapshot.content_origin,external_identifier=snapshot.external_id,evidence_text=snapshot.evidence_text,retrieved_at=snapshot.retrieved_at,content_sha256=snapshot.content_sha256,provenance_json=dict(snapshot.provenance)))
    db.commit()
    with client:
        assert read(client)==[];assert worker.process_reference_discovery_once();db.expire_all()
        assert len(read(client))==1 and db.scalar(select(func.count()).select_from(Content))==2
        assert db.scalar(select(func.count()).select_from(Approval))==0


def test_hidden_document_cannot_be_revived_by_rediscovery(db,monkeypatch):
    client,topic_id,_=harness(db,monkeypatch,[record()])
    with client:
        assert read(client)==[];assert worker.process_reference_discovery_once();db.expire_all()
        assert read(client)
        state=db.scalar(select(State));docs=ReferenceDocumentService(db,ReferenceTopicService(db,catalog=CATALOG))
        docs.change(topic_id,state.source_id,9990,1,visible=False)
        assert ReferenceDiscoveryService(db,catalog=CATALOG).enqueue(topic_id,manual=True,provider_ids=['WHO'])
        assert worker.process_reference_discovery_once();db.expire_all()
        assert read(client)==[] and not db.get(State,(topic_id,state.source_id)).visible
        assert db.get(State,(topic_id,state.source_id)).version==2


def test_structural_identity_drift_is_hidden_and_not_repaired(db,monkeypatch):
    client,topic_id,_=harness(db,monkeypatch,[record()])
    with client:
        assert read(client)==[];assert worker.process_reference_discovery_once();db.expire_all();assert read(client)
        db.execute(update(Source).values(url='https://attacker.invalid/101'));db.commit()
        assert read(client)==[]
        assert ReferenceDiscoveryService(db,catalog=CATALOG).enqueue(topic_id,manual=True,provider_ids=['WHO'])
        assert worker.process_reference_discovery_once();db.expire_all()
        assert read(client)==[] and db.scalar(select(Source)).url=='https://attacker.invalid/101'

@pytest.mark.parametrize('configured_email',[False,True])
def test_pubmed_requires_config_but_not_legacy_staff_only_approval(db,monkeypatch,configured_email):
    monkeypatch.setattr('app.services.reference_topic_service.NCBI_EMAIL','offline@example.invalid' if configured_email else '')
    client,topic_id,providers=harness(db,monkeypatch,[record('PUBMED','123')])
    with client:
        assert read(client)==[];assert worker.process_reference_discovery_once();db.expire_all()
        assert bool(read(client)) is configured_email
        assert bool(providers['PUBMED'].queries) is configured_email
        assert db.scalar(select(func.count()).select_from(Approval))==0
        if configured_email:assert ReferenceTopicService(db,catalog=CATALOG).detail(topic_id)['documents'][0]['visible']
        else:assert db.get(Job,topic_id).error_code=='NCBI_EMAIL_REQUIRED'

@pytest.mark.parametrize('actor_fault',['missing','inactive','parent'])
def test_old_actor_config_cannot_create_approval_events(db,monkeypatch,actor_fault):
    client,_,_=harness(db,monkeypatch,[record()])
    if actor_fault=='missing':monkeypatch.setenv('REFERENCE_DISCOVERY_AUTO_APPROVAL_ACTOR_ID','999999')
    elif actor_fault=='inactive':db.execute(update(User).where(User.id==9990).values(is_active=False));db.commit()
    else:db.execute(update(User).where(User.id==9990).values(role='parent'));db.commit()
    with client:
        assert read(client)==[];assert worker.process_reference_discovery_once();db.expire_all()
        assert len(read(client))==1 and db.scalar(select(func.count()).select_from(Event))==0

@pytest.mark.parametrize('allowlist',['','PUBMED,PMC'])
def test_old_approval_allowlist_has_no_effect_on_document_visibility(db,monkeypatch,allowlist):
    client,_,_=harness(db,monkeypatch,[record()]);monkeypatch.setenv('REFERENCE_DISCOVERY_AUTO_APPROVAL_ALLOWED_PROVIDERS',allowlist)
    with client:
        assert read(client)==[];assert worker.process_reference_discovery_once();db.expire_all()
        assert len(read(client))==1 and db.scalar(select(func.count()).select_from(Approval))==0

@pytest.mark.parametrize('factor_type,key,value,scope',[('AGE','age_group','1-5 tuổi','young child'),('SEX','gender','Nam','boys')])
@pytest.mark.parametrize('matches',[False,True])
def test_demographic_value_scope_required_before_document_is_saved(db,monkeypatch,factor_type,key,value,scope,matches):
    text=f'Other intestinal infectious diseases in children associated with {"age-specific" if factor_type=="AGE" else "sex differences"}'
    if matches:text+=' in '+scope
    selected=dict(disease_group_id='5',factor_type=factor_type,factor_key=key,factor_value=value)
    client,_,_=harness(db,monkeypatch,[record(title=text,abstract_text=text)],selected)
    with client:
        assert read(client,selected)==[];assert worker.process_reference_discovery_once();db.expire_all()
        assert bool(read(client,selected)) is matches
        assert db.scalar(select(func.count()).select_from(State))==int(matches)
