"""Conservative, explainable eligibility for reference-only discovery.

DIRECT means the supplied article metadata describes studying this population,
disease and factor together. It does not establish causation, effect direction,
study quality, or applicability to the model's H14 horizon. Partial evidence is
kept distinct from an unrelated article; neither is automatically attached.
No provider trust/visibility or legacy generation policy is decided here.
"""
from dataclasses import dataclass
from enum import Enum
import re
from types import SimpleNamespace

from app.services.auto_evidence_relevance import (
    DiseaseAliasSet, factor_relevance, factor_vocabulary, phrase_present,
)


class ReferenceRelevance(str, Enum):
    DIRECT = "DIRECT"
    INDIRECT = "INDIRECT"
    INSUFFICIENT_EVIDENCE = "INSUFFICIENT_EVIDENCE"
    UNRELATED = "UNRELATED"


@dataclass(frozen=True)
class ReferenceAssessment:
    classification: ReferenceRelevance
    reason_code: str

    @property
    def accepted(self):
        return self.classification == ReferenceRelevance.DIRECT


_HEADINGS = re.compile(
    r"(?:^|(?<=[.!?;])\s+|\n)(BACKGROUND(?: AND OBJECTIVES)?|INTRODUCTION|"
    r"OBJECTIVES?|AIMS?|PURPOSE|METHODS?|MATERIALS?\s*(?:&|AND)\s*METHODS?|"
    r"RESULTS?|FINDINGS|CONCLUSIONS?|INTERPRETATION)\s*:\s*", re.I,
)
_CONTEXT_ONLY = {"BACKGROUND", "BACKGROUND AND OBJECTIVES", "INTRODUCTION"}
_PEDIATRIC = (
    "pediatric", "paediatric", "child", "children", "childhood", "infant",
    "infants", "adolescent", "adolescents", "preschool", "school-aged", "boys", "girls",
)
_BACKGROUND_SENTENCE = re.compile(
    r"^(?:previous (?:studies|research)|prior (?:studies|research)|"
    r"it is (?:known|established)|it has been (?:reported|suggested)|"
    r"children are mentioned|for background|background\b)", re.I,
)
_ADULT_ONLY = re.compile(
    r"\b(?:(?:only|exclusively)\s+adults?|adults?\s+only|"
    r"(?:no|excluded)\s+(?:children|pediatric patients)|"
    r"(?:children|pediatric patients)\s+(?:were\s+)?excluded)\b", re.I,
)
_NOT_STUDIED = re.compile(
    r"\b(?:(?:not|never)\s+(?:studied|evaluated|examined|assessed|investigated)|"
    r"did not (?:study|evaluate|examine|assess|investigate))\b", re.I,
)
_RELATION = re.compile(
    r"\b(?:associat(?:ion|ions|ed)|correlat(?:ion|ions|ed)|relationship(?:s)?|"
    r"effect(?:s)?|impact(?:s)?|linked|related|influence(?:s|d)?)\b", re.I,
)
_STUDY_POPULATION = re.compile(
    r"\b(?:cohort|participants|patients|subjects|enrolled|recruited|included|studied|"
    r"registry|registries|hospitalized|hospitalised|catalogued|documented|aged)\b", re.I,
)
_ADULT_PARTICIPANTS = re.compile(r"\badults?\b", re.I)


def _primary_text(text):
    headings = list(_HEADINGS.finditer(text))
    if not headings:
        return text
    pieces = [text[:headings[0].start()]]
    for index, heading in enumerate(headings):
        if heading.group(1).upper() not in _CONTEXT_ONLY:
            end = headings[index + 1].start() if index + 1 < len(headings) else len(text)
            pieces.append(text[heading.end():end])
    return "\n".join(pieces)


def _clauses(text):
    pieces = [piece.strip() for piece in re.split(
        r"(?<=[.!?;])\s+|[\r\n]+|\s+(?:whereas|while|however)\s+", text, flags=re.I,
    ) if piece.strip() and not _BACKGROUND_SENTENCE.search(piece.strip())]
    clauses = []
    for piece in pieces:
        start = 0
        for conjunction in re.finditer(r"\s+and\s+", piece, re.I):
            left, right = piece[start:conjunction.start()], piece[conjunction.end():]
            # Split independent assertions, not the two objects in e.g.
            # 'association between humidity and pneumonia was assessed'.
            if re.search(r"\b(?:was|were|is|are|has|have)\b", left, re.I) and re.search(
                r"^[^,;.!?]{1,100}\b(?:was|were|is|are|has|have)\b", right, re.I,
            ):
                clauses.append(left.strip())
                start = conjunction.end()
        clauses.append(piece[start:].strip())
    return clauses


def _disease_matcher(aliases, article):
    # Only abbreviations explicitly defined next to a catalog disease in this
    # article can stand in for it. Case matters: ALL must not match 'all'.
    abbreviations = set()
    for match in re.finditer(r"\(([A-Z][A-Z0-9-]{1,7})\)", article):
        context = re.split(r"[.!?\n]", article[max(0, match.start() - 180):match.start()])[-1]
        if any(phrase_present(context, alias) for alias in aliases.broad) or any(
            re.search(r"\b" + re.escape(short) + r"\b", context) for short in abbreviations
        ):
            abbreviations.add(match.group(1))

    def matches(text):
        return any(phrase_present(text, alias) for alias in aliases.broad) or any(
            re.search(r"\b" + re.escape(short) + r"\b", text) for short in abbreviations
        )
    return matches


