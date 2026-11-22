from dataclasses import replace
from datetime import datetime, timedelta
from concurrent.futures import ThreadPoolExecutor
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import create_engine, event, func, select, update
from sqlalchemy.orm import Session
from sqlalchemy.dialects import mssql
from sqlalchemy.schema import CreateTable
from app.database import Base, get_db
from app.models import User
from app.medical_knowledge_models import MedicalEvidenceSource as Source, MedicalEvidenceContent as Content, MedicalKnowledgeTopic as Topic, MedicalEvidenceProviderSetting as Setting
from app.parent_trusted_reference_models import ParentTrustedReferenceApproval as Approval
from app.reference_document_models import ReferenceDocumentState as State
from app.reference_discovery_models import ReferenceDiscoveryJob as Job, ReferenceTopicMetadata as Metadata
from app.reference_discovery_schemas import ReferenceTopicCreate, ReferenceTopicUpdate
from app.services.reference_discovery_service import ReferenceDiscoveryService, selector_of
from app.services.reference_topic_service import ReferenceTopicService, ReferenceTopicConflict
from app.services.medical_evidence_provider import NormalizedMedicalEvidence as Evidence, MedicalEvidenceSourceKind as Kind, MedicalEvidenceSearchResult
from app.services.trusted_reference_read_service import TrustedReferenceReadService
from app.trusted_reference_schemas import TrustedReferenceBatchRequest
from app.routers.public import router as public_router
from migrations.v019_reference_discovery import upgrade
from test_trusted_references_public import db, isolate_external_and_legacy_paths  # offline fixtures

CATALOG = {'5': 'Các bệnh nhiễm khuẩn ruột khác - Other intestinal infectious diseases'}

class Provider:
    def __init__(self, records=(), failed=False): self.records=records; self.failed=failed; self.queries=[]
    def search(self, query, max_results):
        self.queries.append((query, max_results))
        if self.failed: raise RuntimeError('private provider detail must not leak')
        return MedicalEvidenceSearchResult(len(self.records), tuple(self.records[:max_results]))
    def enrich(self, record): return record

class Registry:
    def __init__(self, **providers): self.providers=providers
    def get(self, provider_id): return self.providers[provider_id]
    def close(self): pass

@pytest.fixture(autouse=True)
def configured(monkeypatch):
    monkeypatch.setattr('app.services.reference_topic_service.NCBI_EMAIL', 'offline@example.invalid')
    monkeypatch.setattr('app.services.reference_topic_service.load_deployed_disease_options',lambda *_:tuple(CATALOG.items()))

def record(provider='WHO', identifier='101', **overrides):
    url = f'https://www.who.int/publications/b/{identifier}' if provider=='WHO' else f'https://pubmed.ncbi.nlm.nih.gov/{identifier}/'
    data=dict(provider_id=provider, external_id=identifier,
        source_kind=Kind.GUIDELINE if provider=='WHO' else Kind.RESEARCH_ARTICLE,
        title='Other intestinal infectious diseases in children associated with relative humidity and weather',
        abstract_text='Other intestinal infectious diseases in children associated with relative humidity and weather.',
        canonical_url=url, pmid=identifier if provider=='PUBMED' else None,
        content_kind='OFFICIAL_SUMMARY_EXCERPT' if provider=='WHO' else 'ABSTRACT',
        content_origin='WHO_PUBLICATIONS_API' if provider=='WHO' else 'NCBI_PUBMED',
        evidence_text='Persisted provider excerpt; not generated explanation', retrieved_at=datetime(2026,1,1),
        provenance=dict(provider_id='WHO', external_id=identifier, canonical_url=url, retrieval_surface='WHO_BIBLIO_SEARCH',
            metadata_storage_allowed=True, full_text_stored=False) if provider=='WHO' else {'pmid':identifier,'provider':'NCBI PubMed'})
    data.update(overrides);return Evidence(**data)

def setup(db, records=(), **options):
    db.add(User(id=9990, username='offline-admin', role='admin', is_active=True, password_hash='unused'))
    db.add_all([Setting(provider_id=p, workflow=w, enabled=True) for p in ('WHO','PUBMED') for w in ('AUTO','REVIEWED')])
    db.commit()
    topic=ReferenceTopicService(db,catalog=CATALOG).create(ReferenceTopicCreate(disease_group_id='5',factor_type='WEATHER',factor_key='humidity',title='Demo topic'),9990)
    providers={'WHO': Provider([r for r in records if r.provider_id=='WHO']), 'PUBMED':Provider([r for r in records if r.provider_id=='PUBMED'])}
    service=ReferenceDiscoveryService(db,catalog=CATALOG,registry_factory=lambda:Registry(**providers),**options)
    return service,topic['id'],providers

