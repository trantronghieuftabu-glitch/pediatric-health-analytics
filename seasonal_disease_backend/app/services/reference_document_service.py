"""Document storage/membership and explicit Admin visibility operations."""
from datetime import datetime
from sqlalchemy import select, update
from app.medical_knowledge_models import MedicalEvidenceSource as Source, MedicalEvidenceContent as Content, MedicalKnowledgeTopicSource as Membership
from app.reference_document_models import ReferenceDocumentState as State
from app.reference_discovery_models import ReferenceTopicMetadata as Metadata
from app.medical_knowledge_schemas import MedicalEvidenceSourceCreate, MedicalEvidenceContentCreate
from app.repositories.medical_knowledge_repository import MedicalKnowledgeRepository
from app.services.reference_document_search_service import ReferenceDocumentSearchService, document_url
from app.services.reference_topic_service import ReferenceTopicError, ReferenceTopicConflict
from app.services.bibliography_policy import evaluate_stored, manual_identity, POLICY_VERSION
from app.services.bibliography_controls import audit_event, global_state
from app.bibliography_models import BibliographyManualLink
from app.services.reference_document_identity import manual_url, manual_external_id


def document_metadata(source, state=None, *, added=False):
    try:url = manual_url(source.url) if source.provider_id == 'MANUAL' else document_url(source.provider_id, source.external_id, source.source_type, source.source_kind, source.url)
    except ValueError:url=None
    return dict(source_id=source.id, provider_id=source.provider_id, external_id=source.external_id,
        source_type=source.source_type, source_kind=source.source_kind, title=source.title,
        journal=source.journal, publication_year=source.publication_year,
        original_url=url,
        visible=bool(state and state.visible and not state.deleted), deleted=bool(state and state.deleted),
        version=state.version if state else None, added=added)


