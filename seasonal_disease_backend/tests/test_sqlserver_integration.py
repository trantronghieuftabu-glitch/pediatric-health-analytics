"""Real Express integration. Never connects to the official migrated database.

Set GRADUATION_SQLSERVER_TEST_DATABASE to the task-owned verification copy.
Ordinary unit runs skip this file; the explicit migration verification must not skip.
"""
import os
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta
from threading import Barrier
from uuid import uuid4

import pandas as pd
import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from sqlalchemy import select, text, func
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import User, UserPermission, LoginSession, DiseaseCode, DiseaseKnowledge, PatientRecord, MonthlyStatistic, ForecastResult
from app.security import hash_password
from app.bibliography_schemas import BibliographyPauseUpdate, TopicVisibilityUpdate, ManualBibliographyLink
from app.services.bibliography_controls import global_state, change_global, change_topic, BibliographyConflict
from app.reference_discovery_schemas import ReferenceTopicCreate
from app.services.reference_topic_service import ReferenceTopicService
from app.services.reference_discovery_service import ReferenceDiscoveryService
from app.services.reference_document_service import ReferenceDocumentService
from app.services.trusted_reference_read_service import TrustedReferenceReadService
from app.trusted_reference_schemas import TrustedReferenceBatchRequest
from scripts.migrate_sqlserver import target_engine


@pytest.fixture(autouse=True)
def isolated_io(monkeypatch):
    import urllib.request
    import httpx
    from sqlalchemy import event
    from app.database import engine
    def forbidden(*args, **kwargs):
        raise AssertionError("Production connection/provider network forbidden in SQL tests")
    event.listen(engine, 'connect', forbidden)
    monkeypatch.setattr(urllib.request, 'urlopen', forbidden)
    monkeypatch.setattr(httpx.HTTPTransport, 'handle_request', forbidden)
    try:
        yield
    finally:
        event.remove(engine, 'connect', forbidden)


@pytest.fixture(scope="module")
def sql_engine():
    name = os.getenv("GRADUATION_SQLSERVER_TEST_DATABASE")
    if not name:
        pytest.skip("Explicit isolated SQL Server verification database required")
    if not name.startswith("Graduation_PediatricHealth_Verification_"):
        raise RuntimeError("Tests refuse to write to any non-verification database")
    engine = target_engine(name)
    with engine.connect() as connection:
        assert connection.scalar(text("SELECT DB_NAME()")) == name
        assert connection.scalar(text("SELECT count(*) FROM sys.foreign_keys WHERE is_disabled=1 OR is_not_trusted=1")) == 0
    yield engine
    engine.dispose()


@pytest.fixture
def sql_db(sql_engine):
    with sql_engine.connect() as connection:
        outer = connection.begin()
        db = Session(bind=connection, autoflush=False, join_transaction_mode="create_savepoint")
        try:
            yield db
        finally:
            db.close()
            outer.rollback()


def test_real_schema_unicode_length_unique_fk_and_rollback(sql_db):
    value = "Phân tích sức khỏe trẻ em — tiếng Việt " * 4
    row = DiseaseCode(icd_code="SQL_TEST_" + uuid4().hex[:12], disease_name=value,
        group_name="Nhóm thử nghiệm", report_group_code="Đ" * 183)
    sql_db.add(row)
    sql_db.flush()
    sql_db.expire(row)
    assert row.report_group_code == "Đ" * 183 and row.disease_name == value
    with pytest.raises(IntegrityError), sql_db.begin_nested():
        sql_db.add(UserPermission(user_id=-999999, permission_code="feature.dashboard"))
        sql_db.flush()
    with pytest.raises(IntegrityError), sql_db.begin_nested():
        sql_db.add(DiseaseCode(icd_code=row.icd_code))
        sql_db.flush()
    assert sql_db.scalar(select(DiseaseCode).where(DiseaseCode.id == row.id)).disease_name == value