def visible(db):
    request=TrustedReferenceBatchRequest(items=[dict(disease_group_id='5',factor_type='WEATHER',factor_key='humidity',factor_value=None)])
    return TrustedReferenceReadService(db).read_batch(request).items[0].references

def test_parent_miss_schedules_after_response_without_external_search(db, monkeypatch):
    service,topic_id,providers=setup(db,[record()])
    from app.services.reference_discovery_service import schedule_reference_discovery
    monkeypatch.setattr("app.routers.public.schedule_reference_discovery", schedule_reference_discovery)
    monkeypatch.setattr('app.services.reference_discovery_service.ReferenceDiscoveryService',lambda session:ReferenceDiscoveryService(session,catalog=CATALOG))
    app=FastAPI();app.include_router(public_router);app.dependency_overrides[get_db]=lambda:db
    with TestClient(app) as client:
        response=client.post('/api/public/trusted-references',json={'items':[dict(disease_group_id='5',factor_type='WEATHER',factor_key='humidity',factor_value=None)]})
    assert response.status_code==200 and response.json()['items'][0]['references']==[]
    assert db.get(Job,topic_id).status=='PENDING'
    assert all(not p.queries for p in providers.values())


def test_repeated_requests_dedupe(db):
    service,topic_id,_=setup(db)
    assert service.enqueue(topic_id)
    assert not any(service.enqueue(topic_id) for _ in range(100))
    assert db.scalar(select(func.count()).select_from(Job))==1


def test_worker_claim_is_atomic(db):
    service,topic_id,_=setup(db);service.enqueue(topic_id)
    assert service.claim() and not service.claim()


def test_one_job_slot_with_100_concurrent_sessions(tmp_path):
    engine=create_engine(f"sqlite:///{tmp_path / 'jobs.db'}",connect_args={'check_same_thread':False,'timeout':30})
    Base.metadata.create_all(engine)
    with Session(engine) as session:
        service,topic_id,_=setup(session)
    def enqueue(_):
        with Session(engine) as session:
            return ReferenceDiscoveryService(session,catalog=CATALOG).enqueue(topic_id)
    with ThreadPoolExecutor(max_workers=8) as pool:
        assert sum(pool.map(enqueue,range(100)))==1
    with Session(engine) as session:
        assert session.scalar(select(func.count()).select_from(Job))==1
    engine.dispose()


def test_concurrent_topics_reuse_one_source_and_snapshot(tmp_path):
    engine=create_engine(f"sqlite:///{tmp_path / 'source-dedupe.db'}",connect_args={'check_same_thread':False,'timeout':30})
    Base.metadata.create_all(engine)
    item=record(title='Other intestinal infectious diseases in children associated with relative humidity and ambient temperature',
        abstract_text='Other intestinal infectious diseases in children associated with relative humidity and ambient temperature.')
    with Session(engine) as session:
        service,first,_=setup(session,[item])
        second=ReferenceTopicService(session,catalog=CATALOG).create(ReferenceTopicCreate(
            disease_group_id='5',factor_type='WEATHER',factor_key='temperature'),9990)['id']
        service.enqueue(first);service.enqueue(second)
    def run(_):
        with Session(engine) as session:
            return ReferenceDiscoveryService(session,catalog=CATALOG,
                registry_factory=lambda:Registry(WHO=Provider([item]),PUBMED=Provider())).process_once()
    with ThreadPoolExecutor(max_workers=2) as pool:
        assert all(pool.map(run,range(2)))
    with Session(engine) as session:
        assert session.scalar(select(func.count()).select_from(Source))==1
        assert session.scalar(select(func.count()).select_from(Content))==1
        assert session.scalar(select(func.count()).select_from(State))==2
        assert all(row.status=='SUCCEEDED' for row in session.scalars(select(Job)))
    engine.dispose()


def test_provider_failure_does_not_affect_parent_and_has_backoff(db):
    service,topic_id,providers=setup(db);providers['WHO'].failed=True;providers['PUBMED'].failed=True
    service.enqueue(topic_id);assert service.process_once()
    job=db.get(Job,topic_id);assert job.status=='FAILED' and job.next_retry_at>datetime.utcnow()
    assert not service.enqueue(topic_id,manual=True,provider_ids=['WHO'])
    assert visible(db)==[]
    assert 'private' not in str(job.diagnostics)


def test_failover_retains_other_provider_results(db):
    service,topic_id,providers=setup(db,[record()]);providers['PUBMED'].failed=True
    service.enqueue(topic_id);service.process_once()
    assert db.get(Job,topic_id).status=='SUCCEEDED'
    assert db.scalar(select(func.count()).select_from(Source))==1


def test_auto_discovered_who_defaults_visible(db):
    service,topic_id,_=setup(db,[record()]);service.enqueue(topic_id);service.process_once()
    assert db.scalar(select(State)).visible and len(visible(db))==1


