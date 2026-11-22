"""R02 HTTP, policy, visibility, manual provenance and explicit migration; offline."""
from dataclasses import replace
import hashlib
import json
from pathlib import Path
import sqlite3
import pytest
from sqlalchemy import select, func, create_engine, inspect
from sqlalchemy.orm import Session
from sqlalchemy.schema import CreateTable
from sqlalchemy.dialects import mssql
from app.bibliography_models import TABLES, BibliographySettings, BibliographyTopicVisibility, BibliographyManualLink, BibliographyEvent
from app.bibliography_schemas import ManualBibliographyLink
from app.models import UserPermission
from app.services.bibliography_policy import evaluate_record, BibliographyDecision
from app.services.bibliography_controls import change_global, change_topic, global_state
from app.bibliography_schemas import BibliographyPauseUpdate, TopicVisibilityUpdate
from app.reference_discovery_schemas import ReferenceTopicCreate
from app.services.reference_topic_service import ReferenceTopicService
from app.services.reference_document_service import ReferenceDocumentService
from app.services.trusted_reference_read_service import TrustedReferenceReadService
from app.trusted_reference_schemas import TrustedReferenceBatchRequest
from app.security import create_access_token
from migrations.v023_automatic_bibliography import upgrade
from test_topic_documents import harness, read, BASE, SELECTOR
from test_reference_discovery import db, configured, isolate_external_and_legacy_paths, record, CATALOG, Source, State, User


def manual_request(**overrides):
    data=dict(title="Hướng dẫn từ tổ chức chuyên môn",url="https://hospital.example/child-care",organization="Bệnh viện thử nghiệm",
        description="Nguồn đọc thêm",confirms_topic_relevance=True)
    data.update(overrides)
    return data


def test_global_pause_preserves_individual_states_and_bypasses_no_policy(db,monkeypatch):
    client,headers,service,topic_id,_=harness(db,monkeypatch,[record()])
    service.enqueue(topic_id);service.process_once()
    before=db.scalar(select(State));before_version=before.version
    with client:
        assert read(client)
        response=client.get(BASE+'/settings',headers=headers);assert response.status_code==200
        version=response.json()['version']
        paused=client.patch(BASE+'/settings',headers=headers,json={'paused':True,'expected_version':version})
        assert paused.status_code==200 and paused.json()['paused']
        assert read(client)==[]
        assert db.scalar(select(State)).visible and db.scalar(select(State)).version==before_version
        assert client.patch(BASE+'/settings',headers=headers,json={'paused':False,'expected_version':version}).status_code==409
        assert client.patch(BASE+'/settings',headers=headers,json={'paused':False,'expected_version':paused.json()['version']}).status_code==200
        assert read(client)
        history=client.get(BASE+'/settings/history',headers=headers).json()['events']
        assert sum(event['action']=='GLOBAL_PAUSE' for event in history)==2
        assert all(event['actor_id']==9990 for event in history if event['action']=='GLOBAL_PAUSE')
        response=client.post('/api/public/trusted-references',json={'items':[SELECTOR]})
        assert 'no-store' in response.headers['cache-control']


def test_topic_pause_is_independent_and_worker_cannot_reenable_it(db,monkeypatch):
    client,headers,service,topic_id,_=harness(db,monkeypatch,[record()])
    service.enqueue(topic_id);service.process_once()
    with client:
        assert client.patch(f'{BASE}/{topic_id}/visibility',headers=headers,json={'enabled':False,'expected_version':0}).status_code==200
        assert read(client)==[] and db.scalar(select(State)).visible
        service.enqueue(topic_id,manual=True);service.process_once()
        assert read(client)==[] and not db.get(BibliographyTopicVisibility,topic_id).enabled
        assert client.patch(f'{BASE}/{topic_id}/visibility',headers=headers,json={'enabled':True,'expected_version':0}).status_code==409
        assert client.patch(f'{BASE}/{topic_id}/visibility',headers=headers,json={'enabled':True,'expected_version':1}).status_code==200
        assert read(client)
        detail=client.get(f'{BASE}/{topic_id}',headers=headers).json()
        assert detail['enabled'] and detail['documents_on']==1 and detail['documents_off']==0