def test_real_nullable_boolean_identity(sql_db):
    from sqlalchemy import literal, Boolean
    for value in (None, True, False):
        for expected in (True, False):
            column=literal(value, type_=Boolean())
            positive=sql_db.scalar(select(literal(1)).where(column.is_(expected)))
            negative=sql_db.scalar(select(literal(1)).where(column.is_not(expected)))
            assert (positive==1) == (value is expected)
            assert (negative==1) == (value is not expected)


def test_real_startup_readiness_without_ddl_or_seed(sql_engine, monkeypatch):
    import app.main as main
    import app.database as database
    from sqlalchemy import event
    from sqlalchemy.orm import sessionmaker
    async def idle(stop):
        await stop.wait()
    monkeypatch.setattr(main,'engine',sql_engine)
    monkeypatch.setattr(database,'SessionLocal',sessionmaker(bind=sql_engine,autoflush=False))
    monkeypatch.setattr(main,'run_auto_medical_knowledge_worker',idle)
    monkeypatch.setattr(main,'run_reference_discovery_worker',idle)
    statements=[]
    def observe(_connection,_cursor,statement,*_args):
        statements.append(statement)
        assert statement.lstrip().upper().startswith('SELECT')
    event.listen(sql_engine,'before_cursor_execute',observe)
    try:
        with TestClient(main.app) as client:
            assert client.get('/').status_code==200
            with sql_engine.connect() as connection:
                knowledge_count = connection.scalar(select(func.count()).select_from(DiseaseKnowledge.__table__))
            assert knowledge_count > 0
            guidance = client.get('/api/public/disease-knowledge')
            assert guidance.status_code == 200 and len(guidance.json()) == knowledge_count
            assert client.get('/api/dashboard/overview').status_code==401
        assert statements
    finally:
        event.remove(sql_engine,'before_cursor_execute',observe)


def test_retryable_storage_error_is_safe():
    import asyncio
    from app.main import storage_unavailable
    from sqlalchemy.exc import OperationalError
    response=asyncio.run(storage_unavailable(None,OperationalError('private SQL',{},Exception('1205 private parameter'))))
    assert response.status_code==503 and response.headers['retry-after']=='1'
    assert b'DATABASE_BUSY_RETRY' in response.body and b'private' not in response.body


