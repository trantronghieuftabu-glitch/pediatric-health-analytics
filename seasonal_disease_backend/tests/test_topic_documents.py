"""Production document workflows, real HTTP/auth/DB, offline provider adapters."""
from dataclasses import replace
from datetime import datetime, timedelta
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import func, select, update
from app.database import get_db
from app.security import create_access_token
from app.routers.public import router as public_router
from app.routers.reference_discovery import router as admin_router
from app.reference_document_models import ReferenceDocumentState as State
from app.medical_knowledge_models import MedicalKnowledgeTopicSource as Membership
from app.services.reference_document_service import ReferenceDocumentService
from app.services.reference_discovery_service import ReferenceDiscoveryService, ReferenceSchedulingError, schedule_reference_discovery
from app.services.reference_topic_service import ReferenceTopicService
from app.services import reference_discovery_worker as worker
from test_reference_discovery import db, configured, isolate_external_and_legacy_paths, setup, record, CATALOG, Registry, Source, Content, Approval, Job, User
from test_trusted_references_public import read_guard

SELECTOR = dict(disease_group_id='5', factor_type='WEATHER', factor_key='humidity', factor_value=None)
BASE = '/api/medical-knowledge/reference-topics'


def harness(db, monkeypatch, records=()):
    service, topic_id, providers = setup(db, records)
    monkeypatch.setattr('app.services.reference_topic_service.load_deployed_disease_options', lambda *_: tuple(CATALOG.items()))
    monkeypatch.setattr('app.routers.reference_discovery.ReferenceDiscoveryService', lambda session: ReferenceDiscoveryService(session, catalog=CATALOG, registry_factory=lambda: Registry(**providers)))
    app = FastAPI(); app.include_router(public_router); app.include_router(admin_router)
    app.dependency_overrides[get_db] = lambda: db
    return TestClient(app), {'Authorization': 'Bearer ' + create_access_token({'sub': 'offline-admin'})}, service, topic_id, providers


def read(client):
    response = client.post('/api/public/trusted-references', json={'items': [SELECTOR]})
    assert response.status_code == 200
    return response.json()['items'][0]['references']


@pytest.mark.parametrize('provider,identity', [('WHO','101'),('PUBMED','123')])
def test_admin_preview_add_hide_show_delete_and_auto_cannot_restore(db, monkeypatch, provider, identity):
    client, headers, service, topic_id, providers = harness(db, monkeypatch, [record(provider,identity)])
    with client:
        assert read(client) == []
        preview = client.post(f'{BASE}/{topic_id}/documents/search', headers=headers, json={'provider_ids':[provider]})
        assert preview.status_code == 200
        candidate = preview.json()['documents'][0]
        assert not candidate['added'] and not candidate['visible']
        assert read(client) == [] and db.scalar(select(func.count()).select_from(Membership)) == 0
        response = client.post(f'{BASE}/{topic_id}/documents', headers=headers, json={'source_id':candidate['source_id']})
        assert response.status_code == 201 and response.json()['visible']
        document = response.json()
        assert read(client)[0]['source_id'] == document['source_id']
        assert read(client)[0]['provider_id'] == provider
        assert db.scalar(select(func.count()).select_from(Approval)) == 0
        path = f"{BASE}/{topic_id}/documents/{document['source_id']}"
        hidden = client.patch(path, headers=headers, json={'expected_version':1,'visible':False})
        assert hidden.status_code == 200 and read(client) == []
        assert service.enqueue(topic_id,manual=True,provider_ids=[provider]); assert service.process_once()
        assert read(client) == [] and not db.get(State,(topic_id,document['source_id'])).visible
        shown = client.patch(path, headers=headers, json={'expected_version':2,'visible':True})
        assert shown.status_code == 200 and read(client)
        deleted = client.delete(path+'?expected_version=3', headers=headers)
        assert deleted.status_code == 200 and read(client) == []
        assert service.enqueue(topic_id,manual=True,provider_ids=[provider]); assert service.process_once()
        assert read(client) == [] and db.get(State,(topic_id,document['source_id'])).deleted
        detail = client.get(f'{BASE}/{topic_id}',headers=headers).json()
        assert detail['documents'] == [] and 'curation' not in detail
        assert db.scalar(select(func.count()).select_from(Source)) == 1
        assert db.scalar(select(func.count()).select_from(Membership)) == 1


