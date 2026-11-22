from datetime import datetime
from sqlalchemy import func, or_, select, update
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session
from app.config import NCBI_EMAIL, NCBI_TOOL, WEATHER_AI_V3_MODEL_MANIFEST, WEATHER_AI_V3_DISEASE_CATALOG
from app.medical_knowledge_models import MedicalKnowledgeTopic as Topic, MedicalEvidenceProviderSetting as ProviderSetting
from app.reference_discovery_models import ReferenceTopicMetadata as Metadata, ReferenceDiscoveryJob as Job
from app.repositories.medical_knowledge_repository import MedicalKnowledgeRepository
from app.services.medical_knowledge_pubmed_service import load_deployed_disease_options
from app.reference_discovery_schemas import ReferenceTopicSelector
from app.services.trusted_reference_read_service import TrustedReferenceReadService
from app.trusted_reference_schemas import TrustedReferenceBatchRequest
from app.services.bibliography_controls import global_state, topic_state, BibliographySchemaRequired
from app.reference_document_models import ReferenceDocumentState

class ReferenceTopicError(ValueError):
    pass

class ReferenceTopicConflict(ReferenceTopicError):
    pass

class ReferenceTopicService:
    def __init__(self, db: Session, *, catalog=None):
        self.db = db
        self.catalog = catalog if catalog is not None else dict(load_deployed_disease_options(
            str(WEATHER_AI_V3_MODEL_MANIFEST), str(WEATHER_AI_V3_DISEASE_CATALOG)))
        self.repository = MedicalKnowledgeRepository(db)

    def providers(self, workflow="AUTO"):
        enabled = {(r.provider_id, r.workflow): r.enabled for r in self.db.scalars(select(ProviderSetting))}
        from app.services.medical_evidence_provider_settings_service import DEFAULT_PROVIDER_ENABLEMENT
        import re
        configured = bool(NCBI_EMAIL) and bool(re.fullmatch(r"[A-Za-z0-9_.-]+", NCBI_TOOL))
        return [{"provider_id": p, "enabled": bool(enabled.get((p, workflow), DEFAULT_PROVIDER_ENABLEMENT[(p, workflow)])),
                 "configured": configured if p == "PUBMED" else True,
                 "reason_code": (None if configured else "NCBI_EMAIL_REQUIRED" if not NCBI_EMAIL else "NCBI_TOOL_INVALID") if p == "PUBMED" else None}
                for p in ("PUBMED", "WHO")]

    def get(self, topic_id):
        row = self.db.get(Topic, topic_id)
        if row is None or row.disease_group_id not in self.catalog:
            raise ReferenceTopicError("Topic không tồn tại trong danh mục đang triển khai.")
        ReferenceTopicSelector(disease_group_id=row.disease_group_id, factor_type=row.factor_type,
                               factor_key=row.factor_key, factor_value=row.factor_value).canonical()
        return row

    def view(self, row):
        metadata = self.db.get(Metadata, row.id)
        job = self.db.get(Job, row.id)
        try:
            global_state(self.db)
            controls={**topic_state(self.db,row.id),'bibliography_ready':True}
        except BibliographySchemaRequired:
            controls={'enabled':False,'visibility_version':0,'bibliography_ready':False}
        counts=self.db.execute(select(ReferenceDocumentState.visible,func.count()).where(
            ReferenceDocumentState.topic_id==row.id,ReferenceDocumentState.deleted.is_(False)).group_by(ReferenceDocumentState.visible)).all()
        controls.update(documents_on=sum(count for shown,count in counts if shown),documents_off=sum(count for shown,count in counts if not shown))
        return {**controls, "id": row.id, "disease_group_id": row.disease_group_id, "disease_name": self.catalog.get(row.disease_group_id, row.disease_group_id),
                "factor_type": row.factor_type, "factor_key": row.factor_key, "factor_value": row.factor_value,
                "title": metadata.title if metadata else "", "note": metadata.note if metadata else "",
                "archived": bool(metadata and metadata.archived), "version": metadata.version if metadata else 0,
                "discovery": ({k: getattr(job, k) for k in ("status", "source_count", "error_code", "attempt_count", "last_run_at", "next_retry_at", "diagnostics")} if job else None)}

    def list(self, *, search="", disease_group_id=None, factor_type=None, include_archived=False, offset=0, limit=50):
        q = select(Topic).outerjoin(Metadata, Metadata.topic_id == Topic.id).where(Topic.disease_group_id.in_(self.catalog))
        if not include_archived:
            q = q.where(or_(Metadata.topic_id.is_(None), Metadata.archived.is_(False)))
        if disease_group_id:
            q = q.where(Topic.disease_group_id == disease_group_id)
        if factor_type:
            q = q.where(Topic.factor_type == factor_type)
        if search.strip():
            token = search.strip().casefold()
            ids = [key for key, name in self.catalog.items() if token in name.casefold() or token == key]
            pattern = "%" + token.replace("!", "!!").replace("%", "!%").replace("_", "!_") + "%"
            q = q.where(or_(Topic.disease_group_id.in_(ids), func.lower(Metadata.title).like(pattern, escape="!"),
                           func.lower(Topic.factor_key).like(pattern, escape="!")))
        total = self.db.scalar(select(func.count()).select_from(q.subquery()))
        rows = self.db.scalars(q.order_by(Topic.id).offset(offset).limit(limit))
        return {"items": [self.view(row) for row in rows], "total": total, "offset": offset, "limit": limit}

    def create(self, request, actor_id):
        global_state(self.db)
        selected = request.canonical()
        if selected['disease_group_id'] not in self.catalog:
            raise ReferenceTopicError("Nhóm bệnh không thuộc danh mục đang triển khai.")
        try:
            if self.repository.get_topic_by_selector(**selected):
                raise ReferenceTopicConflict("Topic canonical đã tồn tại.")
            from app.medical_knowledge_schemas import MedicalTopicCreate
            row = self.repository.create_topic(MedicalTopicCreate(**selected, created_by=actor_id))
            self.db.add(Metadata(topic_id=row.id, title=request.title.strip(), note=request.note.strip(), updated_by=actor_id))
            self.db.commit()
            return self.view(row)
        except IntegrityError as exc:
            self.db.rollback()
            raise ReferenceTopicConflict("Topic canonical đã tồn tại.") from exc

    def edit(self, topic_id, request, actor_id):
        global_state(self.db)
        row = self.get(topic_id)
        now = datetime.utcnow()
        values = dict(title=request.title.strip(), note=request.note.strip(), archived=request.archived, updated_at=now, updated_by=actor_id)
        try:
            if request.expected_version == 0:
                self.db.add(Metadata(topic_id=topic_id, version=1, **values))
                self.db.flush()
            else:
                result = self.db.execute(update(Metadata).where(Metadata.topic_id == topic_id, Metadata.version == request.expected_version)
                                         .values(**values, version=request.expected_version + 1))
                if result.rowcount != 1:
                    raise ReferenceTopicConflict("Topic đã thay đổi. Hãy tải lại trước khi sửa.")
            # Invalidate a running worker's lease on archive so it cannot persist/approve.
            if request.archived:
                self.db.execute(update(Job).where(Job.topic_id == topic_id).values(status="NO_RESULT", lease_token=None, lease_until=None,
                                    error_code="TOPIC_ARCHIVED", next_retry_at=None, updated_at=now))
            self.db.commit()
            self.db.expire_all()
            return self.view(row)
        except (IntegrityError, ReferenceTopicConflict) as exc:
            self.db.rollback()
            raise ReferenceTopicConflict("Topic đã thay đổi. Hãy tải lại trước khi sửa.") from exc

    def detail(self, topic_id):
        # This projection reuses the actual Parent gate; it must not flush
        # unrelated pending state, enqueue discovery, or contact providers.
        with self.db.no_autoflush:
            row = self.get(topic_id)
            selected = ReferenceTopicSelector(disease_group_id=row.disease_group_id, factor_type=row.factor_type,
                                             factor_key=row.factor_key, factor_value=row.factor_value)
            result = self.view(row)
            from app.services.reference_document_service import ReferenceDocumentService
            result["documents"] = ReferenceDocumentService(self.db, self).list(topic_id)
            result["parent_references"] = TrustedReferenceReadService(self.db).read_batch(TrustedReferenceBatchRequest(items=[selected.model_dump()])).model_dump(mode="json")["items"][0]["references"]
            result["providers"] = self.providers("REVIEWED")
            return result