class ReferenceDocumentService:
    def __init__(self, db, topics):
        self.db, self.topics = db, topics
        self.repository = MedicalKnowledgeRepository(db)

    def lock_topic(self, topic_id):
        self.topics.get(topic_id)
        if self.db.get(Metadata, topic_id) is None:
            self.db.add(Metadata(topic_id=topic_id)); self.db.flush()
        if self.db.execute(update(Metadata).where(Metadata.topic_id == topic_id, Metadata.archived.is_(False))
            .values(version=Metadata.version)).rowcount != 1:
            raise ReferenceTopicError('Topic đã bị xóa.')

    def list(self, topic_id):
        with self.db.no_autoflush:
            topic = self.topics.get(topic_id)
            aliases = ReferenceDocumentSearchService(self.db,self.topics).aliases(topic)
            rows = self.db.execute(select(Source, State).join(Membership, Membership.source_id == Source.id)
                .join(State, (State.topic_id == Membership.topic_id) & (State.source_id == Membership.source_id))
                .where(Membership.topic_id == topic_id, State.deleted.is_(False)).order_by(Membership.added_at, Source.id)).all()
            documents=[]
            for source,state in rows:
                document=document_metadata(source,state,added=True)
                policy=evaluate_stored(self.db,topic,source,aliases)
                document.update(policy_decision=policy.decision.value,policy_reason_code=policy.reason_code)
                if source.provider_id=='MANUAL':
                    manual=self.db.get(BibliographyManualLink,(topic_id,source.id))
                    document.update(organization=manual.organization if manual else '',description=manual.description if manual else '')
                documents.append(document)
            return documents

    def _attach(self, topic_id, source_id, actor_id=None, *, explicit=False, expected_version=None):
        state = self.db.get(State, (topic_id, source_id))
        if state is not None:
            if not explicit or not state.deleted:
                return state  # Rediscovery never turns hidden/deleted documents back on.
            if expected_version != state.version:
                raise ReferenceTopicConflict('Tài liệu đã thay đổi. Hãy tìm lại trước khi thêm.')
            result = self.db.execute(update(State).where(State.topic_id == topic_id, State.source_id == source_id,
                State.version == expected_version).values(deleted=False, visible=True, version=State.version + 1,
                    updated_at=datetime.utcnow(), updated_by=actor_id))
            if result.rowcount != 1:
                raise ReferenceTopicConflict('Tài liệu đã thay đổi. Hãy tìm lại trước khi thêm.')
            self.db.expire(state)
            return state
        if self.repository.get_topic_source(topic_id, source_id) is None:
            self.repository.create_topic_source(topic_id=topic_id, source_id=source_id, added_by=actor_id)
        state = State(topic_id=topic_id, source_id=source_id, visible=True, deleted=False, updated_by=actor_id)
        self.db.add(state); self.db.flush()
        return state

    def store_candidate(self, topic, record, *, attach=False):
        # Shared strict validation is repeated at the persistence boundary.
        search = ReferenceDocumentSearchService(self.db, self.topics)
        if not search.accepted(record, record.provider_id, topic, search.aliases(topic)):
            return None
        global_state(self.db)  # Fail explicitly before persisting on pre-v023 DBs.
        self.lock_topic(topic.id)
        if self.db.bind.dialect.name == 'mssql':
            self.db.execute(select(Source.id).with_hint(Source, 'WITH (TABLOCKX, HOLDLOCK)', dialect_name='mssql').limit(1)).first()
        source = self.repository.get_source_by_provider_external_id(record.provider_id, record.external_id)
        if source is None and record.pmid:
            source = self.db.scalar(select(Source).where(Source.pmid==record.pmid))
        if source is None and record.doi:
            source = self.repository.get_source_by_doi(record.doi)
        if source is None:
            source = self.repository.get_source_by_canonical_url(record.canonical_url)
        if source is not None and (source.provider_id != record.provider_id or source.external_id != record.external_id
            or source.url != record.canonical_url or source.title != record.title or source.source_kind != record.source_kind.value):
            return None  # No identity overwrite or cross-provider identity merge.
        if source is None:
            source = self.repository.create_source(MedicalEvidenceSourceCreate(source_type=record.provider_id,
                provider_id=record.provider_id, external_id=record.external_id, source_kind=record.source_kind.value,
                pmid=record.pmid, doi=record.doi, title=record.title, authors=record.authors, journal=record.journal,
                publication_year=record.publication_year, abstract_text=record.abstract_text, url=record.canonical_url,
                retrieved_at=record.retrieved_at, raw_metadata_json={'document_provenance': dict(record.provenance),
                    'article_mesh_terms': list(record.article_mesh_terms), 'pmcid': record.pmcid,
                    'bibliography_metadata': {key:record.provider_metadata[key] for key in ('publication_types','retracted','withdrawn') if key in record.provider_metadata}}))
        if record.content_sha256 and self.repository.get_evidence_content_by_hash(source.id, record.content_sha256) is None:
            self.repository.create_evidence_content(MedicalEvidenceContentCreate(source_id=source.id,
                content_kind=record.content_kind, content_origin=record.content_origin,
                external_identifier=record.pmcid or record.external_id, evidence_text=record.evidence_text,
                retrieved_at=record.retrieved_at, is_truncated=record.is_truncated,
                license_name=record.license_name, license_url=record.license_url,
                provenance_json=dict(record.provenance), content_sha256=record.content_sha256))
        stored_policy=evaluate_stored(self.db,topic,source,search.aliases(topic))
        if not stored_policy.allowed:
            audit_event(self.db,'POLICY_REJECT',topic_id=topic.id,source_id=source.id,
                after={'policy':POLICY_VERSION,'decision':stored_policy.decision.value,'reason':stored_policy.reason_code})
            return None
        previous=self.db.get(State,(topic.id,source.id))
        state = self._attach(topic.id, source.id) if attach else previous
        if attach and previous is None:
            from app.services.bibliography_policy import evaluate_record
            policy=evaluate_record(record,record.provider_id,topic,search.aliases(topic))
            audit_event(self.db,'AUTO_ATTACH',topic_id=topic.id,source_id=source.id,
                after={'policy':POLICY_VERSION,'decision':policy.decision.value,'reason':policy.reason_code})
        document=document_metadata(source, state, added=bool(state and not state.deleted))
        from app.services.bibliography_policy import evaluate_record
        policy=evaluate_record(record,record.provider_id,topic,search.aliases(topic))
        document.update(policy_decision=policy.decision.value,policy_reason_code=policy.reason_code)
        return document

    def add(self, topic_id, source_id, actor_id, expected_version=None):
        global_state(self.db)
        topic = self.topics.get(topic_id)
        source = self.db.get(Source, source_id)
        if source is None:
            raise ReferenceTopicError('Tài liệu không tồn tại.')
        policy=evaluate_stored(self.db,topic,source,ReferenceDocumentSearchService(self.db,self.topics).aliases(topic))
        if not policy.allowed:
            raise ReferenceTopicError('Tài liệu không đáp ứng yêu cầu của topic hiện tại.')
        self.lock_topic(topic_id)
        state = self._attach(topic_id, source_id, actor_id, explicit=True, expected_version=expected_version)
        audit_event(self.db,'ADD_DOCUMENT',topic_id=topic_id,source_id=source_id,actor_id=actor_id,
            after={'version':state.version,'policy':POLICY_VERSION,'decision':policy.decision.value,'reason':policy.reason_code})
        self.db.commit(); self.db.expire_all()
        return document_metadata(source, state, added=not state.deleted)

    def change(self, topic_id, source_id, actor_id, expected_version, *, visible=None, delete=False):
        self.lock_topic(topic_id)
        global_state(self.db)
        previous=self.db.get(State,(topic_id,source_id))
        before={'visible':previous.visible,'deleted':previous.deleted,'version':previous.version} if previous else None
        if visible is True:
            topic=self.topics.get(topic_id);source=self.db.get(Source,source_id)
            if source is None or not evaluate_stored(self.db,topic,source,ReferenceDocumentSearchService(self.db,self.topics).aliases(topic)).allowed:
                raise ReferenceTopicError('Tài liệu chưa đủ điều kiện hiển thị cho phụ huynh.')
        values = dict(version=State.version + 1, updated_by=actor_id, updated_at=datetime.utcnow())
        values.update(deleted=True, visible=False) if delete else values.update(visible=visible)
        result = self.db.execute(update(State).where(State.topic_id == topic_id, State.source_id == source_id,
            State.version == expected_version, State.deleted.is_(False)).values(**values))
        if result.rowcount != 1:
            raise ReferenceTopicConflict('Tài liệu đã thay đổi. Hãy làm mới dữ liệu.')
        audit_event(self.db,'REMOVE_DOCUMENT' if delete else 'DOCUMENT_VISIBILITY',topic_id=topic_id,source_id=source_id,actor_id=actor_id,
            before=before,after={'deleted':delete,'visible':False if delete else visible,'version':expected_version+1})
        self.db.commit(); self.db.expire_all()
        return document_metadata(self.db.get(Source, source_id), self.db.get(State, (topic_id, source_id)), added=not delete)

    def add_url(self, topic_id, request, actor_id):
        global_state(self.db)
        if not request.confirms_topic_relevance:
            raise ReferenceTopicError('Cần xác nhận tài liệu phù hợp với topic đã chọn.')
        self.lock_topic(topic_id)
        topic=self.topics.get(topic_id)
        if self.db.bind.dialect.name=='mssql':
            self.db.execute(select(Source.id).with_hint(Source,'WITH (TABLOCKX, HOLDLOCK)',dialect_name='mssql').limit(1)).first()
        from urllib.parse import urlsplit, unquote
        import re
        parts=urlsplit(request.url)
        inferred_pmid=parts.path.strip('/') if parts.hostname=='pubmed.ncbi.nlm.nih.gov' else None
        inferred_doi=unquote(parts.path.strip('/')).casefold() if parts.hostname in {'doi.org','dx.doi.org'} else None
        if inferred_pmid and (not inferred_pmid.isdigit() or request.pmid and request.pmid!=inferred_pmid):
            raise ReferenceTopicError('PMID không khớp URL.')
        if inferred_doi and request.doi and request.doi!=inferred_doi:
            raise ReferenceTopicError('DOI không khớp URL.')
        if inferred_doi and not re.fullmatch(r'10\.\d{4,9}/\S+',inferred_doi):
            raise ReferenceTopicError('DOI trong URL không hợp lệ.')
        pmid,doi=request.pmid or inferred_pmid,request.doi or inferred_doi
        source=self.repository.get_source_by_canonical_url(request.url)
        if source is None and pmid:source=self.db.scalar(select(Source).where(Source.pmid==pmid))
        if source is None and doi:source=self.repository.get_source_by_doi(doi)
        if source is not None and source.provider_id!='MANUAL':
            # Existing automatic identities keep the DIRECT/provenance gate;
            # a manual form cannot turn a rejected provider source into public.
            return self.add(topic_id,source.id,actor_id,request.expected_version)
        if source is None:
            source=Source(source_type='OTHER',provider_id='MANUAL',external_id=manual_external_id(request.url),
                source_kind=request.source_kind,title=request.title,url=request.url,doi=doi,pmid=pmid,retrieved_at=datetime.utcnow())
            self.db.add(source);self.db.flush()
        elif source.url!=request.url or source.title!=request.title or source.source_kind!=request.source_kind:
            raise ReferenceTopicConflict('URL/định danh đã tồn tại với metadata khác. Không ghi đè nguồn cũ.')
        manual=self.db.get(BibliographyManualLink,(topic_id,source.id))
        if manual is None:
            manual=BibliographyManualLink(topic_id=topic_id,source_id=source.id,organization=request.organization,
                description=request.description,confirmed_by=actor_id,identity_sha256=manual_identity(topic,source,request.organization,actor_id))
            self.db.add(manual);self.db.flush()
        elif manual.organization!=request.organization:
            raise ReferenceTopicConflict('Nguồn đã tồn tại cho topic này với thông tin tổ chức khác.')
        if not evaluate_stored(self.db,topic,source,ReferenceDocumentSearchService(self.db,self.topics).aliases(topic)).allowed:
            raise ReferenceTopicError('Tài liệu không đáp ứng điều kiện nguồn tham khảo.')
        state=self._attach(topic_id,source.id,actor_id,explicit=True,expected_version=request.expected_version)
        audit_event(self.db,'MANUAL_LINK',topic_id=topic_id,source_id=source.id,actor_id=actor_id,
            after={'policy':POLICY_VERSION,'reason':'MANUAL_TOPIC_ATTESTED','version':state.version,'url':request.url})
        self.db.commit();self.db.expire_all()
        return document_metadata(source,state,added=True)