@pytest.mark.parametrize('provider,identity', [('WHO','101'),('PUBMED','123')])
def test_parent_miss_after_response_worker_saved_visible_without_approval(db, monkeypatch, provider, identity):
    client, _, _, topic_id, providers = harness(db, monkeypatch, [record(provider,identity)])
    monkeypatch.setattr('app.routers.public.schedule_reference_discovery', schedule_reference_discovery)
    monkeypatch.setattr('app.services.reference_discovery_service.ReferenceDiscoveryService', lambda session: ReferenceDiscoveryService(session,catalog=CATALOG))
    from sqlalchemy.orm import sessionmaker
    monkeypatch.setattr(worker, 'SessionLocal', sessionmaker(bind=db.bind))
    monkeypatch.setattr(worker, 'ReferenceDiscoveryService', lambda session: ReferenceDiscoveryService(session,catalog=CATALOG,registry_factory=lambda:Registry(**providers)))
    with client:
        assert read(client) == []
        assert all(not p.queries for p in providers.values())  # Parent never waits for provider I/O.
        assert db.get(Job,topic_id).status == 'PENDING'
        for _ in range(10): assert read(client) == []
        assert db.scalar(select(func.count()).select_from(Job)) == 1
        assert worker.process_reference_discovery_once(); db.expire_all()
        assert len(read(client)) == 1 and read(client)[0]['provider_id'] == provider
        assert db.scalar(select(State)).visible
        assert db.scalar(select(func.count()).select_from(Approval)) == 0


@pytest.mark.parametrize('fault', ['disease','factor','pediatric','host','provider','kind','provenance','identity','query_credentials'])
@pytest.mark.parametrize('manual',[False,True])
def test_shared_strict_acceptance_rejects_unrelated_or_invalid_candidates(db,monkeypatch,fault,manual):
    item = record()
    if fault == 'disease': item=replace(item,title='Influenza in children with humidity',abstract_text='Influenza in children with humidity')
    if fault == 'factor': item=replace(item,title='Other intestinal infectious diseases in children',abstract_text='Other intestinal infectious diseases in children')
    if fault == 'pediatric': item=replace(item,title='Other intestinal infectious diseases with humidity',abstract_text='Other intestinal infectious diseases with humidity')
    if fault == 'host': item=replace(item,canonical_url='https://who.int.attacker.invalid/publications/b/101')
    if fault == 'provider': item=replace(item,provider_id='OTHER')
    if fault == 'kind':
        from app.services.medical_evidence_provider import MedicalEvidenceSourceKind
        item=replace(item,source_kind=MedicalEvidenceSourceKind.OTHER)
    if fault == 'provenance': item=replace(item,provenance={})
    if fault == 'identity': item=replace(item,provenance={**item.provenance,'external_id':'wrong'})
    if fault == 'query_credentials': item=replace(item,canonical_url=item.canonical_url+'?api_key=private')
    _,_,service,topic_id,providers=harness(db,monkeypatch)
    providers['WHO'].records=[item]
    if manual: assert service.manual_search(topic_id,['WHO'])['documents'] == []
    else: service.enqueue(topic_id); assert service.process_once()
    assert db.scalar(select(func.count()).select_from(Source)) == 0
    assert db.scalar(select(func.count()).select_from(State)) == 0


def test_who_metadata_only_is_a_document_without_generated_body_or_proof(db,monkeypatch):
    item=replace(record(),evidence_text=None,content_kind=None,content_origin=None)
    client,_,service,topic_id,_=harness(db,monkeypatch,[item])
    service.enqueue(topic_id);service.process_once()
    with client: assert read(client)[0]['provider_id']=='WHO'
    assert db.scalar(select(func.count()).select_from(Content))==0
    assert db.scalar(select(func.count()).select_from(Approval))==0