def test_real_login_permissions_sessions_and_read_api(sql_db):
    from app.routers import auth, admin, dashboard, reports, forecast, public, reference_discovery, areas
    app = FastAPI()
    for module in (auth, admin, dashboard, reports, forecast, public, reference_discovery, areas):
        app.include_router(module.router)
    app.dependency_overrides[get_db] = lambda: sql_db
    password = uuid4().hex
    administrator = User(username="sql-test-" + uuid4().hex, password_hash=hash_password(password), role="admin", is_active=True)
    staff = User(username="sql-test-" + uuid4().hex, password_hash=hash_password(password), role="staff", is_active=True)
    sql_db.add_all([administrator, staff]); sql_db.commit()
    with TestClient(app) as client:
        assert client.get('/api/dashboard/overview').status_code == 401
        assert client.post('/api/auth/login', data={"username":administrator.username,"password":"incorrect"}).status_code == 401
        login = client.post('/api/auth/login', data={"username":administrator.username,"password":password})
        assert login.status_code == 200
        headers = {"Authorization":"Bearer " + login.json()['access_token']}
        overview = client.get('/api/dashboard/overview', headers=headers)
        assert overview.status_code == 200
        for path in ('/api/dashboard/cases-by-age-range', '/api/reports/by-month-year', '/api/forecast/results'):
            response = client.get(path, headers=headers)
            assert response.status_code == 200, (path, response.status_code)
        for path in ('/api/dashboard/seasonal-summary', '/api/dashboard/disease-by-age-range',
            '/api/dashboard/top-disease-groups-by-month?period=2025-04', '/api/dashboard/cases-by-gender',
            '/api/dashboard/disease-by-gender', '/api/dashboard/cases-by-year',
            '/api/dashboard/monthly-comparison?period=2025-04', '/api/areas/case-summary',
            '/api/areas/disease-summary', '/api/areas/provinces', '/api/forecast/group-summary'):
            response=client.get(path,headers=headers)
            assert response.status_code==200,(path,response.status_code)
        disease=sql_db.scalar(select(MonthlyStatistic.disease_group).order_by(MonthlyStatistic.id).limit(1))
        assert client.get('/api/dashboard/disease-trend',headers=headers,params={'disease_group':disease}).status_code==200
        guidance = client.get('/api/public/disease-knowledge')
        assert guidance.status_code == 200
        assert len(guidance.json()) == sql_db.scalar(select(func.count()).select_from(DiseaseKnowledge))
        assert client.get('/api/auth/me',headers=headers).status_code == 200
        staff_login = client.post('/api/auth/login',data={"username":staff.username,"password":password})
        staff_headers={"Authorization":"Bearer "+staff_login.json()['access_token']}
        assert client.get('/api/dashboard/overview',headers=staff_headers).status_code == 403
        assert client.get('/api/medical-knowledge/reference-topics/settings',headers=staff_headers).status_code == 403
        sql_db.add(UserPermission(user_id=staff.id,permission_code='feature.medical_references'));sql_db.commit()
        assert client.get('/api/medical-knowledge/reference-topics/settings',headers=staff_headers).status_code == 200
        state = client.get('/api/medical-knowledge/reference-topics/settings', headers=staff_headers).json()
        assert client.patch('/api/medical-knowledge/reference-topics/settings',headers=staff_headers,
            json={'paused':not state['paused'],'expected_version':state['version']}).status_code == 200
        session = sql_db.scalar(select(LoginSession).where(LoginSession.user_id==administrator.id))
        assert session is not None
        assert client.post(f'/api/auth/sessions/{session.id}/revoke',headers=headers).status_code == 200
        assert client.get('/api/auth/me',headers=headers).status_code == 401


def test_real_nullable_hide_reason_cas_history(sql_db):
    from app.services.weather_ai_parent_policy_service import WeatherAIParentPolicyService, PolicyConflictError
    from app.services.weather_ai_count_catalog import load_count_policy_catalog
    from app.weather_ai_parent_policy_schemas import ParentPolicyUpdate
    service = WeatherAIParentPolicyService(sql_db, load_count_policy_catalog())
    state = service.get_policy('169')
    hidden = service.set_policy('169', ParentPolicyUpdate(enabled=False,expected_version=state.policy_version,reason='   '),actor_id=1)
    assert hidden.reason is None and not hidden.enabled and hidden.policy_version==state.policy_version+1
    with pytest.raises(PolicyConflictError):
        service.set_policy('169',ParentPolicyUpdate(enabled=False,expected_version=state.policy_version),actor_id=1)
    shown=service.set_policy('169',ParentPolicyUpdate(enabled=True,expected_version=hidden.policy_version,reason='Kiểm chứng trên DB cô lập'),actor_id=1)
    assert shown.enabled and service.history('169').events[-1].new_version==shown.policy_version


