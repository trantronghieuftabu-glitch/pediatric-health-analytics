"""Bounded, deterministic source discovery. No draft generator/LLM/prose publication."""
from datetime import datetime, timedelta
import logging
from uuid import uuid4
from sqlalchemy import and_, or_, select, update
from sqlalchemy.exc import IntegrityError, OperationalError
from sqlalchemy.orm import Session
from app.config import AUTO_MEDICAL_KNOWLEDGE_INSUFFICIENT_STALE_DAYS, AUTO_MEDICAL_KNOWLEDGE_MAX_RETRIES, AUTO_MEDICAL_KNOWLEDGE_RETRY_DELAY_SECONDS
from types import SimpleNamespace
from app.medical_knowledge_schemas import MedicalTopicCreate
from app.reference_discovery_models import ReferenceTopicMetadata as Metadata, ReferenceDiscoveryJob as Job
from app.repositories.medical_knowledge_repository import MedicalKnowledgeRepository
from app.services.medical_evidence_provider_factory import create_medical_evidence_provider_registry
from app.reference_discovery_schemas import ReferenceTopicSelector
from app.services.reference_topic_service import ReferenceTopicService, ReferenceTopicError, ReferenceTopicConflict

logger = logging.getLogger(__name__)
MAX_RESULTS_PER_PROVIDER = 5
MAX_JOB_SECONDS = 300
LEASE_SECONDS = 900
COOLDOWN = timedelta(days=AUTO_MEDICAL_KNOWLEDGE_INSUFFICIENT_STALE_DAYS)

class ReferenceSchedulingError(ReferenceTopicError):
    def __init__(self, code, message):
        super().__init__(message)
        self.code = code

def selector_of(topic):
    return ReferenceTopicSelector(disease_group_id=topic.disease_group_id, factor_type=topic.factor_type, factor_key=topic.factor_key, factor_value=topic.factor_value)