def test_actual_pmc_enrichment_provenance_remains_eligible(db,monkeypatch):
    item=replace(record('PUBMED','123'),pmcid='PMC123',content_kind='PMC_FULL_TEXT_EXCERPT',content_origin='NCBI_PMC',
        provenance={'provider':'NCBI PMC','pmid':'123','pmcid':'PMC123'})
    client,headers,_,topic_id,_=harness(db,monkeypatch,[item])
    with client:
        response=client.post(f'{BASE}/{topic_id}/documents/search',headers=headers,json={'provider_ids':['PUBMED']})
        candidate=response.json()['documents'][0]
        assert client.post(f'{BASE}/{topic_id}/documents',headers=headers,json={'source_id':candidate['source_id']}).status_code==201
        assert read(client)[0]['provider_id']=='PUBMED'


def test_manual_and_auto_build_identical_query_and_never_duplicate_active_job(db,monkeypatch):
    _,_,service,topic_id,providers=harness(db,monkeypatch,[record('PUBMED','123')])
    assert service.manual_search(topic_id,['PUBMED'],'climate')['documents']
    manual_query=providers['PUBMED'].queries[-1]
    assert service.enqueue(topic_id,manual=True,provider_ids=['PUBMED'],keyword='climate')
    _,token=service.claim()
    with pytest.raises(ReferenceSchedulingError,match='đang'): service.manual_search(topic_id,['PUBMED'])
    service._run_claim(topic_id,token)
    assert manual_query == providers['PUBMED'].queries[-1]
    assert db.scalar(select(func.count()).select_from(Job))==1


def test_document_cas_and_deleted_readd_require_explicit_current_version(db,monkeypatch):
    client,headers,_,topic_id,_=harness(db,monkeypatch,[record()])
    with client:
        candidate=client.post(f'{BASE}/{topic_id}/documents/search',headers=headers,json={'provider_ids':['WHO']}).json()['documents'][0]
        source_id=candidate['source_id'];base=f'{BASE}/{topic_id}/documents'
        assert client.post(base,headers=headers,json={'source_id':source_id}).status_code==201
        assert client.patch(base+f'/{source_id}',headers=headers,json={'expected_version':99,'visible':False}).status_code==409
        assert read(client)
        assert client.delete(base+f'/{source_id}?expected_version=1',headers=headers).status_code==200
        assert client.post(base,headers=headers,json={'source_id':source_id}).status_code==409
        assert client.post(base,headers=headers,json={'source_id':source_id,'expected_version':2}).status_code==201
        assert read(client)


def test_deleted_readd_cas_rejects_a_stale_orm_identity_map(tmp_path):
    from sqlalchemy import create_engine
    from sqlalchemy.orm import Session
    from app.database import Base
    from app.services.reference_topic_service import ReferenceTopicConflict
    engine=create_engine(f"sqlite:///{tmp_path/'cas.db'}")
    Base.metadata.create_all(engine)
    with Session(engine,expire_on_commit=False) as db:
        service,topic_id,_=setup(db,[record()])
        source_id=service.manual_search(topic_id,['WHO'])['documents'][0]['source_id']
        docs=ReferenceDocumentService(db,service.topics)
        docs.add(topic_id,source_id,9990)
        docs.change(topic_id,source_id,9990,1,delete=True)
        stale=db.get(State,(topic_id,source_id));assert stale.version==2
        with engine.begin() as connection:
            connection.execute(update(State).where(State.topic_id==topic_id,State.source_id==source_id).values(version=3))
        with pytest.raises(ReferenceTopicConflict):docs.add(topic_id,source_id,9990,expected_version=2)
        db.rollback();db.expire_all()
        assert db.get(State,(topic_id,source_id)).deleted
    engine.dispose()


def test_add_revalidates_topic_relevance_and_current_stored_identity(db,monkeypatch):
    client,headers,_,topic_id,_=harness(db,monkeypatch,[record()])
    with client:
        candidate=client.post(f'{BASE}/{topic_id}/documents/search',headers=headers,json={'provider_ids':['WHO']}).json()['documents'][0]
        db.execute(update(Source).values(url='https://attacker.invalid/101'));db.commit()
        response=client.post(f'{BASE}/{topic_id}/documents',headers=headers,json={'source_id':candidate['source_id']})
        assert response.status_code==422 and read(client)==[]