def test_real_staff_permissions_are_independent_in_an_active_session(sql_db, monkeypatch):
    from pathlib import Path
    from app.permissions import LEGACY_PARENT_MANAGEMENT, PARENT_DISEASE_ELIGIBILITY, PARENT_DISEASE_REFERENCES
    from app.routers import admin, auth, forecast, parent_disease_references, reference_discovery
    from app.routers import weather_ai_count_preview, weather_ai_parent_policies

    app = FastAPI()
    for module in (admin, auth, forecast, parent_disease_references, reference_discovery,
                   weather_ai_count_preview, weather_ai_parent_policies):
        app.include_router(module.router)
    app.dependency_overrides[get_db] = lambda: sql_db
    # The worker would open a second connection outside this test's rollback.
    monkeypatch.setattr(forecast, "submit_forecast", lambda *args: {"status": "accepted"})
    password = uuid4().hex
    password_hash = hash_password(password)
    administrator, staff = [User(username="rbac-" + uuid4().hex, password_hash=password_hash,
                                role=role, is_active=True) for role in ("admin", "staff")]
    sql_db.add_all([administrator, staff])
    sql_db.commit()

    policy = "/api/admin/weather-ai/parent-eligibility"
    links = "/api/admin/parent-disease-references/169"
    topics = "/api/medical-knowledge/reference-topics"
    reads = {
        "feature.forecast": "/api/forecast/data-status",
        "feature.weather_risk": "/api/weather-ai/count/options",
        PARENT_DISEASE_ELIGIBILITY: policy + "/display-settings",
        "feature.medical_references": topics + "/settings/history",
        PARENT_DISEASE_REFERENCES: links,
    }
    link = {"title": "Tài liệu QA", "url": f"https://example.org/{uuid4().hex}", "organization": "QA", "display_order": 0}
    daily = pd.read_csv(Path(__file__).resolve().parents[2] / "weather_disease_ai_count_v2/data/interim/daily_weather.csv.gz")
    weather = {"age_group": "Dưới 1 tuổi", "gender": "Nam", "weather_input": "LOCAL_DAILY", "anchor_date": "2024-02-29",
               "daily_weather": daily[daily.date.between("2024-02-23", "2024-02-29")].to_dict("records"),
               "weather_context_source": "observed_historical", "current_day_complete": True}

    with TestClient(app) as client:
        def login(user):
            result = client.post("/api/auth/login", data={"username": user.username, "password": password})
            assert result.status_code == 200
            return {"Authorization": "Bearer " + result.json()["access_token"]}

        admin_headers, staff_headers = login(administrator), login(staff)
        endpoint = f"/api/admin/users/{staff.id}/permissions"
        catalog = client.get("/api/admin/permissions", headers=admin_headers).json()
        assert {PARENT_DISEASE_ELIGIBILITY, PARENT_DISEASE_REFERENCES}.isdisjoint(catalog["default_staff_permissions"])
        assert client.patch(endpoint, headers=staff_headers, json={"permissions": list(reads)}).status_code == 403
        for forbidden in (LEGACY_PARENT_MANAGEMENT, "admin.assign_permissions"):
            assert client.patch(endpoint, headers=admin_headers, json={"permissions": [forbidden]}).status_code == 400

        edits = {
            "feature.forecast": ("POST", "/api/forecast/run", None, 202),
            "feature.weather_risk": ("POST", "/api/weather-ai/count/preview", weather, 200),
            PARENT_DISEASE_ELIGIBILITY: ("PATCH", policy + "/display-settings", None, 200),
            "feature.medical_references": ("PATCH", topics + "/settings", None, 200),
            PARENT_DISEASE_REFERENCES: ("POST", links, link, 201),
        }
        for code in [None, *reads, None]:
            grants = [code] if code else []
            assert client.patch(endpoint, headers=admin_headers, json={"permissions": grants}).status_code == 200
            assert client.get("/api/auth/me", headers=staff_headers).json()["permissions"] == grants
            for feature, path in reads.items():
                assert client.get(path, headers=staff_headers).status_code == (200 if code == feature else 403), feature
            for feature, (method, path, body, status) in edits.items():
                if method == "PATCH":
                    state = client.get(path, headers=admin_headers).json()
                    field = "paused" if feature == "feature.medical_references" else "max_groups"
                    value = not state[field] if field == "paused" else (3 if state[field] != 3 else 5)
                    body = {field: value, "expected_version": state["version"]}
                result = client.request(method, path, headers=staff_headers, json=body)
                assert result.status_code == (status if code == feature else 403), (feature, result.text)
            policy_state = client.get(f"{policy}/169", headers=admin_headers).json()
            changed = client.patch(f"{policy}/169", headers=staff_headers,
                json={"enabled": not policy_state["enabled"], "expected_version": policy_state["policy_version"], "reason": "QA"})
            assert changed.status_code == (200 if code == PARENT_DISEASE_ELIGIBILITY else 403)
            assert client.get("/api/admin/users", headers=staff_headers).status_code == 403


