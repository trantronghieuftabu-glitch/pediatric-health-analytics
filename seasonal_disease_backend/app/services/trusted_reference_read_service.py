"""Production bibliography: exact membership, current policy and live controls."""
from pydantic import ValidationError
from sqlalchemy import select, or_, and_
from sqlalchemy.exc import SQLAlchemyError
from app.medical_knowledge_models import MedicalKnowledgeTopic as Topic, MedicalKnowledgeTopicSource as Membership, MedicalEvidenceSource as Source
from app.reference_discovery_models import ReferenceTopicMetadata as Metadata
from app.reference_document_models import ReferenceDocumentState as State
from app.bibliography_models import BibliographyTopicVisibility as Visibility, BibliographyManualLink
from app.services.bibliography_controls import global_state, BibliographySchemaRequired
from app.services.bibliography_policy import evaluate_stored
from app.services.reference_document_search_service import ReferenceDocumentSearchService
from app.services.reference_document_identity import document_url, manual_url
from app.trusted_reference_schemas import TrustedReference, TrustedReferenceBatchResponse, TrustedReferenceItem


class TrustedReferenceReadService:
    def __init__(self, db):
        self.db = db

    def read_batch(self, request):
        selectors = {(item.disease_group_id,*item.factor_identity):item for item in request.items}
        references = {key:{} for key in selectors}
        with self.db.no_autoflush:
            try:
                if global_state(self.db)["paused"]:
                    return self._response(selectors,references)
                filters=[and_(Topic.disease_group_id==key[0],Topic.factor_type==key[1],Topic.factor_key==key[2],
                    Topic.factor_value.is_(None) if key[3] is None else Topic.factor_value==key[3]) for key in selectors]
                rows=self.db.execute(select(Topic,Source).join(Membership,Membership.topic_id==Topic.id)
                    .join(Source,Source.id==Membership.source_id)
                    .join(State,(State.topic_id==Topic.id)&(State.source_id==Source.id))
                    .outerjoin(Metadata,Metadata.topic_id==Topic.id).outerjoin(Visibility,Visibility.topic_id==Topic.id)
                    .where(or_(*filters),State.visible.is_(True),State.deleted.is_(False),
                        or_(Metadata.topic_id.is_(None),Metadata.archived.is_(False)),
                        or_(Visibility.topic_id.is_(None),Visibility.enabled.is_(True)))
                    .order_by(Membership.added_at,Source.id).execution_options(populate_existing=True)).all()
                from app.services.reference_topic_service import ReferenceTopicService
                search=ReferenceDocumentSearchService(self.db,ReferenceTopicService(self.db))
                aliases={}
                for topic,source in rows:
                    if topic.disease_group_id not in search.topics.catalog:continue
                    if topic.id not in aliases:aliases[topic.id]=search.aliases(topic)
                    if not evaluate_stored(self.db,topic,source,aliases[topic.id]).allowed:continue
                    metadata={name:getattr(source,name) for name in ('provider_id','external_id','source_type','source_kind','title','journal','publication_year')}
                    if source.provider_id == "MANUAL":
                        manual=self.db.get(BibliographyManualLink,(topic.id,source.id))
                        metadata.update(provider_id=None,source_type=manual.organization,journal=None)
                        url=manual_url(source.url)
                    else:
                        url=document_url(source.provider_id,source.external_id,source.source_type,source.source_kind,source.url)
                    metadata['title']=metadata['title'].strip()
                    try:reference=TrustedReference(source_id=source.id,original_url=url,**metadata)
                    except (ValidationError,ValueError,TypeError):continue
                    key=(topic.disease_group_id,topic.factor_type,topic.factor_key,topic.factor_value)
                    references[key].setdefault(source.id,reference)
            except (BibliographySchemaRequired,SQLAlchemyError):
                # Pending/unavailable schema never falls back to the old reader.
                references={key:{} for key in selectors}
        return self._response(selectors,references)

    @staticmethod
    def _response(selectors,references):
        return TrustedReferenceBatchResponse(items=[TrustedReferenceItem(selector=item,references=list(references[key].values())) for key,item in selectors.items()])

    def discovery_candidates(self, selectors):
        with self.db.no_autoflush:
            try:
                if global_state(self.db)["paused"]:return []
                eligible=[]
                for item in selectors:
                    topic=self.db.scalar(select(Topic).where(Topic.disease_group_id==item.disease_group_id,
                        Topic.factor_type==item.factor_type,Topic.factor_key==item.factor_key,
                        Topic.factor_value.is_(None) if item.factor_value is None else Topic.factor_value==item.factor_value))
                    if topic:
                        metadata=self.db.get(Metadata,topic.id);visibility=self.db.get(Visibility,topic.id)
                        if (metadata and metadata.archived) or (visibility and not visibility.enabled):continue
                    eligible.append(item)
                return eligible
            except (BibliographySchemaRequired,SQLAlchemyError):return []
