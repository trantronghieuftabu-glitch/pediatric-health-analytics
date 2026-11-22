from sqlalchemy import create_engine, select, func, inspect
from sqlalchemy.orm import Session
from sqlalchemy.schema import CreateTable
from sqlalchemy.dialects import mssql
from app.database import Base
from app.models import User, DiseaseKnowledge
from app.medical_knowledge_models import MedicalKnowledgeTopic as Topic, MedicalEvidenceSource as Source, MedicalKnowledgeTopicSource as Membership
from app.reference_document_models import ReferenceDocumentState as State, ReferenceDocumentSchemaVersion as Version
from migrations.v020_reference_document_visibility import upgrade

NEW = {'reference_document_states','reference_document_schema_versions'}


def test_existing_and_create_all_before_migration_backfill_exactly_once(tmp_path):
    engine=create_engine(f"sqlite:///{tmp_path/'migration.db'}")
    Base.metadata.create_all(engine)
    with Session(engine) as db:
        user=User(username='retained',role='admin',is_active=True,password_hash='unused')
        topic=Topic(disease_group_id='5',factor_type='WEATHER',factor_key='humidity',weather_factor='humidity')
        source=Source(provider_id='PUBMED',source_type='PUBMED',external_id='123',source_kind='RESEARCH_ARTICLE',title='Stored document',url='https://pubmed.ncbi.nlm.nih.gov/123/')
        db.add_all([user,topic,source]);db.flush();db.add(Membership(topic_id=topic.id,source_id=source.id));db.commit()
        key=topic.id,source.id
    upgrade(engine)
    with Session(engine) as db:
        row=db.get(State,key);assert row.visible and not row.deleted and row.version==1
        row.visible=False;row.deleted=True;row.version=7;db.commit()
        # A legacy consumer adding a membership later must not acquire default
        # Parent visibility through a subsequent startup/migration run.
        source=Source(source_type='OTHER',title='Legacy membership');db.add(source);db.flush()
        db.add(Membership(topic_id=key[0],source_id=source.id));db.commit()
    upgrade(engine);upgrade(engine)
    with Session(engine) as db:
        row=db.get(State,key);assert not row.visible and row.deleted and row.version==7
        assert db.scalar(select(func.count()).select_from(State))==1
        assert db.scalar(select(func.count()).select_from(Version))==1
        assert db.scalar(select(User)).is_active
    engine.dispose()


def test_fresh_upgrade_and_mssql_ddl(tmp_path):
    engine=create_engine(f"sqlite:///{tmp_path/'fresh.db'}")
    Base.metadata.create_all(engine,tables=[table for table in Base.metadata.tables.values() if table.name not in NEW])
    before=set(inspect(engine).get_table_names())
    upgrade(engine);upgrade(engine)
    assert set(inspect(engine).get_table_names())==before|NEW
    with Session(engine) as db:assert db.scalar(select(func.count()).select_from(State))==0
    for model in (State,Version):assert 'CREATE TABLE' in str(CreateTable(model.__table__).compile(dialect=mssql.dialect()))
    engine.dispose()