def test_real_bibliography_auto_manual_pause_and_dedupe(sql_db, monkeypatch):
    from test_reference_discovery import Provider, Registry, record
    from app.medical_knowledge_models import MedicalEvidenceProviderSetting
    for workflow in ("AUTO", "REVIEWED"):
        setting = sql_db.scalar(select(MedicalEvidenceProviderSetting).where(
            MedicalEvidenceProviderSetting.provider_id == "WHO",
            MedicalEvidenceProviderSetting.workflow == workflow,
        ))
        if setting is None:
            sql_db.add(MedicalEvidenceProviderSetting(provider_id="WHO", workflow=workflow, enabled=True))
        else:
            setting.enabled = True
    sql_db.commit()
    catalog={'999991':'Các bệnh nhiễm khuẩn ruột khác - Other intestinal infectious diseases'}
    monkeypatch.setattr('app.services.reference_topic_service.load_deployed_disease_options',lambda *_:tuple(catalog.items()))
    topics=ReferenceTopicService(sql_db,catalog=catalog)
    topic=topics.create(ReferenceTopicCreate(disease_group_id='999991',factor_type='WEATHER',factor_key='humidity'),1)
    service=ReferenceDiscoveryService(sql_db,catalog=catalog,registry_factory=lambda:Registry(WHO=Provider([record(identifier='77770001')])) )
    claim = service.claim
    monkeypatch.setattr(service, "claim", lambda: claim(only_topic=topic["id"]))
    assert service.enqueue(topic['id'],provider_ids=['WHO'])
    assert service.process_once()
    request=TrustedReferenceBatchRequest(items=[dict(disease_group_id='999991',factor_type='WEATHER',factor_key='humidity',factor_value=None)])
    read=lambda:TrustedReferenceReadService(sql_db).read_batch(request).items[0].references
    assert len(read())==1
    settings=global_state(sql_db)
    paused=change_global(sql_db,BibliographyPauseUpdate(paused=True,expected_version=settings['version']),1)
    assert read()==[]
    change_global(sql_db,BibliographyPauseUpdate(paused=False,expected_version=paused['version']),1)
    assert len(read())==1
    change_topic(sql_db,topic['id'],TopicVisibilityUpdate(enabled=False,expected_version=0),1)
    assert read()==[]
    change_topic(sql_db,topic['id'],TopicVisibilityUpdate(enabled=True,expected_version=1),1)
    documents=ReferenceDocumentService(sql_db,topics)
    source=read()[0]
    documents.change(topic['id'],source.source_id,1,1,visible=False)
    assert read()==[]
    manual=ManualBibliographyLink(title='Nguồn đọc thêm có dấu tiếng Việt',url='https://hospital.example/sql-reference',organization='Bệnh viện kiểm thử',confirms_topic_relevance=True)
    first=documents.add_url(topic['id'],manual,1)
    second=documents.add_url(topic['id'],manual,1)
    assert first['source_id']==second['source_id'] and read()==[]
    documents.change(topic['id'],first['source_id'],1,1,delete=True)
    assert read()==[]
    service.enqueue(topic['id'],provider_ids=['WHO'],manual=True);service.process_once()
    assert read()==[]  # Rediscovery cannot revive a hidden/deleted membership.