def test_manual_links_attest_per_topic_dedupe_and_never_fetch_url(db,monkeypatch):
    client,headers,service,topic_id,_=harness(db,monkeypatch)
    second=ReferenceTopicService(db,catalog=CATALOG).create(ReferenceTopicCreate(disease_group_id='5',factor_type='WEATHER',factor_key='wind'),9990)['id']
    with client:
        first=client.post(f'{BASE}/{topic_id}/documents/manual',headers=headers,json=manual_request())
        assert first.status_code==201,first.text
        sid=first.json()['source_id'];assert read(client)[0]['source_type']=='Bệnh viện thử nghiệm'
        again=client.post(f'{BASE}/{topic_id}/documents/manual',headers=headers,json=manual_request())
        assert again.status_code==201 and again.json()['source_id']==sid
        assert client.post(f'{BASE}/{second}/documents/manual',headers=headers,json=manual_request()).status_code==201
        assert db.scalar(select(func.count()).select_from(Source))==1
        assert db.scalar(select(func.count()).select_from(BibliographyManualLink))==2
        assert client.patch(f'{BASE}/{topic_id}/documents/{sid}',headers=headers,json={'visible':False,'expected_version':1}).status_code==200
        assert read(client)==[]
        other=client.post('/api/public/trusted-references',json={'items':[{**SELECTOR,'factor_key':'wind'}]}).json()['items'][0]['references']
        assert len(other)==1
        assert db.get(State,(second,sid)).visible
        assert client.delete(f'{BASE}/{second}/documents/{sid}?expected_version=1',headers=headers).status_code==200
        assert client.post(f'{BASE}/{second}/documents/manual',headers=headers,json=manual_request()).status_code==409
        change_global(db,BibliographyPauseUpdate(paused=True,expected_version=0),9990)
        change_global(db,BibliographyPauseUpdate(paused=False,expected_version=1),9990)
        assert read(client)==[] and not db.get(State,(topic_id,sid)).visible and db.get(State,(second,sid)).deleted


@pytest.mark.parametrize('url',['javascript:alert(1)','http://example.org/a','https://u:p@example.org/a','https://127.0.0.1/a','https://localhost/a','https://example.org/a?api_key=secret','https://example.org/%0Afoo','https://example.org/\\bad'])
def test_manual_bad_urls_are_rejected(url):
    with pytest.raises(ValueError):ManualBibliographyLink(**manual_request(url=url))


@pytest.mark.parametrize('overrides',[{'title':' '},{'title':'<script>alert(1)</script>'},{'organization':''},{'confirms_topic_relevance':'yes'},{'url':'https://example.org/a','extra':'forged'}])
def test_manual_input_is_strict_plain_text(overrides):
    data=manual_request();data.update(overrides)
    with pytest.raises(ValueError):ManualBibliographyLink(**data)


def test_manual_confirmation_and_fingerprint_cannot_be_forged(db,monkeypatch):
    client,headers,service,topic_id,_=harness(db,monkeypatch)
    with client:
        data=manual_request();data['confirms_topic_relevance']=False
        assert client.post(f'{BASE}/{topic_id}/documents/manual',headers=headers,json=data).status_code==422
        response=client.post(f'{BASE}/{topic_id}/documents/manual',headers=headers,json=manual_request());assert response.status_code==201
        source=db.get(Source,response.json()['source_id']);source.title='Changed stored identity';db.commit()
        assert read(client)==[]


@pytest.mark.parametrize('role,granted,expected',[('staff',False,403),('staff',True,200),('parent',True,403)])
def test_manager_permission_is_required_and_pause_is_admin_only(db,monkeypatch,role,granted,expected):
    client,_,_,topic_id,_=harness(db,monkeypatch)
    user=User(username='manager-test',password_hash='unused',is_active=True,role=role);db.add(user);db.flush()
    if granted:db.add(UserPermission(user_id=user.id,permission_code='feature.medical_references'))
    db.commit();headers={'Authorization':'Bearer '+create_access_token({'sub':user.username})}
    with client:
        assert client.get(BASE,headers=headers).status_code==expected
        assert client.patch(BASE+'/settings',headers=headers,json={'paused':True,'expected_version':0}).status_code==403
        response=client.post(f'{BASE}/{topic_id}/documents/manual',headers=headers,json=manual_request())
        assert response.status_code==(201 if expected==200 else 403)