class ReferenceDiscoveryService:
    def __init__(self, db: Session, *, catalog=None, registry_factory=create_medical_evidence_provider_registry,
                 clock=datetime.utcnow):
        self.db = db
        self.topics = ReferenceTopicService(db, catalog=catalog)
        self.repository = MedicalKnowledgeRepository(db)
        self.registry_factory = registry_factory
        self.clock = clock
    def enqueue(self, topic_id, *, provider_ids=None, keyword="", manual=False, preview=False):
        from app.services.bibliography_controls import global_state
        global_state(self.db)
        self.topics.get(topic_id)
        workflow = "MANUAL_PREVIEW" if preview else "REVIEWED" if manual else "AUTO"
        providers = self.topics.providers("REVIEWED" if manual else "AUTO")
        enabled = {p['provider_id'] for p in providers if p['enabled']}
        chosen = sorted(set(provider_ids) & enabled) if provider_ids is not None else sorted(enabled)
        if provider_ids is not None and set(provider_ids) - enabled:
            raise ReferenceSchedulingError('PROVIDER_DISABLED', "Nhà cung cấp đã chọn chưa được bật.")
        if manual:
            for provider in providers:
                if provider['provider_id'] in chosen and not provider['configured']:
                    name = 'PubMed' if provider['provider_id'] == 'PUBMED' else provider['provider_id']
                    raise ReferenceSchedulingError(provider['provider_id'] + '_NOT_READY', name + ' hiện chưa sẵn sàng.')
        now = self.clock()
        try:
            with self.db.begin_nested():
                if self.db.get(Metadata, topic_id) is None:
                    self.db.add(Metadata(topic_id=topic_id))
                    self.db.flush()
                # Lock metadata before the job, matching archive's lock order.
                # A concurrent archive cannot slip between this check and insert.
                active = self.db.execute(update(Metadata).where(Metadata.topic_id == topic_id,
                    Metadata.archived.is_(False)).values(version=Metadata.version)).rowcount == 1
                existing = self.db.get(Job, topic_id)
                queued = False
                if active and existing is None:
                    self.db.add(Job(topic_id=topic_id, workflow=workflow, provider_ids=chosen, keyword=keyword, updated_at=now,
                        lease_until=now + timedelta(seconds=LEASE_SECONDS) if preview else None))
                    self.db.flush()
                    queued = True
                elif active and existing.status not in {"PENDING", "RUNNING"}:
                    eligible = or_(Job.next_retry_at.is_(None), Job.next_retry_at <= now)
                    if 'WHO' in chosen and 'WHO' not in existing.provider_ids:
                        # An operator has enabled a previously untried official
                        # provider. Reuse the slot once; subsequent reads still
                        # honor cooldown since the new snapshot contains WHO.
                        eligible = or_(eligible, Job.updated_at == existing.updated_at)
                    if manual:
                        eligible = or_(eligible, Job.status.in_(["SUCCEEDED", "NO_RESULT"]))
                    result = self.db.execute(update(Job).where(Job.topic_id == topic_id,
                        Job.status.not_in(["PENDING", "RUNNING"]), eligible).values(
                        status="PENDING", workflow=workflow, provider_ids=chosen, keyword=keyword,
                        attempt_count=0, error_code=None, source_count=0, diagnostics=[],
                        next_retry_at=None, lease_until=now + timedelta(seconds=LEASE_SECONDS) if preview else None,
                        lease_token=None, updated_at=now))
                    queued = result.rowcount == 1
            self.db.commit()
            self.db.expire_all()
            return queued
        except IntegrityError:
            self.db.rollback()
            return False
        except OperationalError as exc:
            self.db.rollback()
            if self.db.bind.dialect.name == "sqlite" and any(word in str(exc.orig).lower() for word in ("locked", "busy")):
                return False
            raise

    def enqueue_selectors(self, selectors):
        from app.services.bibliography_controls import global_state
        global_state(self.db)
        count = 0
        for item in selectors:
            selected = selector_of(item).canonical()
            if selected['disease_group_id'] not in self.topics.catalog:
                continue
            try:
                with self.db.begin_nested():
                    topic = self.repository.get_topic_by_selector(**selected)
                    if topic is None:
                        topic = self.repository.create_topic(MedicalTopicCreate(**selected))
                self.db.commit()
            except IntegrityError:
                self.db.rollback()
                topic = self.repository.get_topic_by_selector(**selected)
            if topic:
                count += self.enqueue(topic.id)
        return count

    def claim(self, only_topic=None):
        from app.services.bibliography_controls import global_state
        global_state(self.db)
        now = self.clock()
        self.db.execute(update(Job).where(Job.status == "RUNNING", Job.lease_until <= now,
            Job.attempt_count >= AUTO_MEDICAL_KNOWLEDGE_MAX_RETRIES).values(status="FAILED",
            error_code="RETRY_BUDGET_EXHAUSTED", next_retry_at=now + COOLDOWN, lease_token=None, lease_until=None))
        self.db.commit()
        # CAS claim + lease fences stale/crashed workers; no global startup reset.
        eligible = or_(Job.status == "PENDING",
            and_(Job.status == "FAILED", Job.next_retry_at <= now, Job.attempt_count < AUTO_MEDICAL_KNOWLEDGE_MAX_RETRIES),
            and_(Job.status == "RUNNING", Job.lease_until <= now, Job.attempt_count < AUTO_MEDICAL_KNOWLEDGE_MAX_RETRIES))
        # Preview is owned by the requesting Admin until its lease expires.
        # Crashed preview requests are recoverable without adding memberships.
        scope = Job.topic_id == only_topic if only_topic is not None else or_(Job.workflow != 'MANUAL_PREVIEW', Job.lease_until <= now)
        ids = self.db.scalars(select(Job.topic_id).outerjoin(Metadata, Metadata.topic_id == Job.topic_id)
            .where(eligible, scope, or_(Metadata.topic_id.is_(None), Metadata.archived.is_(False))).order_by(Job.updated_at, Job.topic_id).limit(10)).all()
        for topic_id in ids:
            token = str(uuid4())
            result = self.db.execute(update(Job).where(Job.topic_id == topic_id, eligible).values(
                status="RUNNING", attempt_count=Job.attempt_count + 1, lease_token=token,
                lease_until=now + timedelta(seconds=LEASE_SECONDS), last_run_at=now, updated_at=now))
            self.db.commit()
            if result.rowcount == 1:
                self.db.expire_all()
                return topic_id, token
        return None

    def _lease(self, topic_id, token):
        active = self.db.execute(update(Metadata).where(Metadata.topic_id == topic_id,
            Metadata.archived.is_(False)).values(version=Metadata.version)).rowcount == 1
        if not active:
            return False
        # Acquire the job row write lock until the persistence transaction commits.
        result = self.db.execute(update(Job).where(Job.topic_id == topic_id, Job.status == "RUNNING",
            Job.lease_token == token, Job.lease_until > self.clock()).values(updated_at=self.clock()))
        metadata = self.db.get(Metadata, topic_id)
        return result.rowcount == 1 and not (metadata and metadata.archived)

    def _store(self, topic, record, *, attach=True):
        from app.services.reference_document_service import ReferenceDocumentService
        return ReferenceDocumentService(self.db, self.topics).store_candidate(topic, record, attach=attach)

    def manual_search(self, topic_id, provider_ids, keyword=''):
        if not self.enqueue(topic_id, provider_ids=provider_ids, keyword=keyword, manual=True, preview=True):
            job = self.db.get(Job, topic_id)
            code = 'ACTIVE_JOB' if job and job.status in {'PENDING', 'RUNNING'} else 'TOPIC_ARCHIVED' if self.topics.view(self.topics.get(topic_id))['archived'] else 'COOLDOWN'
            raise ReferenceSchedulingError(code, 'Topic đang được tìm tài liệu.' if code == 'ACTIVE_JOB' else 'Hiện chưa thể bắt đầu tìm tài liệu cho topic này.')
        claim = self.claim(only_topic=topic_id)
        if not claim:
            raise ReferenceSchedulingError('ACTIVE_JOB', 'Topic đang được tìm tài liệu.')
        _, token = claim
        return self._run_claim(topic_id, token, preview=True)

    def process_once(self):
        claim = self.claim()
        if not claim:
            return False
        topic_id, token = claim
        self._run_claim(topic_id, token)
        return True

    def _run_claim(self, topic_id, token, preview=False):
        job = self.db.get(Job, topic_id)
        topic_row = self.topics.get(topic_id)
        topic = SimpleNamespace(**{key: getattr(topic_row, key) for key in ("id", "disease_group_id", "factor_type", "factor_key", "factor_value")})
        workflow, selected_providers, keyword = job.workflow, list(job.provider_ids), job.keyword
        from app.services.reference_document_search_service import ReferenceDocumentSearchService
        search = ReferenceDocumentSearchService(self.db, self.topics, registry_factory=self.registry_factory)
        try:
            is_preview = workflow == 'MANUAL_PREVIEW'
            candidates, diagnostics = search.search(topic, selected_providers, keyword, 'REVIEWED' if is_preview else workflow)
            if not self._lease(topic_id, token):
                self.db.rollback()
                if preview:
                    raise ReferenceTopicConflict("Topic đã thay đổi trong khi tìm tài liệu.")
                return True
            stored = []
            for record in candidates:
                with self.db.begin_nested():
                    result = self._store(topic, record, attach=not is_preview)
                    if result and not result["deleted"]:
                        stored.append(result)
            now = self.clock()
            failed = not stored and (not diagnostics or any(d['code'] != "SEARCH_COMPLETE" for d in diagnostics))
            status = "FAILED" if failed else "SUCCEEDED" if stored else "NO_RESULT"
            attempts = self.db.get(Job, topic_id).attempt_count
            wait = timedelta(seconds=AUTO_MEDICAL_KNOWLEDGE_RETRY_DELAY_SECONDS * 2 ** min(attempts - 1, 5)) if failed and attempts < AUTO_MEDICAL_KNOWLEDGE_MAX_RETRIES else COOLDOWN
            self.db.execute(update(Job).where(Job.topic_id == topic_id, Job.lease_token == token).values(
                status=status, source_count=len(stored), diagnostics=diagnostics,
                error_code=(diagnostics[0]['code'] if failed and diagnostics else 'NO_ENABLED_PROVIDERS' if failed else None),
                next_retry_at=None if is_preview and status == 'SUCCEEDED' else now + wait, updated_at=now,
                lease_token=None, lease_until=None))
            self.db.commit()
            return {"documents": stored, "diagnostics": diagnostics} if preview else True
        except Exception:
            self.db.rollback()
            now = self.clock()
            self.db.execute(update(Job).where(Job.topic_id == topic_id, Job.lease_token == token).values(
                status="FAILED", error_code="DISCOVERY_FAILED", next_retry_at=now + COOLDOWN, updated_at=now))
            self.db.commit()
            if preview:
                raise ReferenceSchedulingError('PROVIDER_UNAVAILABLE', 'Không thể tìm tài liệu lúc này. Vui lòng thử lại.')
            return True


def schedule_reference_discovery(bind, selectors):
    """After-response, short durable enqueue only. Worker owns all external calls."""
    try:
        with Session(bind=bind) as db:
            ReferenceDiscoveryService(db).enqueue_selectors(selectors)
    except Exception:
        logger.warning("Reference discovery enqueue unavailable; Parent response preserved")