def test_real_legacy_upsert_output_and_filtered_job_index(sql_db):
    from app.repositories.auto_medical_knowledge_repository import AutoMedicalKnowledgeRepository
    from app.medical_knowledge_models import AutoMedicalKnowledgeJob
    repository=AutoMedicalKnowledgeRepository(sql_db)
    topic=repository.get_or_create_topic(disease_group_id='SQLTEST_LEGACY',factor_type='WEATHER',factor_key='humidity',factor_value=None,weather_factor='humidity')
    again=repository.get_or_create_topic(disease_group_id='SQLTEST_LEGACY',factor_type='WEATHER',factor_key='humidity',factor_value=None,weather_factor='humidity')
    assert topic.id==again.id
    setting=repository.get_settings();setting.enabled=True;sql_db.commit()
    now=datetime.utcnow()
    first=repository.create_job_if_runtime_enabled(topic.id,trigger_type='ADMIN',now=now)
    assert first is not None
    with pytest.raises(IntegrityError),sql_db.begin_nested():
        repository.create_job_if_runtime_enabled(topic.id,trigger_type='ADMIN',now=now)
    first.status='READY';sql_db.commit()
    second=repository.create_job_if_runtime_enabled(topic.id,trigger_type='ADMIN',now=now)
    assert second.id!=first.id
    repository.set_provider_cooldown('PUBMED',cooldown_until=now+timedelta(hours=2),reason='TEST',now=now)
    repository.set_provider_cooldown('PUBMED',cooldown_until=now+timedelta(hours=1),reason='TEST',now=now)
    assert repository.get_active_provider_cooldown('PUBMED',now=now).cooldown_until==now+timedelta(hours=2)


def test_real_concurrent_global_cas(sql_engine):
    with Session(sql_engine) as db:
        before=global_state(db)
    barrier=Barrier(2)
    def attempt():
        with Session(sql_engine) as db:
            barrier.wait(timeout=10)
            try:
                change_global(db,BibliographyPauseUpdate(paused=True,expected_version=before['version']),1)
                return 'saved'
            except BibliographyConflict:
                db.rollback();return 'conflict'
    with ThreadPoolExecutor(max_workers=2) as pool:
        assert sorted(pool.map(lambda _:attempt(),range(2)))==['conflict','saved']
    with Session(sql_engine) as db:
        current=global_state(db)
        change_global(db,BibliographyPauseUpdate(paused=before['paused'],expected_version=current['version']),1)


def test_real_concurrent_manual_source_dedupe(sql_engine):
    from app.medical_knowledge_models import MedicalEvidenceSource
    disease_id=str(900000+int(uuid4().hex[:8],16)%99998)
    catalog={disease_id:'Các bệnh nhiễm khuẩn ruột khác - Other intestinal infectious diseases'}
    with Session(sql_engine) as db:
        topics=ReferenceTopicService(db,catalog=catalog)
        identifiers=[topics.create(ReferenceTopicCreate(disease_group_id=disease_id,factor_type='WEATHER',factor_key=factor),1)['id']
            for factor in ('humidity','wind')]
    url='https://hospital.example/concurrent-'+uuid4().hex
    barrier=Barrier(2)
    def add(topic_id):
        with Session(sql_engine,autoflush=False) as db:
            service=ReferenceDocumentService(db,ReferenceTopicService(db,catalog=catalog))
            barrier.wait(timeout=10)
            result=service.add_url(topic_id,ManualBibliographyLink(title='Nguồn chung kiểm thử',url=url,
                organization='Tổ chức kiểm thử',confirms_topic_relevance=True),1)
            return result['source_id']
    with ThreadPoolExecutor(max_workers=2) as pool:
        ids=list(pool.map(add,identifiers))
    assert ids[0]==ids[1]
    with Session(sql_engine) as db:
        assert db.scalar(select(func.count()).select_from(MedicalEvidenceSource).where(MedicalEvidenceSource.url==url))==1


def test_real_import_transaction_and_aggregate(sql_db,tmp_path):
    from app.services.import_service import import_patient_file
    code=sql_db.scalar(select(DiseaseCode.icd_code).where(DiseaseCode.group_name.is_not(None)).order_by(DiseaseCode.id).limit(1))
    file=tmp_path/'isolated-patients.xlsx'
    pd.DataFrame([dict(icdNV=code,icdxuatvien=code,check_in_date=datetime(2025,4,2),date_of_birth=datetime(2024,4,2),gender='Nam',month=12)]).to_excel(file,sheet_name='DS-BenhNhan',index=False)
    result=import_patient_file(sql_db,str(file),'predict_current','isolated-patients.xlsx',imported_by='isolated-test')
    assert result['saved_patient_records']==1
    assert sql_db.scalar(select(func.count()).select_from(PatientRecord))==1
    assert sql_db.scalar(select(func.sum(MonthlyStatistic.case_count)))==1