def test_retraction_and_population_cannot_be_overridden_by_provider_label(db,monkeypatch):
    _,_,service,topic_id,_=harness(db,monkeypatch)
    topic=service.topics.get(topic_id)
    from app.services.reference_document_search_service import ReferenceDocumentSearchService
    aliases=ReferenceDocumentSearchService(db,service.topics).aliases(topic)
    result=evaluate_record(replace(record('PUBMED','123'),provider_metadata={'publication_types':['Retracted Publication']}),'PUBMED',topic,aliases)
    assert result.decision==BibliographyDecision.REJECT_REFERENCE
    assert not evaluate_record(replace(record(),abstract_text=None,evidence_text=None),'WHO',topic,aliases).allowed


def test_missing_schema_fails_closed_and_cannot_be_silently_created(db,monkeypatch):
    _,_,_,_,_=harness(db,monkeypatch)
    for table in reversed(TABLES):table.drop(db.bind,checkfirst=True)
    request=TrustedReferenceBatchRequest(items=[SELECTOR])
    service=TrustedReferenceReadService(db)
    assert not service.read_batch(request).items[0].references
    assert not service.discovery_candidates(request.items)
    from app.database import Base
    Base.metadata.create_all(db.bind,tables=[table for table in Base.metadata.sorted_tables if not table.info.get('requires_explicit_migration')])
    assert not {table.name for table in TABLES}.intersection(inspect(db.bind).get_table_names())


def test_migration_is_additive_repeatable_and_mssql_tables_compile(tmp_path):
    engine=create_engine(f"sqlite:///{tmp_path/'migration.db'}")
    from app.database import Base
    Base.metadata.create_all(engine,tables=[table for table in Base.metadata.sorted_tables if table not in TABLES])
    with Session(engine) as db:
        db.add(User(username='retained',password_hash='unused',role='admin',is_active=True));db.commit()
    upgrade(engine);upgrade(engine)
    with Session(engine) as db:
        assert db.scalar(select(func.count()).select_from(User))==1
        change_global(db,BibliographyPauseUpdate(paused=True,expected_version=1),1)
    upgrade(engine)
    with Session(engine) as db:assert global_state(db)=={'paused':True,'version':2,'schema_ready':True}
    with engine.connect() as connection:
        assert connection.exec_driver_sql('PRAGMA integrity_check').scalar()=='ok'
        assert connection.exec_driver_sql('PRAGMA foreign_key_check').all()==[]
    for table in TABLES:assert str(CreateTable(table).compile(dialect=mssql.dialect()))
    engine.dispose()


def test_concurrent_manual_memberships_dedupe_the_same_url(tmp_path):
    from concurrent.futures import ThreadPoolExecutor
    from app.database import Base
    from test_reference_discovery import setup
    engine=create_engine(f"sqlite:///{tmp_path/'concurrent.db'}",connect_args={'check_same_thread':False,'timeout':20})
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        service,first,_=setup(db)
        second=service.topics.create(ReferenceTopicCreate(disease_group_id='5',factor_type='WEATHER',factor_key='wind'),9990)['id']
    def add(topic_id):
        with Session(engine) as db:
            return ReferenceDocumentService(db,ReferenceTopicService(db,catalog=CATALOG)).add_url(topic_id,ManualBibliographyLink(**manual_request()),9990)['source_id']
    with ThreadPoolExecutor(max_workers=2) as pool:ids=list(pool.map(add,[first,second]))
    assert ids[0]==ids[1]
    with Session(engine) as db:
        assert db.scalar(select(func.count()).select_from(Source))==1
        assert db.scalar(select(func.count()).select_from(State))==2
    engine.dispose()


