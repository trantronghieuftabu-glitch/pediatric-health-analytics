from fastapi.testclient import TestClient
from sqlalchemy import create_engine, inspect, func, select
from sqlalchemy.orm import Session, sessionmaker
from app.database import Base
from app.medical_knowledge_models import MedicalKnowledgeTopic as Topic, MedicalEvidenceSource as Source
from app.models import User
from app.parent_trusted_reference_models import ParentTrustedReferenceApproval as Approval
from app.reference_discovery_models import ReferenceTopicMetadata as Metadata, ReferenceDiscoveryJob as Job
from migrations.v019_reference_discovery import upgrade

NEW={'reference_topic_metadata','reference_discovery_jobs'}

def test_existing_schema_additive_upgrade_preserves_data_and_is_idempotent(tmp_path):
    engine=create_engine(f"sqlite:///{tmp_path/'upgrade.db'}")
    Base.metadata.create_all(engine,tables=[table for table in Base.metadata.tables.values() if table.name not in NEW])
    with Session(engine) as db:
        user=User(username='retained',password_hash='unused',role='admin',is_active=True)
        topic=Topic(disease_group_id='5',factor_type='WEATHER',factor_key='humidity',weather_factor='humidity')
        db.add_all([user,topic]);db.commit();ids=user.id,topic.id
    before=set(inspect(engine).get_table_names())
    upgrade(engine);upgrade(engine)
    assert set(inspect(engine).get_table_names())==before|NEW
    with Session(engine) as db:
        assert db.get(User,ids[0]).is_active and db.get(Topic,ids[1]).factor_key=='humidity'
        assert db.scalar(select(func.count()).select_from(Job))==0
        assert db.scalar(select(func.count()).select_from(Metadata))==0
    engine.dispose()


def test_repeated_real_startup_uses_only_temp_database_and_retains_curation(tmp_path,monkeypatch):
    import app.main as main
    import app.database as database
    import app.services.reference_discovery_worker as worker
    engine=create_engine(f"sqlite:///{tmp_path/'startup.db'}",connect_args={'check_same_thread':False})
    sessions=sessionmaker(bind=engine)
    monkeypatch.setattr(database,'engine',engine);monkeypatch.setattr(database,'SessionLocal',sessions)
    monkeypatch.setattr(main,'engine',engine);monkeypatch.setattr(main,'SessionLocal',sessions)
    monkeypatch.setattr(worker,'SessionLocal',sessions)
    monkeypatch.setattr(main,'recover_interrupted_auto_medical_knowledge_jobs',lambda:None)
    monkeypatch.setattr(main,'WEATHER_AI_COUNT_V2_PARENT_ENABLED',False)
    async def idle(stop):await stop.wait()
    monkeypatch.setattr(main,'run_auto_medical_knowledge_worker',idle)
    with TestClient(main.app) as client:
        assert client.get('/').status_code==200
        # Startup/schema coverage is independent of optional AI artifacts.
        assert '/api/public/parent-count-v2' in client.get('/openapi.json').json()['paths']
        assert client.get('/api/public/weather-options').status_code==404
    with sessions() as db:
        user=User(username='retained-admin',password_hash='unused',role='admin',is_active=True)
        topic=Topic(disease_group_id='5',factor_type='WEATHER',factor_key='humidity',weather_factor='humidity')
        source=Source(source_type='OTHER',title='Retained reference fixture')
        db.add_all([user,topic,source]);db.flush()
        db.add(Approval(topic_id=topic.id,source_id=source.id,status='DRAFT',version=1));db.commit()
    with TestClient(main.app) as client:
        assert client.get('/').status_code==200
    with sessions() as db:
        assert db.scalar(select(func.count()).select_from(User))==1
        assert db.scalar(select(func.count()).select_from(Approval))==1
        assert db.scalar(select(func.count()).select_from(Job))==0
    assert NEW<=set(inspect(engine).get_table_names())
    engine.dispose()
