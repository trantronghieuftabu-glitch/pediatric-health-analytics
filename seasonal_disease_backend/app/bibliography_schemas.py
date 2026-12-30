from pydantic import BaseModel, ConfigDict, Field, StrictBool, field_validator
from app.services.reference_document_identity import manual_url


class TopicVisibilityUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    enabled: StrictBool
    expected_version: int = Field(strict=True, ge=0)


class BibliographyPauseUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    paused: StrictBool
    expected_version: int = Field(strict=True, ge=0)


class ManualBibliographyLink(BaseModel):
    model_config = ConfigDict(extra="forbid")
    title: str = Field(min_length=1, max_length=1000)
    url: str = Field(min_length=1, max_length=2000)
    organization: str = Field(min_length=1, max_length=200)
    source_kind: str = Field(default="HEALTH_GUIDANCE", pattern="^(RESEARCH_ARTICLE|SYSTEMATIC_REVIEW|GUIDELINE|TECHNICAL_REPORT|HEALTH_GUIDANCE|OTHER)$")
    description: str = Field(default="", max_length=2000)
    doi: str | None = Field(default=None, max_length=255)
    pmid: str | None = Field(default=None, pattern="^[0-9]{1,20}$")
    confirms_topic_relevance: StrictBool
    expected_version: int | None = Field(default=None, strict=True, gt=0)

    @field_validator("title", "organization", "description")
    @classmethod
    def plain_text(cls, value, info):
        value = value.strip()
        if (not value and info.field_name != "description") or any(c in value for c in "<>") or any(ord(c) < 32 and c not in "\n\t" for c in value):
            raise ValueError("Use non-empty plain text without markup or control characters")
        return value

    @field_validator("url")
    @classmethod
    def canonical_url(cls, value):
        return manual_url(value)

    @field_validator("doi")
    @classmethod
    def canonical_doi(cls, value):
        import re
        if value is None:
            return None
        value = re.sub(r"^(?:https://(?:dx\.)?doi\.org/|doi:\s*)", "", value.strip(), flags=re.I).casefold()
        if not re.fullmatch(r"10\.\d{4,9}/\S+", value):
            raise ValueError("Invalid DOI")
        return value
