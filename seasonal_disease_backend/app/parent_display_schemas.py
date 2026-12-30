from datetime import datetime
from typing import Annotated, Literal

from pydantic import BaseModel, ConfigDict, Field, StrictBool, StrictInt, field_validator

from app.services.reference_document_identity import manual_url

MaxGroups = Literal[3, 5, 8, 10]
Version = Annotated[StrictInt, Field(ge=1, lt=2147483647)]


class DisplaySettings(BaseModel):
    max_groups: MaxGroups
    version: int


class DisplaySettingsUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid", strict=True)
    max_groups: MaxGroups
    expected_version: Annotated[StrictInt, Field(ge=0, lt=2147483647)]


class DiseaseReferenceInput(BaseModel):
    model_config = ConfigDict(extra="forbid", str_strip_whitespace=True)
    title: str = Field(min_length=1, max_length=300)
    url: str = Field(max_length=2048)
    organization: str = Field(min_length=1, max_length=200)
    description: str | None = Field(default=None, max_length=2000)
    visible: StrictBool = False
    display_order: Annotated[StrictInt, Field(ge=0, le=10000)] = 0

    @field_validator("url")
    @classmethod
    def normalize_url(cls, value):
        normalized = manual_url(value)
        if len(normalized) > 2048:
            raise ValueError("URL quá dài.")
        return normalized


class DiseaseReferenceUpdate(DiseaseReferenceInput):
    expected_version: Version


class PublicDiseaseReference(BaseModel):
    model_config = ConfigDict(from_attributes=True)
    id: int
    disease_group_id: str
    title: str
    url: str
    organization: str
    description: str | None


class DiseaseReference(PublicDiseaseReference):
    visible: bool
    display_order: int
    version: int
    created_by: int
    created_at: datetime
    updated_at: datetime
