"""Add empty Count Parent eligibility and audit tables. No seed/backfill."""
from sqlalchemy import Connection, Engine

from app.weather_ai_parent_policy_models import WeatherAIParentDiseasePolicy, WeatherAIParentDiseasePolicyEvent


def upgrade(bind: Engine | Connection) -> None:
    def apply(connection):
        WeatherAIParentDiseasePolicy.__table__.create(connection, checkfirst=True)
        WeatherAIParentDiseasePolicyEvent.__table__.create(connection, checkfirst=True)

    if isinstance(bind, Connection):
        apply(bind)
    else:
        with bind.begin() as connection:
            apply(connection)
