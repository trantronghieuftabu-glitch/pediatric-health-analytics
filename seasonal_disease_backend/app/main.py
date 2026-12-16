import os
import asyncio
import logging
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.responses import JSONResponse
from sqlalchemy.exc import OperationalError
from fastapi.middleware.cors import CORSMiddleware

from app.database import Base, SessionLocal, engine
from app import medical_knowledge_models  # noqa: F401 - register tables in Base metadata
from app.routers import (
    admin,
    auto_medical_knowledge,
    areas,
    auth,
    dashboard,
    forecast,
    import_data,
    medical_knowledge_drafts,
    medical_evidence_provider_settings,
    medical_evidence_reviewed,
    medical_knowledge_pubmed,
    medical_knowledge_service_status,
    reference_discovery,
    public,
    reports,
    weather_ai,
)
from app.services.area_service import ensure_area_schema, seed_default_areas
from app.config import (
    AUTO_MEDICAL_KNOWLEDGE_MAX_CONCURRENT_JOBS,
    WEATHER_AI_COUNT_V2_PARENT_ENABLED,
    validate_security_configuration,
)
from app.services.auto_medical_knowledge_worker import (
    recover_interrupted_auto_medical_knowledge_jobs,
    run_auto_medical_knowledge_worker,
)
from app.services.weather_ai_count_preview_service import get_preview_count_service
from migrations.v002_medical_evidence_content import upgrade as upgrade_medical_evidence_content
from migrations.v003_medical_knowledge_publication import upgrade as upgrade_medical_publication
from migrations.v004_medical_knowledge_unpublish import upgrade as upgrade_medical_unpublish
from migrations.v005_medical_knowledge_topic_sources import upgrade as upgrade_medical_topic_sources
from migrations.v006_medical_knowledge_pediatric_population import (
    upgrade as upgrade_medical_pediatric_population,
)
from migrations.v007_medical_knowledge_general_factors import (
    upgrade as upgrade_medical_general_factors,
)
from migrations.v008_auto_medical_knowledge import upgrade as upgrade_auto_medical_knowledge
from migrations.v009_auto_medical_knowledge_runtime_toggle import (
    upgrade as upgrade_auto_medical_knowledge_runtime_toggle,
)
from migrations.v010_auto_medical_knowledge_provider_cooldown import (
    upgrade as upgrade_auto_medical_knowledge_provider_cooldown,
)
from migrations.v011_auto_numeric_claim_contract import (
    upgrade as upgrade_auto_numeric_claim_contract,
)
from migrations.v012_auto_safe_fallback import upgrade as upgrade_auto_safe_fallback
from migrations.v013_auto_multi_tier_generation import (
    upgrade as upgrade_auto_multi_tier_generation,
)
from migrations.v014_auto_topic_visibility import upgrade as upgrade_auto_topic_visibility
from migrations.v015_medical_evidence_providers import (
    upgrade as upgrade_medical_evidence_providers,
)
from migrations.v016_who_evidence_content import (
    upgrade as upgrade_who_evidence_content,
)
from migrations.v017_medical_evidence_provider_settings import (
    upgrade as upgrade_medical_evidence_provider_settings,
)
from migrations.v018_parent_trusted_reference_curation import (
    upgrade as upgrade_parent_trusted_reference_curation,
)


from migrations.v019_reference_discovery import upgrade as upgrade_reference_discovery
from migrations.v020_reference_document_visibility import upgrade as upgrade_reference_documents
from migrations.v021_weather_ai_parent_policy import upgrade as upgrade_weather_ai_parent_policy
from app.routers import parent_disease_references, weather_ai_parent_policies
from app.routers import weather_ai_count_preview
from app.routers import weather_ai_count_parent
from app.routers import disease_analytics
from app.routers import analytics_exploration
from app.routers import notifications
from app.services.reference_discovery_worker import run_reference_discovery_worker