def test_visible_document_never_requires_approval(db):
    service,topic_id,_=setup(db,[record()])
    service.enqueue(topic_id);service.process_once()
    assert db.scalar(select(Approval)) is None and db.scalar(select(State)).visible
    assert len(visible(db))==1

@pytest.mark.parametrize('fault',['host','provider','provenance','relevance','factor','pediatric','retrieval'])
def test_strict_gates_reject_bad_candidates(db,fault):
    item=record()
    if fault=='host':item=replace(item,canonical_url='https://who.int.attacker.invalid/publications/b/101')
    if fault=='provider':item=replace(item,provider_id='OTHER')
    if fault=='provenance':item=replace(item,provenance={'provider_id':'WHO'})
    if fault=='relevance':item=replace(item,title='Children with influenza associated with weather humidity',abstract_text='Influenza weather humidity in children')
    if fault=='factor':item=replace(item,title='Other intestinal infectious diseases in children',abstract_text='Other intestinal infectious diseases in children')
    if fault=='pediatric':item=replace(item,title='Other intestinal infectious diseases associated with weather humidity',abstract_text='Other intestinal infectious diseases associated with weather humidity')
    if fault=='retrieval':item=replace(item,retrieved_at=None)
    service,topic_id,providers=setup(db)
    providers['WHO'].records=[item]
    service.enqueue(topic_id);service.process_once()
    assert db.scalar(select(func.count()).select_from(Source))==0
    assert visible(db)==[]


def test_valid_pubmed_visible_without_legacy_staff_only_rule(db):
    service,topic_id,_=setup(db,[record('PUBMED','123')])
    service.enqueue(topic_id);service.process_once()
    assert db.scalar(select(Source)).provider_id=='PUBMED'
    assert db.scalar(select(Approval)) is None and len(visible(db))==1


def test_duplicate_source_reused_without_extra_event(db):
    service,topic_id,_=setup(db,[record(),record()]);service.enqueue(topic_id);service.process_once()
    service.enqueue(topic_id,manual=True,provider_ids=['WHO'],keyword='children');service.process_once()
    assert db.scalar(select(func.count()).select_from(Source))==1
    assert db.scalar(select(func.count()).select_from(Content))==1
    assert db.scalar(select(func.count()).select_from(State))==1


def test_multiple_snapshots_do_not_require_approval_selection(db):
    service,topic_id,_=setup(db,[record()])
    service.enqueue(topic_id);service.process_once()
    source=db.scalar(select(Source));proof=db.scalar(select(Content))
    # Reuse the exact metadata with a distinct persisted snapshot.
    db.add(Content(source_id=source.id,content_kind=proof.content_kind,content_origin=proof.content_origin,
        external_identifier=proof.external_identifier,evidence_text='Second snapshot',retrieved_at=datetime(2026,1,2),
        content_sha256='b'*64,provenance_json=proof.provenance_json))
    db.commit()
    assert db.scalar(select(Approval)) is None
    assert len(visible(db))==1 and db.scalar(select(State)).visible


def test_structurally_invalid_source_is_hidden(db):
    service,topic_id,_=setup(db,[record()])
    service.enqueue(topic_id);service.process_once();assert visible(db)
    db.execute(update(Source).values(url='https://attacker.invalid/source'));db.commit()
    assert visible(db)==[]


def test_archive_keeps_relations_and_stops_jobs(db):
    service,topic_id,_=setup(db,[record()])
    service.enqueue(topic_id);service.process_once();assert visible(db)
    metadata=ReferenceTopicUpdate(expected_version=1,title='Archived',note='',archived=True)
    service.topics.edit(topic_id,metadata,9990)
    assert not service.enqueue(topic_id,manual=True,provider_ids=['WHO']) and visible(db)==[]
    assert db.scalar(select(func.count()).select_from(Source))==1
    assert db.scalar(select(func.count()).select_from(State))==1


def test_metadata_cas_preserves_canonical_selector(db):
    service,topic_id,_=setup(db)
    request=ReferenceTopicUpdate(expected_version=1,title='Updated',note='Staff note',archived=False)
    service.topics.edit(topic_id,request,9990)
    with pytest.raises(ReferenceTopicConflict):service.topics.edit(topic_id,request,9990)
    assert selector_of(db.get(Topic,topic_id)).factor_key=='humidity'
    assert service.topics.list(search='Updated')['total']==1


def test_manual_search_uses_same_query_filter_and_bounded_provider(db):
    service,topic_id,providers=setup(db,[record('PUBMED','123')]);service.enqueue(topic_id,manual=True,provider_ids=['PUBMED'],keyword='climate')
    service.process_once();query,limit=providers['PUBMED'].queries[0]
    assert 'Other intestinal infectious diseases' in query and 'humidity' in query and 'Child' in query and 'climate' in query
    assert limit==5 and db.scalar(select(Source)).provider_id=='PUBMED'


