"""Transaction-neutral policy SQL; reads never flush, writes never commit."""
from sqlalchemy import select, update
from sqlalchemy.orm import Session

from app.weather_ai_parent_policy_models import WeatherAIParentDiseasePolicy as Policy, WeatherAIParentDiseasePolicyEvent as Event


class WeatherAIParentPolicyRepository:
    def __init__(self, db: Session):
        self.db = db

    def list_states(self, family: str) -> list[dict]:
        with self.db.no_autoflush:
            return [dict(row) for row in self.db.execute(select(*Policy.__table__.c).where(Policy.model_family == family).order_by(Policy.disease_group_id)).mappings()]

    def get_state(self, family: str, disease_id: str) -> dict | None:
        with self.db.no_autoflush:
            row = self.db.execute(select(*Policy.__table__.c).where(Policy.model_family == family, Policy.disease_group_id == disease_id)).mappings().first()
            return dict(row) if row else None

    def create(self, **values) -> int:
        row = Policy(**values)
        self.db.add(row)
        self.db.flush()
        return row.id

    def compare_and_swap(self, policy_id: int, expected_version: int, **values) -> bool:
        result = self.db.execute(update(Policy).where(Policy.id == policy_id, Policy.version == expected_version).values(version=expected_version + 1, **values).execution_options(synchronize_session=False))
        return result.rowcount == 1

    def append_event(self, **values) -> None:
        self.db.add(Event(**values))
        self.db.flush()

    def history(self, family: str, disease_id: str) -> list[dict]:
        with self.db.no_autoflush:
            statement = select(*Event.__table__.c).join(Policy, Policy.id == Event.policy_id).where(Policy.model_family == family, Policy.disease_group_id == disease_id).order_by(Event.new_version)
            return [dict(row) for row in self.db.execute(statement).mappings()]