def test_real_forecast_model_and_persisted_results(sql_db):
    import joblib
    import numpy as np
    from app.services import forecast_service as forecast
    from app.services.dataset_lifecycle import lifecycle_enabled, result_run_id

    # The migrated snapshot predates the age fix; do not treat its predictions
    # (936 old age combinations) as ground truth for the corrected model input.
    history=forecast.get_monthly_stats_df(sql_db,'predict_current')
    train=forecast.get_train_monthly_stats_df()
    combinations=train[['disease_group','age_group']].drop_duplicates()
    actual_month = history.period.max()
    next_month = str(pd.Period(actual_month, freq='M') + 1)
    inputs=forecast.build_prediction_input(history,combinations,next_month)
    model=joblib.load(forecast.MODEL_PATH)
    features=forecast._prepare_model_features(model,inputs)
    predictions=np.round(np.clip(model.predict(features),0,None)).astype(int)
    expected={(row.forecast_period,row.disease_target,row.age_group):(int(row.previous_cases),int(prediction))
              for row,prediction in zip(inputs.itertuples(),predictions)}
    known = set(combinations.itertuples(index=False, name=None))
    observed = history.groupby(['disease_group', 'age_group'])['case_count']
    recent = history[history.period == actual_month].groupby(['disease_group', 'age_group']).case_count.sum()
    untrained = {(next_month, group, age): (int(recent.get((group, age), 0)), 0)
                 for group, age in observed.groups if (group, age) not in known}
    verified = lifecycle_enabled(sql_db)
    legacy_count = select(func.count(ForecastResult.id)).where(result_run_id.is_(None))
    before = sql_db.scalar(legacy_count) if verified else None
    result=forecast.run_forecast(sql_db)
    assert result['last_completed_period'] == actual_month and result['forecast_periods'] == [next_month]
    query = select(ForecastResult)
    if verified:
        query = query.where(result_run_id == result['forecast_run_id'])
        assert sql_db.scalar(legacy_count) == before
    actual = {}
    for row in sql_db.scalars(query):
        key = (row.forecast_period, row.disease_group, row.age_group)
        assert key not in actual
        assert (row.trend == 'Không thể dự đoán') == (key in untrained)
        actual[key] = (row.previous_cases, row.predicted_cases)
    assert result['rows'] == len(expected) + len(untrained)
    assert actual == {**expected, **untrained}


