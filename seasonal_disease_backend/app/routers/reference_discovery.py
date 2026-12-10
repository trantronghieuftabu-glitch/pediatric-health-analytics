from typing import Annotated, Literal
from datetime import datetime
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session
from app.database import get_db
from app.models import User
from app.security import require_admin, require_admin_read_only
from app.services.bibliography_permissions import require_reference_manager, require_reference_reader
from app.services.bibliography_controls import global_state, change_global, change_topic, BibliographySchemaRequired, BibliographyConflict
from app.bibliography_schemas import BibliographyPauseUpdate, TopicVisibilityUpdate
from app.bibliography_models import BibliographyEvent
from sqlalchemy import select
from app.reference_discovery_schemas import ReferenceTopicCreate, ReferenceTopicUpdate, ReferenceSearchNow, ReferenceDocumentAdd, ReferenceDocumentUpdate
from app.services.reference_document_service import ReferenceDocumentService
from app.services.reference_topic_service import ReferenceTopicService, ReferenceTopicError, ReferenceTopicConflict
from app.services.reference_discovery_service import ReferenceDiscoveryService, ReferenceSchedulingError

router = APIRouter(prefix="/api/medical-knowledge/reference-topics", tags=["Reference Topics"])
Actor = Annotated[User, Depends(require_reference_manager)]
ReadActor = Annotated[User, Depends(require_reference_reader)]
DB = Annotated[Session, Depends(get_db)]

def perform(db, operation):
    try:
        return operation()
    except BibliographySchemaRequired as exc:
        db.rollback()
        raise HTTPException(503,detail={'code':'BIBLIOGRAPHY_SCHEMA_UPGRADE_REQUIRED','message':str(exc)}) from exc
    except BibliographyConflict as exc:
        db.rollback()
        raise HTTPException(409,detail={'code':'BIBLIOGRAPHY_CONFLICT','message':str(exc)}) from exc
    except ReferenceSchedulingError as exc:
        db.rollback()
        raise HTTPException(409 if exc.code in {'PROVIDER_DISABLED', 'ACTIVE_JOB', 'COOLDOWN', 'TOPIC_ARCHIVED'} else 503,
            detail={"code": exc.code, "message": str(exc)}) from exc
    except ReferenceTopicConflict as exc:
        db.rollback()
        raise HTTPException(409, detail={"code": "TOPIC_CONFLICT", "message": str(exc)}) from exc
    except (ReferenceTopicError, ValueError) as exc:
        db.rollback()
        raise HTTPException(422, detail={"code": "TOPIC_VALIDATION", "message": str(exc)}) from exc
    except Exception as exc:
        db.rollback()
        raise HTTPException(503, detail={"code": "REFERENCE_DISCOVERY_UNAVAILABLE", "message": "Dịch vụ nguồn tham khảo tạm thời không khả dụng."}) from exc

@router.get('/settings')
def read_settings(_actor: ReadActor, db: DB):
    return perform(db,lambda:global_state(db))


@router.patch('/settings')
def update_settings(request: BibliographyPauseUpdate, actor: Annotated[User,Depends(require_admin)], db: DB):
    return perform(db,lambda:change_global(db,request,actor.id))


@router.get('/settings/history')
def settings_history(_actor: Annotated[User,Depends(require_admin_read_only)], db: DB):
    def history():
        global_state(db)
        rows=db.scalars(select(BibliographyEvent).where(BibliographyEvent.action=='GLOBAL_PAUSE').order_by(BibliographyEvent.id.desc()).limit(100)).all()
        return {'events':[{key:getattr(row,key) for key in ('id','action','topic_id','source_id','actor_id','before','after','created_at')} for row in rows]}
    return perform(db,history)


@router.get("")
def list_topics(_actor: ReadActor, db: DB, search: str = Query("", max_length=200), disease_group_id: str | None = None,
                factor_type: str | None = Query(None, pattern="^(WEATHER|AGE|SEX|SEASONALITY)$"),
                factor_key: str | None = Query(None, max_length=32),
                documents: Literal["with", "without"] | None = None,
                include_archived: bool = False, offset: int = Query(0, ge=0), limit: int = Query(50, ge=1, le=100)):
    return perform(db, lambda: ReferenceTopicService(db).list(search=search, disease_group_id=disease_group_id,
        factor_type=factor_type, factor_key=factor_key, documents=documents,
        include_archived=include_archived, offset=offset, limit=limit))

