"""Synthetic metadata; offline DB only. No real provider or patient data."""
from dataclasses import replace
import json
from pathlib import Path
from types import SimpleNamespace

import pytest
from sqlalchemy import func, select

from app.medical_knowledge_models import MedicalKnowledgeTopicSource as Membership
from app.services.auto_evidence_relevance import build_disease_aliases
from app.services.reference_relevance import assess_reference_relevance
from app.services.reference_document_search_service import ReferenceDocumentSearchService
from app.services.reference_document_service import ReferenceDocumentService
from app.services.reference_topic_service import ReferenceTopicError
from test_reference_discovery import (
    db, configured, isolate_external_and_legacy_paths, setup, record, visible,
    Source, Content, State,
)

CASES = json.loads((Path(__file__).parent / "fixtures/reference_relevance_cases.json").read_text(encoding="utf8"))
TOPIC = SimpleNamespace(factor_type="WEATHER", factor_key="humidity", factor_value=None)
ALIASES = build_disease_aliases("Other intestinal infectious diseases")


def evidence(case):
    return replace(record("PUBMED", "123"), title=case["title"], abstract_text=case["abstract"],
                   evidence_text=case.get("excerpt"))


@pytest.mark.parametrize("case", CASES, ids=lambda case: case["id"])
def test_explainable_reference_classification(case):
    assessment = assess_reference_relevance(evidence(case), TOPIC, ALIASES)
    assert assessment.classification.value == case["classification"]
    assert assessment.reason_code == case["reason"]
    assert assessment.accepted == (case["classification"] == "DIRECT")


@pytest.mark.parametrize("name", ["Asthma", "Predominantly allergic asthma", "Nonallergic asthma", "Mixed asthma", "Asthma, unspecified"])
def test_generic_asthma_and_catalog_subtypes_are_accepted(name):
    aliases = build_disease_aliases("Hen - Asthma", (name,))
    item = replace(record(), title=f"{name} in children and weather",
        abstract_text=f"METHODS: We studied children. RESULTS: Relative humidity was associated with {name} in ambient weather.")
    assert assess_reference_relevance(item, TOPIC, aliases).accepted
    assert "Asthma" in aliases.strict


@pytest.mark.parametrize("name", ["", "---", "123", "disease", "infection", "Other arthropod", "NotARealCatalogDisease"])
def test_invalid_or_generic_single_word_names_are_not_invented_aliases(name):
    assert not build_disease_aliases(name).broad


@pytest.mark.parametrize("name", ["Pneumonia", "Influenza", "Leukaemia", "Cholera", "Epilepsy"])
def test_other_single_word_catalog_diseases_remain_exact(name):
    assert build_disease_aliases(name).strict == (name,)


@pytest.mark.parametrize("case", CASES, ids=lambda case: case["id"])
def test_manual_add_and_worker_use_the_same_acceptance_gate(db, case):
    item = evidence(case)
    service, topic_id, _ = setup(db, [item])
    assert service.enqueue(topic_id)
    assert service.process_once()
    expected = case["classification"] == "DIRECT"
    assert bool(visible(db)) == expected
    assert db.scalar(select(func.count()).select_from(Membership)) == int(expected)
    # Simulate an already stored/legacy candidate. Admin Add must re-evaluate,
    # not trust a previous preview or an existing provider identity as a permit.
    source = db.scalar(select(Source))
    if source is None:
        source = Source(source_type="PUBMED", provider_id="PUBMED", external_id="123", pmid="123",
            source_kind=item.source_kind.value, title=item.title, abstract_text=item.abstract_text,
            url=item.canonical_url, retrieved_at=item.retrieved_at,
            raw_metadata_json={"document_provenance":dict(item.provenance)})
        db.add(source); db.flush()
    if item.evidence_text and db.scalar(select(Content).where(Content.source_id == source.id)) is None:
        db.add(Content(source_id=source.id, content_kind=item.content_kind, content_origin=item.content_origin,
            evidence_text=item.evidence_text, retrieved_at=item.retrieved_at,
            provenance_json=dict(item.provenance), content_sha256=item.content_sha256, is_truncated=False))
    db.commit()
    documents = ReferenceDocumentService(db, service.topics)
    if expected:
        assert documents.add(topic_id, source.id, 9990)["visible"]
    else:
        with pytest.raises(ReferenceTopicError, match="không đáp ứng"):
            documents.add(topic_id, source.id, 9990)
        assert db.scalar(select(func.count()).select_from(State)) == 0


