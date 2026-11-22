"""One deterministic search/acceptance engine shared by Admin and the worker.

Uses deployed aliases, factor vocabulary and provider adapters with a dedicated
reference-only relevance gate. No generator, approval or publication dependency.
"""
import re
import time
from collections import Counter
from sqlalchemy import select
from app.models import DiseaseCode
from app.services.auto_evidence_relevance import build_disease_aliases, factor_vocabulary
from app.services.reference_relevance import ReferenceRelevance, assess_reference_relevance
from app.services.auto_evidence_discovery import build_who_topic_query
from app.services.pubmed_query_builder import build_auto_pubmed_query
from app.services.medical_evidence_provider import MedicalEvidenceProviderConfigurationError
from app.services.medical_evidence_provider_factory import create_medical_evidence_provider_registry
from app.services.reference_document_identity import document_url

MAX_RESULTS_PER_PROVIDER = 5
MAX_SEARCH_SECONDS = 300
KINDS = {'RESEARCH_ARTICLE', 'SYSTEMATIC_REVIEW', 'GUIDELINE', 'TECHNICAL_REPORT', 'HEALTH_GUIDANCE'}




class ReferenceDocumentSearchService:
    def __init__(self, db, topics, *, registry_factory=create_medical_evidence_provider_registry):
        self.db, self.topics, self.registry_factory = db, topics, registry_factory

    def aliases(self, topic):
        children = self.db.scalars(select(DiseaseCode.english_name).where(DiseaseCode.group_id == topic.disease_group_id,
            DiseaseCode.english_name.is_not(None)).order_by(DiseaseCode.icd_code)).all()
        return build_disease_aliases(self.topics.catalog[topic.disease_group_id], tuple(children))

    def relevant(self, record, provider_id, topic, aliases):
        if record.provider_id != provider_id or not record.title.strip():
            return False
        if not document_url(record.provider_id, record.external_id, record.provider_id, record.source_kind.value, record.canonical_url):
            return False
        return assess_reference_relevance(record, topic, aliases).accepted

    def can_enrich(self, record, provider_id, topic, aliases):
        if record.provider_id != provider_id or not document_url(record.provider_id, record.external_id,
                record.provider_id, record.source_kind.value, record.canonical_url):
            return False
        # Missing/partial abstracts may be resolved by the provider's actual
        # excerpt. Enrichment is bounded; only the final strict gate can accept.
        return assess_reference_relevance(record, topic, aliases).classification != ReferenceRelevance.UNRELATED

    def accepted(self, record, provider_id, topic, aliases):
        from app.services.bibliography_policy import evaluate_record
        return evaluate_record(record, provider_id, topic, aliases).allowed

    def search(self, topic, provider_ids, keyword='', workflow='AUTO'):
        aliases = self.aliases(topic)
        settings = {p['provider_id']: p for p in self.topics.providers(workflow)}
        self.db.commit()  # No transaction/lock held across external calls.
        registry = None
        records, diagnostics, identities = [], [], set()
        deadline = time.monotonic() + MAX_SEARCH_SECONDS
        try:
            registry = self.registry_factory()
            for provider_id in provider_ids[:2]:
                setting = settings.get(provider_id)
                if not setting or not setting['enabled'] or not setting['configured']:
                    diagnostics.append(dict(provider_id=provider_id, code=setting['reason_code'] if setting and not setting['configured'] else 'PROVIDER_DISABLED', accepted=0))
                    continue
                terms = factor_vocabulary(topic, expanded=False)
                if not (aliases.strict or aliases.broad) or not terms:
                    diagnostics.append(dict(provider_id=provider_id, code='NO_SAFE_QUERY_CONTEXT', accepted=0))
                    continue
                if time.monotonic() >= deadline:
                    diagnostics.append(dict(provider_id=provider_id, code='SEARCH_BUDGET_EXHAUSTED', accepted=0))
                    break
                query = build_auto_pubmed_query(aliases.strict or aliases.broad, terms) if provider_id == 'PUBMED' else build_who_topic_query(topic, aliases)
                safe_keyword = re.sub(r'[^\w\s-]', ' ', keyword).strip()
                if safe_keyword:
                    query += f' AND ("{safe_keyword}"[Title/Abstract])' if provider_id == 'PUBMED' else ' ' + safe_keyword
                accepted = 0
                reasons = Counter()
                try:
                    provider = registry.get(provider_id)
                    for record in provider.search(query, MAX_RESULTS_PER_PROVIDER).sources[:MAX_RESULTS_PER_PROVIDER]:
                        if time.monotonic() >= deadline:
                            break
                        if not self.can_enrich(record, provider_id, topic, aliases):
                            reason = assess_reference_relevance(record,topic,aliases).reason_code if (
                                record.provider_id==provider_id and document_url(record.provider_id,record.external_id,record.provider_id,record.source_kind.value,record.canonical_url)
                            ) else 'INVALID_SOURCE_IDENTITY'
                            reasons[reason] += 1
                            continue
                        enriched = provider.enrich(record)
                        from app.services.bibliography_policy import evaluate_record
                        policy=evaluate_record(enriched,provider_id,topic,aliases)
                        reasons[policy.reason_code] += 1
                        if not policy.allowed:
                            continue
                        identity = (enriched.provider_id, enriched.external_id)
                        if identity in identities:
                            continue
                        identities.add(identity); records.append(enriched); accepted += 1
                    diagnostics.append(dict(provider_id=provider_id, code='SEARCH_COMPLETE', accepted=accepted,reason_counts=dict(reasons)))
                except MedicalEvidenceProviderConfigurationError:
                    diagnostics.append(dict(provider_id=provider_id, code='PROVIDER_CONFIGURATION_REQUIRED', accepted=accepted,reason_counts=dict(reasons)))
                except Exception:
                    diagnostics.append(dict(provider_id=provider_id, code='PROVIDER_UNAVAILABLE', accepted=accepted,reason_counts=dict(reasons)))
        finally:
            if registry:
                registry.close()
        return records, diagnostics