def _population(title, clauses, disease):
    primary = " ".join(clauses)
    text = title + " " + primary
    if _ADULT_ONLY.search(text):
        return "ADULT_ONLY"
    # Explicit adult-only age bounds are stronger than a contextual child word.
    for match in re.finditer(r"\b(?:participants|patients|adults|subjects)\s+(?:were\s+)?aged\s+(\d+)\s*(?:-|–|to)\s*(\d+)\s*(?:years|yr)\b", text, re.I):
        if int(match.group(1)) >= 18:
            return "ADULT_ONLY"
    def pediatric(clause):
        return any(phrase_present(clause, word) for word in _PEDIATRIC)
    anchors = [clause for clause in clauses if pediatric(clause) and (
        _STUDY_POPULATION.search(clause) or (disease(clause) and _RELATION.search(clause))
    )]
    adult_participants = any(_STUDY_POPULATION.search(clause) and _ADULT_PARTICIPANTS.search(clause)
                             and not pediatric(clause) for clause in clauses)
    if adult_participants and not anchors:
        return "CONFLICTING_POPULATION" if pediatric(text) else "ADULT_ONLY"
    if anchors or (pediatric(title) and _STUDY_POPULATION.search(primary)):
        return "PEDIATRIC"
    return "UNKNOWN"


def _relationship(clause, topic):
    if not factor_relevance(clause, topic) or _NOT_STUDIED.search(clause):
        return False
    if _RELATION.search(clause):
        return True
    # Descriptive age/sex/season comparisons are valid topics too; these are
    # associations/descriptions, never a causal medical assertion.
    if topic.factor_type in {"AGE", "SEX", "SEASONALITY"}:
        return any(phrase_present(clause, term) for term in factor_vocabulary(topic, expanded=True))
    return False


def _assess_article(title, article, topic, aliases):
    result = ReferenceRelevance
    clauses = _clauses(_primary_text(article))
    primary = " ".join(clauses)
    disease = _disease_matcher(aliases, article)
    population = _population(title, clauses, disease)
    if population == "ADULT_ONLY":
        return ReferenceAssessment(result.UNRELATED, "ADULT_ONLY_POPULATION")
    if not disease(title + " " + primary):
        return ReferenceAssessment(result.UNRELATED, "DISEASE_NOT_ESTABLISHED")
    if population != "PEDIATRIC":
        return ReferenceAssessment(result.INSUFFICIENT_EVIDENCE,
            "POPULATION_METADATA_CONFLICT" if population == "CONFLICTING_POPULATION" else "PEDIATRIC_POPULATION_UNCONFIRMED")
    if topic.factor_type in {"AGE", "SEX"}:
        generic = SimpleNamespace(factor_type=topic.factor_type, factor_key=topic.factor_key, factor_value=None)
        values = set(factor_vocabulary(topic, expanded=True)) - set(factor_vocabulary(generic, expanded=True))
        if not values or not any(phrase_present(title + " " + primary, value) for value in values):
            return ReferenceAssessment(result.INSUFFICIENT_EVIDENCE, "DEMOGRAPHIC_VALUE_UNCONFIRMED")
    if any(disease(clause) and factor_relevance(clause, topic) and _NOT_STUDIED.search(clause) for clause in clauses):
        return ReferenceAssessment(result.UNRELATED, "TOPIC_EXPLICITLY_NOT_STUDIED")
    # Disease and relationship must occur in the SAME primary clause. A disease
    # in the title never licenses an unrelated factor sentence in the abstract.
    if any(disease(clause) and _relationship(clause, topic) for clause in clauses):
        return ReferenceAssessment(result.DIRECT, "DIRECT_PEDIATRIC_TOPIC_STUDY")
    if factor_relevance(title + " " + primary, topic):
        return ReferenceAssessment(result.INDIRECT, "DIRECT_DISEASE_FACTOR_RELATION_UNCONFIRMED")
    return ReferenceAssessment(result.INSUFFICIENT_EVIDENCE, "FACTOR_NOT_ESTABLISHED")


def assess_reference_relevance(record, topic, aliases: DiseaseAliasSet):
    title = record.title.strip()
    abstract, excerpt = (record.abstract_text or "").strip(), (record.evidence_text or "").strip()
    assessments = [_assess_article(title, text, topic, aliases) for text in dict.fromkeys((abstract, excerpt)) if text]
    if not assessments:
        return ReferenceAssessment(ReferenceRelevance.INSUFFICIENT_EVIDENCE, "STUDY_METADATA_MISSING")
    # Explicit conflicting population/scope cannot be cured by a positive title
    # or a second excerpt. Separate fields never lend one another relation terms.
    for assessment in assessments:
        if assessment.reason_code in {"ADULT_ONLY_POPULATION", "TOPIC_EXPLICITLY_NOT_STUDIED"}:
            return assessment
    if abstract and assessments[0].classification == ReferenceRelevance.UNRELATED:
        return assessments[0]
    for assessment in assessments:
        if assessment.accepted:
            return assessment
    return assessments[0]