def test_title_and_mesh_cannot_override_missing_study_metadata(db):
    service, topic_id, _ = setup(db)
    item = replace(record(), abstract_text=None, evidence_text=None,
        article_mesh_terms=("Child", "Humidity", "Other intestinal infectious diseases"))
    search = ReferenceDocumentSearchService(db, service.topics)
    assert not search.accepted(item, "WHO", service.topics.get(topic_id), ALIASES)


def test_incomplete_abstract_can_be_resolved_by_an_actual_provider_excerpt():
    item = replace(record(), title="Other intestinal infectious diseases in children",
        abstract_text="BACKGROUND: Humidity and weather are associated with other intestinal infectious diseases in children. METHODS: Laboratory equipment was evaluated.",
        evidence_text="Relative humidity was associated with other intestinal infectious diseases in children in ambient weather.")
    assert assess_reference_relevance(item, TOPIC, ALIASES).accepted


def test_explicit_negative_scope_is_not_overridden_by_a_second_excerpt():
    item = replace(record(), title="Other intestinal infectious diseases in children",
        abstract_text="Other intestinal infectious diseases and relative humidity were not studied in this weather investigation of children.",
        evidence_text="Relative humidity was associated with other intestinal infectious diseases in children in ambient weather.")
    assert assess_reference_relevance(item, TOPIC, ALIASES).reason_code == "TOPIC_EXPLICITLY_NOT_STUDIED"


def test_unstructured_contextual_children_cannot_prove_the_study_population():
    item = replace(record(), title="Other intestinal infectious diseases and weather",
        abstract_text="Children are vulnerable to infections. We enrolled 200 adult participants. Relative humidity was associated with other intestinal infectious diseases in ambient weather.",
        evidence_text=None)
    assert not assess_reference_relevance(item, TOPIC, ALIASES).accepted


def test_conflicting_pediatric_title_and_adult_participants_fail_closed():
    item = replace(record(), abstract_text="We enrolled adult participants. Relative humidity was associated with other intestinal infectious diseases in ambient weather.", evidence_text=None)
    assessment = assess_reference_relevance(item, TOPIC, ALIASES)
    assert assessment.reason_code == "POPULATION_METADATA_CONFLICT"
    assert not assessment.accepted


def test_article_defined_disease_abbreviations_retain_negative_seasonality_studies():
    item = replace(record(), title="Seasonal variations in childhood leukaemia",
        abstract_text="BACKGROUND: Acute leukaemia (AL) includes several types. METHODS: Childhood AL, lymphoblastic (ALL) and myeloid (AML) leukaemia were studied in a registry. RESULTS: No seasonal variation was detected for ALL. Seasonal variation in AML incidence was detected.", evidence_text=None)
    topic = SimpleNamespace(factor_type="SEASONALITY", factor_key="time_of_year", factor_value=None)
    assert assess_reference_relevance(item, topic, build_disease_aliases("Leukaemia")).accepted
    # An undeclared abbreviation cannot be guessed from outside knowledge.
    item = replace(item, abstract_text="METHODS: Children were included. RESULTS: Seasonal variation in XYZ was detected.")
    assert not assess_reference_relevance(item, topic, build_disease_aliases("Leukaemia")).accepted


def test_related_to_is_a_study_relationship_without_claiming_causation():
    item = replace(record(), abstract_text="Relative humidity was related to other intestinal infectious diseases in children during ambient weather changes.", evidence_text=None)
    assert assess_reference_relevance(item, TOPIC, ALIASES).accepted


@pytest.mark.parametrize("article", [
    "Relative humidity was measured in ambient weather and household income was associated with other intestinal infectious diseases in children.",
    "Relative humidity was associated with outdoor equipment performance and other intestinal infectious diseases in children were documented separately.",
])
def test_independent_assertions_do_not_borrow_a_relation_from_each_other(article):
    item = replace(record(), abstract_text=article, evidence_text=None)
    assert not assess_reference_relevance(item, TOPIC, ALIASES).accepted


@pytest.mark.parametrize("manual", [False, True])
def test_discovery_enriches_incomplete_metadata_but_rechecks_before_storage(db, manual):
    item = replace(record("PUBMED", "123"), abstract_text=None, evidence_text=None)
    service, topic_id, providers = setup(db, [item])
    providers["PUBMED"].enrich = lambda candidate: replace(candidate,
        evidence_text="Relative humidity was associated with other intestinal infectious diseases in children in ambient weather.")
    if manual:
        assert len(service.manual_search(topic_id, ["PUBMED"])["documents"]) == 1
        assert not visible(db)
    else:
        service.enqueue(topic_id); service.process_once()
        assert len(visible(db)) == 1
