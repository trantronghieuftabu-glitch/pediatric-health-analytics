from typing import Any

import logging
import re

from fastapi import APIRouter, BackgroundTasks, Depends, HTTPException, Response
from pydantic import BaseModel, Field
from sqlalchemy.orm import Session

from app.database import get_db
from app.config import (
    AUTO_MEDICAL_KNOWLEDGE_INSUFFICIENT_STALE_DAYS,
    AUTO_MEDICAL_KNOWLEDGE_MAX_RETRIES,
)
from app.models import DiseaseCode, DiseaseKnowledge
from app.published_medical_knowledge_schemas import (
    PublishedMedicalKnowledgeBatchRequest,
    PublishedMedicalKnowledgeBatchResponse,
)
from app.services.published_medical_knowledge_read_service import (
    PublishedMedicalKnowledgeReadService,
)
from app.services.auto_medical_knowledge_service import AutoMedicalKnowledgeQueueService
from app.services.trusted_reference_read_service import TrustedReferenceReadService
from app.services.reference_discovery_service import schedule_reference_discovery
from app.trusted_reference_schemas import TrustedReferenceBatchRequest, TrustedReferenceBatchResponse
from app.services.weather_ai_features import DEFAULT_TIMEZONE
from app.services.weather_ai_count_preview_service import get_preview_count_service
from app.services.weather_ai_count_catalog import load_count_policy_catalog
from app.routers.weather_ai_count_parent import require_parent_count_enabled

logger = logging.getLogger(__name__)

router = APIRouter(prefix="/api/public", tags=["Public"])


class ParentRiskRequest(BaseModel):
    age_group: str = Field(..., description="Nhóm tuổi của trẻ, ví dụ: 1-5 tuổi")
    gender: str = Field(..., description="Giới tính của trẻ")
    top_k: int = Field(5, ge=1, le=20)
    latitude: float | None = None
    longitude: float | None = None
    timezone: str = Field(DEFAULT_TIMEZONE)
    weather: dict[str, Any] | None = None


def get_published_medical_knowledge_read_service(
    db: Session = Depends(get_db),
) -> PublishedMedicalKnowledgeReadService:
    queue = AutoMedicalKnowledgeQueueService(
        db,
        max_retries=AUTO_MEDICAL_KNOWLEDGE_MAX_RETRIES,
        insufficient_stale_days=AUTO_MEDICAL_KNOWLEDGE_INSUFFICIENT_STALE_DAYS,
    )
    return PublishedMedicalKnowledgeReadService(
        db,
        auto_queue=queue,
    )

_ICD_CATEGORY = r"[A-Z][0-9]{2}(?:\.[A-Z0-9]+)?"
_ICD_RANGE = rf"{_ICD_CATEGORY}(?:-{_ICD_CATEGORY})?"
_REPORT_GROUP = re.compile(rf"{_ICD_RANGE}(?:,{_ICD_RANGE})*")


def _report_group_code(value: str | None) -> str | None:
    code = re.sub(r"\s+", "", value or "").upper()
    return code if _REPORT_GROUP.fullmatch(code) else None


def _symptom_report_codes(db: Session, rows: list[DiseaseKnowledge]) -> dict[int, str | None]:
    # Import stores the reporting code as the final field in the source metadata.
    codes = {row.id: _report_group_code((row.source or "").rpartition("; MANHOMBAOCAO=")[2]) for row in rows}
    missing = [row for row in rows if codes[row.id] is None]
    if missing:
        catalog: dict[str, set[str]] = {}
        for name, raw_code in db.query(DiseaseCode.group_name, DiseaseCode.report_group_code).distinct():
            code = _report_group_code(raw_code)
            if name and code:
                catalog.setdefault(name.strip().casefold(), set()).add(code)
        for row in missing:
            candidates = catalog.get(row.disease_group.strip().casefold(), set())
            if len(candidates) == 1:
                codes[row.id] = next(iter(candidates))
    return codes


@router.get("/disease-knowledge")
def disease_knowledge(db: Session = Depends(get_db), symptom_scope: bool = False):
    rows = db.query(DiseaseKnowledge).order_by(DiseaseKnowledge.id.desc()).all()
    codes = _symptom_report_codes(db, rows) if symptom_scope else None
    return [
        {
            "id": r.id,
            "disease_group": r.disease_group,
            "title": r.title,
            "description": r.description,
            "symptoms": r.symptoms,
            "warning_signs": r.warning_signs,
            "prevention": r.prevention,
            **({"report_group_code": codes[r.id]} if codes is not None else {}),
        }
        for r in rows
    ]


@router.post(
    "/medical-knowledge/published",
    response_model=PublishedMedicalKnowledgeBatchResponse,
)
def published_medical_knowledge(
    payload: PublishedMedicalKnowledgeBatchRequest,
    service: PublishedMedicalKnowledgeReadService = Depends(
        get_published_medical_knowledge_read_service
    ),
):
    """Return only consistent, current publication-safe Medical Knowledge views."""

    return service.read_batch(payload)


def get_trusted_reference_read_service(
    db: Session = Depends(get_db),
) -> TrustedReferenceReadService:
    return TrustedReferenceReadService(db)


@router.post("/trusted-references", response_model=TrustedReferenceBatchResponse)
def trusted_references(
    payload: TrustedReferenceBatchRequest,
    background_tasks: BackgroundTasks,
    response: Response,
    db: Session = Depends(get_db),
    service: TrustedReferenceReadService = Depends(get_trusted_reference_read_service),
):
    """Current policy-eligible bibliography; never cache control decisions."""
    response.headers['Cache-Control'] = 'no-store, max-age=0'
    result = service.read_batch(payload)
    missing = [item.selector for item in result.items if not item.references]
    missing = service.discovery_candidates(missing)
    if missing:
        background_tasks.add_task(schedule_reference_discovery, db.get_bind(), missing)
    return result


@router.get("/weather-options", dependencies=[Depends(require_parent_count_enabled)])
def public_weather_options():
    try:
        bundle = get_preview_count_service().bundle
        bundle.load()
        catalog = load_count_policy_catalog()
        return {
            "age_groups": list(bundle.category_mappings["age_group"]),
            "genders": list(bundle.category_mappings["gender"]),
            "disease_catalog": [{"disease_id": item.disease_group_id,
                "disease_group_id": item.disease_group_id,
                "disease_name": item.disease_name, "disease_group_name": item.disease_name,
                "report_group_code": item.report_group_code}
                for item in catalog.diseases],
            "ranking_universe": len(bundle.disease_order),
        }
    except Exception as exc:
        raise HTTPException(503, detail={"code": "COUNT_PARENT_UNAVAILABLE",
            "message": "Dự báo hiện chưa sẵn sàng. Vui lòng thử lại sau."}) from exc


@router.post("/parent-risk")
def parent_risk(payload: ParentRiskRequest):
    """Retired Graduation public V3 route; never executes a Binary model."""
    raise HTTPException(410, detail={"code": "PARENT_V3_RETIRED",
        "message": "Trang phụ huynh sử dụng dự báo Count V2.",
        "endpoint": "/api/public/parent-count-v2"})