def test_missing_ncbi_configuration_is_observable(db,monkeypatch):
    service,topic_id,providers=setup(db);monkeypatch.setattr('app.services.reference_topic_service.NCBI_EMAIL',None)
    from app.services.reference_discovery_service import ReferenceSchedulingError
    with pytest.raises(ReferenceSchedulingError) as error:
        service.enqueue(topic_id,manual=True,provider_ids=['PUBMED'])
    assert error.value.code=='PUBMED_NOT_READY'
    assert db.scalar(select(func.count()).select_from(Job))==0
    service.enqueue(topic_id,provider_ids=['PUBMED']);service.process_once()
    assert db.get(Job,topic_id).error_code=='NCBI_EMAIL_REQUIRED' and not providers['PUBMED'].queries


def test_migration_repeat_and_mssql_ddl(db):
    upgrade(db.bind);upgrade(db.bind)
    for model in [Metadata,Job]:
        assert 'CREATE TABLE' in str(CreateTable(model.__table__).compile(dialect=mssql.dialect()))
    assert db.scalar(select(func.count()).select_from(Job))==0


@pytest.mark.parametrize('fault',['missing','inactive','role'])
def test_automatic_discovery_does_not_impersonate_an_approval_actor(db,fault):
    service,topic_id,_=setup(db,[record()])
    if fault=='missing':assert db.get(User,9991) is None
    else:
        user=db.get(User,9990)
        if fault=='inactive':user.is_active=False
        else:user.role='parent'
        db.commit()
    service.enqueue(topic_id);service.process_once()
    assert db.scalar(select(Approval)) is None and len(visible(db))==1


def test_archive_during_provider_io_fences_persistence(db):
    service,topic_id,providers=setup(db,[record()])
    def archive(record):
        service.topics.edit(topic_id,ReferenceTopicUpdate(expected_version=1,title='Archived',note='',archived=True),9990)
        return record
    providers['WHO'].enrich=archive
    service.enqueue(topic_id);service.process_once()
    assert db.scalar(select(func.count()).select_from(Source))==0
    assert not service.enqueue(topic_id)


def test_expired_lease_can_be_reclaimed_and_old_worker_is_fenced(db):
    service,topic_id,_=setup(db);service.enqueue(topic_id);_,old=service.claim()
    db.execute(update(Job).where(Job.topic_id==topic_id).values(lease_until=datetime.utcnow()-timedelta(seconds=1)));db.commit()
    _,current=service.claim()
    assert current!=old and not service._lease(topic_id,old)
    db.rollback()


@pytest.mark.parametrize('role',['anonymous','parent','staff','admin'])
def test_topic_api_auth_boundary(db,monkeypatch,role):
    from app.routers.reference_discovery import router
    from app.security import create_access_token
    from app.services import reference_topic_service
    monkeypatch.setattr(reference_topic_service,'load_deployed_disease_options',lambda *_:tuple(CATALOG.items()))
    user=User(username='api-user',role='parent' if role=='anonymous' else role,is_active=True,password_hash='unused')
    db.add(user);db.commit()
    app=FastAPI();app.include_router(router);app.dependency_overrides[get_db]=lambda:db
    headers={} if role=='anonymous' else {'Authorization':'Bearer '+create_access_token({'sub':user.username,'role':'admin'})}
    with TestClient(app) as client:
        response=client.get('/api/medical-knowledge/reference-topics',headers=headers)
        assert response.status_code==({'anonymous':401,'parent':403,'staff':403,'admin':200}[role])
        if role == 'admin':
            created=client.post('/api/medical-knowledge/reference-topics',headers=headers,json=dict(disease_group_id='5',factor_type='WEATHER',factor_key='humidity',title='Staff topic'))
            assert created.status_code==201
            assert client.get(f"/api/medical-knowledge/reference-topics/{created.json()['id']}",headers=headers).status_code==200
            assert client.post(f"/api/medical-knowledge/reference-topics/{created.json()['id']}/search",headers=headers,json={'provider_ids':['CDC']}).status_code==422


def test_retry_budget_limits_crash_recovery(db):
    from app.config import AUTO_MEDICAL_KNOWLEDGE_MAX_RETRIES
    service,topic_id,_=setup(db);service.enqueue(topic_id);service.claim()
    db.execute(update(Job).where(Job.topic_id==topic_id).values(attempt_count=AUTO_MEDICAL_KNOWLEDGE_MAX_RETRIES,lease_until=datetime.utcnow()-timedelta(seconds=1)));db.commit()
    assert service.claim() is None
    assert db.get(Job,topic_id).status=='FAILED'
    assert db.get(Job,topic_id).error_code=='RETRY_BUDGET_EXHAUSTED'
