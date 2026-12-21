from typing import Annotated

from fastapi import APIRouter, Depends, HTTPException, Query, Response
from sqlalchemy import delete, select, update
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import User
from app.parent_display_models import ParentDiseaseReference as Link, utc_now
from app.parent_display_schemas import DiseaseReference, DiseaseReferenceInput, DiseaseReferenceUpdate, PublicDiseaseReference
from app.permissions import PARENT_DISEASE_REFERENCES
from app.routers.weather_ai_count_parent import require_parent_count_enabled
from app.routers.weather_ai_parent_policies import get_policy_service
from app.security import require_permission
from app.services.reference_document_identity import manual_external_id
from app.services.weather_ai_parent_policy_service import PolicyStorageError, WeatherAIParentPolicyService

router = APIRouter(tags=["Parent disease references"])
ADMIN = "/api/admin/parent-disease-references"
PUBLIC = "/api/public/parent-disease-references"
DB = Annotated[Session, Depends(get_db)]
Reader = Annotated[User, Depends(require_permission(PARENT_DISEASE_REFERENCES, read_only=True))]
Writer = Annotated[User, Depends(require_permission(PARENT_DISEASE_REFERENCES))]
Policy = Annotated[WeatherAIParentPolicyService, Depends(get_policy_service)]


def require_group(policy, group_id):
    if group_id not in policy.catalog.by_id:
        raise HTTPException(404, "Không tìm thấy nhóm bệnh Count V2.")


def storage_failure():
    return HTTPException(503, "Chưa truy cập được thư viện nhóm bệnh. Kiểm tra migration v027.")


def list_links(db, group_id, *, visible_only=False):
    query = select(Link).where(Link.disease_group_id == group_id)
    if visible_only:
        query = query.where(Link.visible.is_(True))
    try:
        return db.scalars(query.order_by(Link.display_order, Link.id)).all()
    except SQLAlchemyError as exc:
        raise storage_failure() from exc


@router.get(ADMIN + "/groups")
def list_groups(_actor: Reader, policy: Policy):
    return [{"disease_group_id": row.disease_group_id, "disease_name": row.disease_name} for row in policy.catalog.diseases]


@router.get(ADMIN + "/{group_id}", response_model=list[DiseaseReference])
def admin_list(group_id: str, _actor: Reader, policy: Policy, db: DB):
    require_group(policy, group_id)
    return list_links(db, group_id)


@router.get(PUBLIC + "/{group_id}", response_model=list[PublicDiseaseReference],
            dependencies=[Depends(require_parent_count_enabled)])
def public_list(group_id: str, response: Response, policy: Policy, db: DB):
    response.headers["Cache-Control"] = "no-store"
    require_group(policy, group_id)
    try:
        if not policy.get_policy(group_id).enabled:
            return []
    except PolicyStorageError as exc:
        raise storage_failure() from exc
    return list_links(db, group_id, visible_only=True)


@router.post(ADMIN + "/{group_id}", status_code=201, response_model=DiseaseReference)
def add_link(group_id: str, payload: DiseaseReferenceInput, actor: Writer, policy: Policy, db: DB):
    require_group(policy, group_id)
    try:
        row = Link(disease_group_id=group_id, url_sha256=manual_external_id(payload.url), **payload.model_dump(),
                   created_by=actor.id)
        db.add(row)
        db.flush()
        result = DiseaseReference.model_validate(row)
        db.commit()
        return result
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "Liên kết đã có trong nhóm bệnh hoặc dữ liệu đã thay đổi.") from exc
    except SQLAlchemyError as exc:
        db.rollback()
        raise storage_failure() from exc


def mutation_target(group_id, link_id, version):
    return (Link.disease_group_id == group_id, Link.id == link_id, Link.version == version)


@router.patch(ADMIN + "/{group_id}/{link_id}", response_model=DiseaseReference)
def edit_link(group_id: str, link_id: int, payload: DiseaseReferenceUpdate, _actor: Writer, policy: Policy, db: DB):
    require_group(policy, group_id)
    try:
        result = db.execute(update(Link).where(*mutation_target(group_id, link_id, payload.expected_version)).values(
            **payload.model_dump(exclude={"expected_version"}), url_sha256=manual_external_id(payload.url),
            version=payload.expected_version + 1, updated_at=utc_now()))
        if result.rowcount != 1:
            db.rollback()
            raise HTTPException(409, "Liên kết đã thay đổi. Hãy tải lại danh sách.")
        saved = DiseaseReference.model_validate(db.get(Link, link_id, populate_existing=True))
        db.commit()
        return saved
    except IntegrityError as exc:
        db.rollback()
        raise HTTPException(409, "Liên kết đã có trong nhóm bệnh hoặc dữ liệu đã thay đổi.") from exc
    except SQLAlchemyError as exc:
        db.rollback()
        raise storage_failure() from exc


@router.delete(ADMIN + "/{group_id}/{link_id}", status_code=204)
def remove_link(group_id: str, link_id: int, _actor: Writer, policy: Policy, db: DB,
                expected_version: int = Query(ge=1, lt=2147483647)):
    require_group(policy, group_id)
    try:
        result = db.execute(delete(Link).where(*mutation_target(group_id, link_id, expected_version)))
        if result.rowcount != 1:
            db.rollback()
            raise HTTPException(409, "Liên kết đã thay đổi. Hãy tải lại danh sách.")
        db.commit()
        return Response(status_code=204)
    except SQLAlchemyError as exc:
        db.rollback()
        raise storage_failure() from exc