@router.post("", status_code=201)
def create_topic(request: ReferenceTopicCreate, actor: Actor, db: DB):
    return perform(db, lambda: ReferenceTopicService(db).create(request, actor.id))

@router.get("/{topic_id}")
def topic_detail(topic_id: int, _actor: ReadActor, db: DB):
    return perform(db, lambda: ReferenceTopicService(db).detail(topic_id))

@router.patch("/{topic_id}")
def edit_topic(topic_id: int, request: ReferenceTopicUpdate, actor: Actor, db: DB):
    return perform(db, lambda: ReferenceTopicService(db).edit(topic_id, request, actor.id))


@router.patch('/{topic_id}/visibility')
def topic_visibility(topic_id: int, request: TopicVisibilityUpdate, actor: Actor, db: DB):
    def update_visibility():
        ReferenceTopicService(db).get(topic_id)
        return change_topic(db,topic_id,request,actor.id)
    return perform(db,update_visibility)


@router.post('/{topic_id}/documents/manual')
def manual_document(topic_id: int, _actor: Actor):
    raise HTTPException(410, detail={"code": "TOPIC_MANUAL_LINK_RETIRED",
        "message": "Hãy thêm liên kết thủ công trong thư viện tài liệu theo nhóm bệnh."})


@router.delete('/{topic_id}')
def delete_topic(topic_id: int, actor: Actor, db: DB, expected_version: int = Query(ge=0)):
    def remove():
        service = ReferenceTopicService(db)
        current = service.view(service.get(topic_id))
        return service.edit(topic_id, ReferenceTopicUpdate(expected_version=expected_version,
            title=current['title'], note=current['note'], archived=True), actor.id)
    return perform(db, remove)


@router.post('/{topic_id}/documents/search')
def search_documents(topic_id: int, request: ReferenceSearchNow, _actor: Actor, db: DB):
    return perform(db, lambda: ReferenceDiscoveryService(db).manual_search(topic_id, request.provider_ids, request.keyword))


@router.post('/{topic_id}/documents', status_code=201)
def add_document(topic_id: int, request: ReferenceDocumentAdd, actor: Actor, db: DB):
    return perform(db, lambda: ReferenceDocumentService(db, ReferenceTopicService(db)).add(
        topic_id, request.source_id, actor.id, request.expected_version))


@router.patch('/{topic_id}/documents/{source_id}')
def show_document(topic_id: int, source_id: int, request: ReferenceDocumentUpdate, actor: Actor, db: DB):
    return perform(db, lambda: ReferenceDocumentService(db, ReferenceTopicService(db)).change(
        topic_id, source_id, actor.id, request.expected_version, visible=request.visible))


@router.delete('/{topic_id}/documents/{source_id}')
def delete_document(topic_id: int, source_id: int, actor: Actor, db: DB, expected_version: int = Query(gt=0)):
    return perform(db, lambda: ReferenceDocumentService(db, ReferenceTopicService(db)).change(
        topic_id, source_id, actor.id, expected_version, delete=True))

@router.post("/{topic_id}/search", status_code=202)
def search_now(topic_id: int, request: ReferenceSearchNow, _actor: Actor, db: DB):
    def enqueue():
        service = ReferenceDiscoveryService(db)
        queued = service.enqueue(topic_id, provider_ids=request.provider_ids, keyword=request.keyword, manual=True)
        topic = service.topics.detail(topic_id)
        discovery = topic['discovery']
        reason = ('QUEUED' if queued else 'TOPIC_ARCHIVED' if topic['archived'] else
            'ACTIVE_JOB' if discovery and discovery['status'] in {'PENDING', 'RUNNING'} else
            'COOLDOWN' if discovery and discovery['next_retry_at'] and discovery['next_retry_at'] > datetime.utcnow() else
            'QUEUE_BUSY')
        return {"queued": queued, "reason": reason, "topic": topic}
    return perform(db, enqueue)