def test_real_accuracy_uses_latest_verified_run_for_requested_month(sql_db):
    from app.data_lifecycle_models import DatasetVersion
    from app.routers.forecast import get_forecast_accuracy, get_forecast_results
    from app.services.dataset_lifecycle import forecast_data_status
    from app.services.dataset_versions import store_forecast_run

    now = datetime(2026, 5, 1)
    original = DatasetVersion(content_sha256="a" * 64, encounter_count=1, feature_rows=1,
                              from_period="2026-03", to_period="2026-03", created_at=now)
    sql_db.add(original)
    sql_db.flush()
    model = {"artifact_sha256": "b" * 64, "training_cutoff": "2025-01"}

    def forecast(period, group, age, predicted, trend="Ổn định"):
        return ForecastResult(forecast_period=period, disease_group=group, age_group=age,
                              predicted_cases=predicted, previous_cases=0, trend=trend, risk_level="Thấp")

    store_forecast_run(sql_db, original.id, model, "2026-03", 1, [
        forecast("2026-04", "QA accuracy covered", "1-5 tuổi", 99),
    ], now)
    store_forecast_run(sql_db, original.id, model, "2026-03", 1, [
        forecast("2026-04", "QA accuracy covered", "1-5 tuổi", 3),
        forecast("2026-04", "QA accuracy covered", "Dưới 1 tuổi", 0, "Không thể dự đoán"),
        forecast("2026-04", "QA accuracy zero", "1-5 tuổi", 0),
    ], now)
    sql_db.add(forecast("2026-04", "QA accuracy legacy", "1-5 tuổi", 99))

    actual_version = DatasetVersion(content_sha256="c" * 64, encounter_count=3, feature_rows=3,
                                    from_period="2026-04", to_period="2026-04", created_at=now)
    sql_db.add(actual_version)
    sql_db.add_all([
        PatientRecord(data_type="predict_current", check_in_date=datetime(2026, 4, 1),
                      period="2026-04", disease_group="QA accuracy covered", month_age=24),
        PatientRecord(data_type="predict_current", check_in_date=datetime(2026, 4, 30),
                      period="2026-04", disease_group="QA accuracy covered", month_age=10),
        PatientRecord(data_type="predict_current", check_in_date=datetime(2026, 4, 30),
                      period="2026-04", disease_group="QA accuracy actual only", month_age=24),
    ])
    sql_db.flush()
    assert forecast_data_status(sql_db) == "stale"
    assert get_forecast_results(forecast_period="2026-04", db=sql_db, current_user=None) == []

    def evaluate():
        result = get_forecast_accuracy(forecast_period="2026-04", db=sql_db, current_user=None)
        assert result["overall"]["total_predicted"] == 3
        assert result["overall"]["total_actual"] == 1
        assert [(r["disease_group"], r["actual_cases"], r["predicted_cases"]) for r in result["details"]] == [
            ("QA accuracy covered", 1, 3), ("QA accuracy zero", 0, 0),
        ]

    evaluate()
    store_forecast_run(sql_db, actual_version.id, model, "2026-04", 1, [
        forecast("2026-05", "QA accuracy covered", "1-5 tuổi", 7),
    ], now)
    assert forecast_data_status(sql_db) == "current"
    evaluate()


def test_real_count_221_ranking_shap_and_policy(sql_db):
    from app.services.weather_ai_count_preview_service import get_preview_count_service, WeatherAICountPreviewService
    from app.services.weather_ai_count_catalog import load_count_policy_catalog
    from app.services.weather_ai_parent_policy_service import WeatherAIParentPolicyService
    from app.weather_ai_count_preview_schemas import CountPreviewRequest
    from zoneinfo import ZoneInfo
    anchor=datetime.now(ZoneInfo('Asia/Ho_Chi_Minh')).date()
    times=pd.date_range(pd.Timestamp(anchor)-pd.Timedelta(days=6),periods=168,freq='h')
    hourly={'time':times.strftime('%Y-%m-%dT%H:%M').tolist(),**{key:[value]*168 for key,value in [('temperature_2m',28.),('relative_humidity_2m',75.),('precipitation',1.),('rain',1.),('weather_code',3.),('wind_speed_10m',5.),('wind_gusts_10m',8.)]}}
    policy=WeatherAIParentPolicyService(sql_db,load_count_policy_catalog())
    service=WeatherAICountPreviewService(get_preview_count_service(),policy,fetch_hourly=lambda *_:hourly)
    body=dict(age_group='Dưới 1 tuổi',gender='Nam',latitude=10.8,longitude=106.6,top_k=5)
    all_models=service.preview(CountPreviewRequest(**body))
    eligible=service.preview(CountPreviewRequest(**body,preview_mode='PARENT_ELIGIBLE'))
    assert all_models.model_count==221 and eligible.eligible_count==219
    assert len(eligible.results)==5 and '6' not in [r.disease_group_id for r in eligible.results]
    assert all(len(r.explanation.factors)==45 and r.explanation.additivity_max_abs_error<=1e-6 for r in eligible.results)
    assert [r.estimated_count_h14 for r in eligible.results]==sorted((r.estimated_count_h14 for r in eligible.results),reverse=True)
