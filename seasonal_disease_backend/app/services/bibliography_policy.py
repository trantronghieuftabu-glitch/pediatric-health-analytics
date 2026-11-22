"""Reference-only policy; independent of legacy prose/curation policies."""
from dataclasses import dataclass
from enum import Enum
import hashlib
import json
import re
from collections.abc import Mapping
from sqlalchemy import select
from app.medical_knowledge_models import MedicalEvidenceContent as Content
from app.bibliography_models import BibliographyManualLink
from app.services.reference_document_identity import document_url, manual_url, manual_external_id
from app.services.reference_relevance import assess_reference_relevance, ReferenceRelevance
from app.services.medical_evidence_provider import NormalizedMedicalEvidence, MedicalEvidenceSourceKind

POLICY_VERSION = "bibliography-v1"


class BibliographyDecision(str, Enum):
    ALLOW_REFERENCE = "ALLOW_REFERENCE"
    NEEDS_REVIEW = "NEEDS_REVIEW"
    REJECT_REFERENCE = "REJECT_REFERENCE"


@dataclass(frozen=True)
class BibliographyResult:
    decision: BibliographyDecision
    reason_code: str
    relevance: str | None = None

    @property
    def allowed(self):
        return self.decision == BibliographyDecision.ALLOW_REFERENCE


def known_concern(metadata, title):
    metadata=metadata if isinstance(metadata,Mapping) else {}
    types=metadata.get('publication_types',[])
    return bool(metadata.get('retracted') is True or metadata.get('withdrawn') is True or
        re.match(r'^\s*(?:retracted\s*:|retraction\s*:|\[retracted\])',title,re.I) or
        isinstance(types,(list,tuple)) and any(str(kind).casefold() in {'retracted publication','retraction of publication','expression of concern'} for kind in types))


def evaluate_record(record, provider_id, topic, aliases):
    reject, review, allow = BibliographyDecision.REJECT_REFERENCE, BibliographyDecision.NEEDS_REVIEW, BibliographyDecision.ALLOW_REFERENCE
    if record.provider_id != provider_id or not document_url(provider_id, record.external_id, provider_id, record.source_kind.value, record.canonical_url):
        return BibliographyResult(reject, "INVALID_SOURCE_IDENTITY")
    if not record.title.strip() or not record.retrieved_at:
        return BibliographyResult(review, "MISSING_SOURCE_METADATA")
    metadata = record.provider_metadata if isinstance(record.provider_metadata, Mapping) else {}
    if known_concern(metadata,record.title):
        return BibliographyResult(reject, "KNOWN_WITHDRAWAL_OR_CONCERN")
    provenance = record.provenance
    if not isinstance(provenance, Mapping):
        return BibliographyResult(reject, "INVALID_PROVENANCE")
    if provider_id == "PUBMED":
        valid = record.pmid == record.external_id and provenance.get("pmid") == record.pmid and (
            provenance.get("provider") == ("NCBI PMC" if record.content_origin == "NCBI_PMC" else "NCBI PubMed")
        ) and (not record.evidence_text or record.content_origin in {"NCBI_PUBMED", "NCBI_PMC"}) and (
            record.content_origin != "NCBI_PMC" or record.pmcid and provenance.get("pmcid") == record.pmcid)
    else:
        valid = provenance.get("provider_id") == "WHO" and provenance.get("external_id") == record.external_id and (
            document_url("WHO",record.external_id,"WHO",record.source_kind.value,provenance.get("canonical_url"))
            == document_url("WHO",record.external_id,"WHO",record.source_kind.value,record.canonical_url)
        ) and provenance.get("retrieval_surface") in {"WHO_BIBLIO_SEARCH","WHO_PUBLICATIONS_REST_API","WHO_PUBLICATIONS_REST_EXACT"} and (
            provenance.get("metadata_storage_allowed") is True and provenance.get("full_text_stored") is False
        ) and (not record.evidence_text or record.content_origin == "WHO_PUBLICATIONS_API")
    if not valid:
        return BibliographyResult(reject, "INVALID_PROVENANCE")
    relevance = assess_reference_relevance(record, topic, aliases)
    decision = allow if relevance.accepted else reject if relevance.classification == ReferenceRelevance.UNRELATED else review
    return BibliographyResult(decision, relevance.reason_code, relevance.classification.value)


def stored_record(db, source):
    content = db.scalar(select(Content).where(Content.source_id == source.id).order_by(Content.id.desc()).limit(1).execution_options(populate_existing=True))
    raw = source.raw_metadata_json if isinstance(source.raw_metadata_json, dict) else {}
    return NormalizedMedicalEvidence(provider_id=source.provider_id or "", external_id=source.external_id or "",
        source_kind=MedicalEvidenceSourceKind(source.source_kind), title=source.title, canonical_url=source.url,
        abstract_text=source.abstract_text, pmid=source.pmid, doi=source.doi, pmcid=raw.get("pmcid"),
        content_kind=content.content_kind if content else None, content_origin=content.content_origin if content else None,
        evidence_text=content.evidence_text if content else None, retrieved_at=content.retrieved_at if content else source.retrieved_at,
        provenance=(content.provenance_json if content else raw.get("document_provenance", {})) or {},
        provider_metadata=raw.get("bibliography_metadata", {}), article_mesh_terms=tuple(raw.get("article_mesh_terms", ())))


def manual_identity(topic, source, organization, actor_id):
    snapshot = {"policy":POLICY_VERSION,"topic_id":topic.id,"source_id":source.id,"selector":[topic.disease_group_id,topic.factor_type,topic.factor_key,topic.factor_value],
        "title":source.title,"url":manual_url(source.url),"kind":source.source_kind,"organization":organization,"actor":actor_id}
    return hashlib.sha256(json.dumps(snapshot,sort_keys=True,ensure_ascii=False,separators=(",",":")).encode()).hexdigest()


def evaluate_stored(db, topic, source, aliases):
    try:
        raw=source.raw_metadata_json if isinstance(source.raw_metadata_json,dict) else {}
        if known_concern(raw.get('bibliography_metadata',{}),source.title):
            return BibliographyResult(BibliographyDecision.REJECT_REFERENCE,'KNOWN_WITHDRAWAL_OR_CONCERN')
        if source.provider_id == "MANUAL":
            manual = db.scalar(select(BibliographyManualLink).where(BibliographyManualLink.topic_id == topic.id, BibliographyManualLink.source_id == source.id).execution_options(populate_existing=True))
            valid = manual and source.source_type == "OTHER" and source.external_id == manual_external_id(source.url) and source.title.strip() and manual.organization.strip() and (
                manual.identity_sha256 == manual_identity(topic,source,manual.organization,manual.confirmed_by))
            return BibliographyResult(BibliographyDecision.ALLOW_REFERENCE if valid else BibliographyDecision.REJECT_REFERENCE,
                "MANUAL_TOPIC_ATTESTED" if valid else "MANUAL_ATTESTATION_INVALID", "MANUAL_ATTESTED" if valid else None)
        if source.source_type != source.provider_id:
            return BibliographyResult(BibliographyDecision.REJECT_REFERENCE,"PROVIDER_IDENTITY_MISMATCH")
        return evaluate_record(stored_record(db,source),source.provider_id,topic,aliases)
    except (ValueError,TypeError,AttributeError):
        return BibliographyResult(BibliographyDecision.REJECT_REFERENCE,"MALFORMED_STORED_METADATA")