@pytest.mark.parametrize('role',['anonymous','parent','staff','admin'])
def test_admin_management_boundary_including_spoofed_role_claim(db,monkeypatch,role):
    client,_,_,topic_id,_=harness(db,monkeypatch)
    db.add(User(username='boundary',role='parent' if role=='anonymous' else role,is_active=True,password_hash='unused'));db.commit()
    headers={} if role=='anonymous' else {'Authorization':'Bearer '+create_access_token({'sub':'boundary','role':'admin'})}
    with client:
        assert client.get(BASE,headers=headers).status_code==({'anonymous':401,'parent':403,'staff':403,'admin':200}[role])
        if role!='admin':
            assert client.post(f'{BASE}/{topic_id}/documents/search',headers=headers,json={'provider_ids':['WHO']}).status_code in {401,403}


def test_topic_delete_fences_jobs_and_keeps_domain_data(db,monkeypatch):
    client,headers,service,topic_id,_=harness(db,monkeypatch,[record()])
    service.enqueue(topic_id);service.process_once()
    with client:
        assert read(client)
        assert client.delete(f'{BASE}/{topic_id}?expected_version=1',headers=headers).status_code==200
        assert not service.enqueue(topic_id) and read(client)==[]
        assert client.get(BASE,headers=headers).json()['items']==[]
        assert db.scalar(select(func.count()).select_from(Source))==1
        assert db.scalar(select(func.count()).select_from(State))==1


def test_reader_no_autoflush_no_approval_or_provider_dependency(db,monkeypatch):
    from app.services.trusted_reference_read_service import TrustedReferenceReadService
    from app.trusted_reference_schemas import TrustedReferenceBatchRequest
    from app.services import parent_trusted_reference_curation_service as legacy
    _,_,service,topic_id,_=harness(db,monkeypatch,[record('PUBMED','123')])
    monkeypatch.setattr(legacy.ParentTrustedReferenceCurationService,'approve',lambda *_args,**_kw:pytest.fail('approval must be disconnected'))
    service.enqueue(topic_id);service.process_once()
    with read_guard(db):
        result=TrustedReferenceReadService(db).read_batch(TrustedReferenceBatchRequest(items=[SELECTOR]))
        assert result.items[0].references[0].provider_id=='PUBMED'


def test_preview_owner_and_crashed_preview_recovery_never_add_membership(db,monkeypatch):
    _,_,service,topic_id,_=harness(db,monkeypatch,[record()])
    assert service.enqueue(topic_id,manual=True,provider_ids=['WHO'],preview=True)
    assert service.claim() is None
    db.execute(update(Job).values(lease_until=datetime.utcnow()-timedelta(seconds=1)));db.commit()
    assert service.process_once()
    assert db.scalar(select(func.count()).select_from(Source))==1
    assert db.scalar(select(func.count()).select_from(Membership))==0


def test_document_mutations_do_not_change_real_model_ranking_shap_or_explanation(db,monkeypatch,runtime_service,registry):
    _,_,service,topic_id,_=harness(db,monkeypatch,[record('PUBMED','123')])
    # Fixed manual weather is sufficient for isolation; no training split/data
    # pipeline is required or read, and no weather provider is contacted.
    from datetime import date
    weather={name:75.0 if 'humidity' in name else 30.0 if 'temperature' in name else 1.0 for name in runtime_service.feature_builder.weather_features}
    age=next(iter(registry.category_mappings['age_group']))
    gender=next(iter(registry.category_mappings['gender']))
    def predict():
        return runtime_service.predict(age_group=age,gender=gender,top_k=5,
            weather=weather,latitude=None,longitude=None,target_date=date(2026,10,9))['predictions']
    baseline=predict()
    candidate=service.manual_search(topic_id,['PUBMED'])['documents'][0]
    docs=ReferenceDocumentService(db,service.topics)
    docs.add(topic_id,candidate['source_id'],9990)
    assert predict()==baseline
    docs.change(topic_id,candidate['source_id'],9990,1,visible=False)
    assert predict()==baseline
    docs.change(topic_id,candidate['source_id'],9990,2,visible=True)
    assert predict()==baseline
    docs.change(topic_id,candidate['source_id'],9990,3,delete=True)
    assert predict()==baseline