def test_two_sessions_cannot_overwrite_a_stale_global_version(tmp_path):
    from app.database import Base
    from app.services.bibliography_controls import BibliographyConflict
    engine=create_engine(f"sqlite:///{tmp_path/'versions.db'}")
    Base.metadata.create_all(engine);upgrade(engine)
    with Session(engine) as first,Session(engine) as second:
        first.add(User(id=1,username='actor',password_hash='unused',role='admin',is_active=True));first.commit()
        assert global_state(first)['version']==global_state(second)['version']==1
        change_global(first,BibliographyPauseUpdate(paused=True,expected_version=1),1)
        with pytest.raises(BibliographyConflict):change_global(second,BibliographyPauseUpdate(paused=False,expected_version=1),1)
        assert global_state(second)['paused'] and global_state(second)['version']==2
    engine.dispose()


@pytest.mark.parametrize('identity',[{'pmid':'123'},{'doi':'10.1234/example'}])
def test_manual_identifier_duplicates_do_not_create_another_source(db,monkeypatch,identity):
    client,headers,_,topic_id,_=harness(db,monkeypatch)
    with client:
        assert client.post(f'{BASE}/{topic_id}/documents/manual',headers=headers,json=manual_request(**identity)).status_code==201
        response=client.post(f'{BASE}/{topic_id}/documents/manual',headers=headers,json=manual_request(url='https://different.example/article',**identity))
        assert response.status_code==409
        assert db.scalar(select(func.count()).select_from(Source))==1


def test_control_updates_do_not_call_ai_and_only_update_control_tables(db,monkeypatch):
    from app.services.weather_ai_count_parent_service import WeatherAIParentCountService
    monkeypatch.setattr(WeatherAIParentCountService,'predict',lambda *_:pytest.fail('pause must not run AI'))
    client,headers,service,topic_id,_=harness(db,monkeypatch,[record()])
    service.enqueue(topic_id);service.process_once()
    before=[(row.topic_id,row.source_id,row.visible,row.deleted,row.version) for row in db.scalars(select(State))]
    with client:
        assert client.patch(BASE+'/settings',headers=headers,json={'paused':True,'expected_version':0}).status_code==200
        assert client.patch(BASE+'/settings',headers=headers,json={'paused':False,'expected_version':1}).status_code==200
    assert [(row.topic_id,row.source_id,row.visible,row.deleted,row.version) for row in db.scalars(select(State))]==before


def test_partial_schema_is_not_reported_ready(db,monkeypatch):
    client,headers,_,_,_=harness(db,monkeypatch)
    BibliographyEvent.__table__.drop(db.bind)
    with client:
        response=client.get(BASE+'/settings',headers=headers)
        assert response.status_code==503 and response.json()['detail']['code']=='BIBLIOGRAPHY_SCHEMA_UPGRADE_REQUIRED'
        assert read(client)==[]


def test_legacy_visible_source_is_rechecked_without_mutating_its_state(db,monkeypatch):
    client,headers,service,topic_id,_=harness(db,monkeypatch,[record('PUBMED','123')])
    service.enqueue(topic_id);service.process_once()
    source=db.scalar(select(Source));state=db.scalar(select(State));version=state.version
    with client:
        assert read(client)
        source.abstract_text='METHODS: Only adults were studied. RESULTS: Humidity and weather were associated with other intestinal infectious diseases.'
        db.commit()
        assert read(client)==[]
        assert state.visible and state.version==version
        assert client.patch(f'{BASE}/{topic_id}/documents/{source.id}',headers=headers,json={'visible':True,'expected_version':version}).status_code==422
        assert state.visible and state.version==version


def test_manual_known_retraction_is_not_published(db,monkeypatch):
    client,headers,_,topic_id,_=harness(db,monkeypatch)
    with client:
        response=client.post(f'{BASE}/{topic_id}/documents/manual',headers=headers,json=manual_request(title='Retraction: an article'))
        assert response.status_code==422
        assert db.scalar(select(func.count()).select_from(Source))==0
        assert read(client)==[]
