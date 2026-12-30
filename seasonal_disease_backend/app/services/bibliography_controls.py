"""Independent visibility, CAS and append-only control audit. No caching."""
from datetime import datetime
from sqlalchemy import select, update, union_all, false
from sqlalchemy.exc import SQLAlchemyError, IntegrityError
from app.bibliography_models import BibliographySettings as Settings, BibliographyTopicVisibility as Visibility, BibliographyEvent as Event, TABLES


class BibliographySchemaRequired(RuntimeError):
    pass


class BibliographyConflict(ValueError):
    pass


def audit_event(db, action, *, topic_id=None, source_id=None, actor_id=None, before=None, after):
    db.add(Event(action=action,topic_id=topic_id,source_id=source_id,actor_id=actor_id,before=before,after=after))


def global_state(db):
    with db.no_autoflush:
        try:
            # SELECT-only readiness check, including partial migrations. No
            # inspector cache or implicit startup DDL and no table rows scanned.
            db.execute(union_all(*[select(list(table.primary_key.columns)[0]).where(false()) for table in TABLES]))
            row = db.scalar(select(Settings).where(Settings.id == 1).execution_options(populate_existing=True))
        except SQLAlchemyError as exc:
            raise BibliographySchemaRequired("Cần áp dụng migration v023 trước khi dùng quản lý tài liệu mới.") from exc
        return {"paused":bool(row and row.paused),"version":row.version if row else 0,"schema_ready":True}


def topic_state(db, topic_id):
    with db.no_autoflush:
        row = db.scalar(select(Visibility).where(Visibility.topic_id == topic_id).execution_options(populate_existing=True))
        return {"enabled":row.enabled if row else True,"visibility_version":row.version if row else 0}


def change_global(db, request, actor_id):
    before = global_state(db)
    if before['version']!=request.expected_version:raise BibliographyConflict("Trạng thái đã thay đổi. Hãy tải lại trước khi lưu.")
    try:
        if request.expected_version == 0:
            db.add(Settings(id=1,paused=request.paused,version=1,updated_by=actor_id));db.flush()
        else:
            result = db.execute(update(Settings).where(Settings.id == 1,Settings.version == request.expected_version).values(
                paused=request.paused,version=Settings.version+1,updated_by=actor_id,updated_at=datetime.utcnow()))
            if result.rowcount != 1: raise BibliographyConflict("Trạng thái đã thay đổi. Hãy tải lại trước khi lưu.")
        audit_event(db,"GLOBAL_PAUSE",actor_id=actor_id,before=before,after={"paused":request.paused,"version":request.expected_version+1})
        db.commit();db.expire_all();return global_state(db)
    except IntegrityError as exc:
        db.rollback();raise BibliographyConflict("Trạng thái đã thay đổi. Hãy tải lại trước khi lưu.") from exc


def change_topic(db, topic_id, request, actor_id):
    global_state(db)
    before = topic_state(db,topic_id)
    if before['visibility_version']!=request.expected_version:raise BibliographyConflict("Topic đã thay đổi. Hãy tải lại trước khi lưu.")
    try:
        if request.expected_version == 0:
            db.add(Visibility(topic_id=topic_id,enabled=request.enabled,updated_by=actor_id));db.flush()
        else:
            result=db.execute(update(Visibility).where(Visibility.topic_id==topic_id,Visibility.version==request.expected_version).values(
                enabled=request.enabled,version=Visibility.version+1,updated_by=actor_id,updated_at=datetime.utcnow()))
            if result.rowcount!=1:raise BibliographyConflict("Topic đã thay đổi. Hãy tải lại trước khi lưu.")
        audit_event(db,"TOPIC_VISIBILITY",topic_id=topic_id,actor_id=actor_id,before=before,
            after={"enabled":request.enabled,"visibility_version":request.expected_version+1})
        db.commit();db.expire_all();return topic_state(db,topic_id)
    except IntegrityError as exc:
        db.rollback();raise BibliographyConflict("Topic đã thay đổi. Hãy tải lại trước khi lưu.") from exc