@asynccontextmanager
async def lifespan(_: FastAPI):
    validate_security_configuration()
    if engine.dialect.name == "mssql":
        from app.schema_readiness import require_sqlserver_schema
        database_name = require_sqlserver_schema(engine, require_v028=True)
        logging.getLogger("uvicorn.error").info("Database verified: mssql / %s", database_name)
    elif os.getenv("GRADUATION_ENV", "").strip().lower() == "production":
        raise RuntimeError("Graduation production requires SQL Server migration v028")
    else:
        # v023 bibliography requires an explicit, approved migration.
        Base.metadata.create_all(bind=engine, tables=[table for table in Base.metadata.sorted_tables
            if not table.info.get("requires_explicit_migration")])
        upgrade_medical_evidence_content(engine)
        upgrade_medical_publication(engine)
        upgrade_medical_unpublish(engine)
        upgrade_medical_topic_sources(engine)
        upgrade_medical_pediatric_population(engine)
        upgrade_medical_general_factors(engine)
        upgrade_auto_medical_knowledge(engine)
        upgrade_auto_medical_knowledge_runtime_toggle(engine)
        upgrade_auto_medical_knowledge_provider_cooldown(engine)
        upgrade_auto_numeric_claim_contract(engine)
        upgrade_auto_safe_fallback(engine)
        upgrade_auto_multi_tier_generation(engine)
        upgrade_auto_topic_visibility(engine)
        upgrade_medical_evidence_providers(engine)
        upgrade_who_evidence_content(engine)
        upgrade_medical_evidence_provider_settings(engine)
        upgrade_parent_trusted_reference_curation(engine)
        upgrade_reference_discovery(engine)
        upgrade_reference_documents(engine)
        upgrade_weather_ai_parent_policy(engine)
        ensure_area_schema(engine)
        with SessionLocal() as db:
            seed_default_areas(db)
    if WEATHER_AI_COUNT_V2_PARENT_ENABLED:
        # Parent readiness must never depend on Binary V3 or silently use it.
        try:
            get_preview_count_service().bundle.load()
        except Exception as exc:
            raise RuntimeError("Weather AI Count V2 preload failed; no V3 fallback") from exc
    if engine.dialect.name == "sqlite":
        recover_interrupted_auto_medical_knowledge_jobs()
    stop_event = asyncio.Event()
    workers = [
        asyncio.create_task(run_auto_medical_knowledge_worker(stop_event))
        for _ in range(AUTO_MEDICAL_KNOWLEDGE_MAX_CONCURRENT_JOBS)
    ]
    workers.append(asyncio.create_task(run_reference_discovery_worker(stop_event)))
    try:
        yield
    finally:
        stop_event.set()
        if workers:
            await asyncio.gather(*workers, return_exceptions=True)

app = FastAPI(
    title="Seasonal Disease Forecast API",
    description="Backend cho hệ thống phân tích dữ liệu bệnh nhi theo mùa vụ.",
    version="0.1.0",
    lifespan=lifespan,
)


@app.exception_handler(OperationalError)
async def storage_unavailable(_request, exc):
    # The request session rolls back before responding. Never retry a partial
    # business transaction, emit SQL parameters, or report a write as successful.
    diagnostic = str(exc.orig)
    retryable = any(code in diagnostic for code in ("1205", "1222", "40001", "HYT00"))
    return JSONResponse(status_code=503, headers={"Retry-After": "1"}, content={"detail": {
        "code": "DATABASE_BUSY_RETRY" if retryable else "DATABASE_UNAVAILABLE",
        "message": "Dữ liệu đang bận. Vui lòng thử lại." if retryable else "Kết nối dữ liệu tạm thời không khả dụng. Vui lòng thử lại."
    }})

cors_origins = [
    origin.strip()
    for origin in os.getenv(
        "CORS_ALLOW_ORIGINS",
        "http://localhost:5173,http://127.0.0.1:5173,http://localhost:5174,http://127.0.0.1:5174",
    ).split(",")
    if origin.strip()
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

@app.get("/")
def root():
    return {
        "message": "Seasonal Disease Forecast API is running.",
        "docs": "/docs"
    }

app.include_router(auth.router)
app.include_router(admin.router)
app.include_router(import_data.router)
app.include_router(dashboard.router)
app.include_router(forecast.router)
app.include_router(public.router)
app.include_router(reports.router)
app.include_router(weather_ai.router)
app.include_router(areas.router)
app.include_router(medical_knowledge_pubmed.router)
app.include_router(medical_knowledge_pubmed.options_router)
app.include_router(medical_knowledge_drafts.router)
app.include_router(medical_knowledge_service_status.router)
app.include_router(auto_medical_knowledge.router)
app.include_router(medical_evidence_provider_settings.router)
app.include_router(medical_evidence_reviewed.router)


app.include_router(reference_discovery.router)
app.include_router(weather_ai_parent_policies.router)
app.include_router(parent_disease_references.router)
app.include_router(weather_ai_count_preview.router)
app.include_router(weather_ai_count_parent.router)
app.include_router(disease_analytics.router)
app.include_router(analytics_exploration.router)
app.include_router(notifications.router)
