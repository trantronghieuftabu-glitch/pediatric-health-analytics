from typing import Literal
from pydantic import BaseModel, ConfigDict, Field, model_validator
from app.medical_knowledge_factors import normalize_factor


class ReferenceTopicSelector(BaseModel):
    model_config = ConfigDict(extra='forbid')
    disease_group_id: str = Field(pattern=r'^[0-9]{1,6}$')
    factor_type: Literal['WEATHER','AGE','SEX','SEASONALITY']
    factor_key: str = Field(min_length=1,max_length=32)
    factor_value: str | None = Field(default=None,max_length=100)

    @model_validator(mode='after')
    def exact_factor(self):
        factor = normalize_factor(factor_type=self.factor_type, factor_key=self.factor_key, factor_value=self.factor_value)
        if (self.factor_type,self.factor_key,self.factor_value) != (factor.factor_type,factor.factor_key,factor.factor_value):
            raise ValueError('Selector must already be canonical, including NULL')
        return self

    def canonical(self):
        return {name:getattr(self,name) for name in ('disease_group_id','factor_type','factor_key','factor_value')}


class ReferenceTopicCreate(ReferenceTopicSelector):
    title: str = Field(default="", max_length=200)
    note: str = Field(default="", max_length=1000)

class ReferenceTopicUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_version: int = Field(ge=0)
    title: str = Field(max_length=200)
    note: str = Field(max_length=1000)
    archived: bool = False

class ReferenceSearchNow(BaseModel):
    model_config = ConfigDict(extra="forbid")
    provider_ids: list[Literal["PUBMED", "WHO"]] = Field(min_length=1, max_length=2)
    keyword: str = Field(default="", max_length=200)


class ReferenceDocumentAdd(BaseModel):
    model_config = ConfigDict(extra="forbid")
    source_id: int = Field(strict=True, gt=0)
    expected_version: int | None = Field(default=None, strict=True, gt=0)


class ReferenceDocumentUpdate(BaseModel):
    model_config = ConfigDict(extra="forbid")
    expected_version: int = Field(strict=True, gt=0)
    visible: bool = Field(strict=True)
