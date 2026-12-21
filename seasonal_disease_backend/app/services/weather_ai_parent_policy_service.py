"""Default-visible Count eligibility; storage failures never imply permission."""
from datetime import datetime
import hashlib
import json

from sqlalchemy import inspect, select
from sqlalchemy.exc import IntegrityError, SQLAlchemyError
from sqlalchemy.orm import Session

from app.models import User
from app.permissions import PARENT_DISEASE_ELIGIBILITY
from app.repositories.weather_ai_parent_policy_repository import WeatherAIParentPolicyRepository
from app.security import user_has_permission
from app.services.weather_ai_count_catalog import CountPolicyCatalog
from app.weather_ai_parent_policy_schemas import ParentEligibilitySnapshot, ParentPolicyHistory, ParentPolicyList, ParentPolicyState, ParentPolicyUpdate
from app.weather_ai_parent_policy_models import WeatherAIParentDiseasePolicy, WeatherAIParentDiseasePolicyEvent


class PolicyValidationError(ValueError):
    pass


class PolicyConflictError(ValueError):
    pass


class PolicyAuthorizationError(ValueError):
    pass


class PolicyStorageError(RuntimeError):
    pass


class PolicySchemaUpgradeRequired(PolicyStorageError):
    pass


class WeatherAIParentPolicyService:
    """Reads are side-effect free. Mutations own a clean session's transaction.

    An explicit mutation, even to the same boolean, records a new reason/version.
    actor_id is supplied by authenticated server code, never from the DTO.
    """
    def __init__(self, db: Session, catalog: CountPolicyCatalog):
        self.db = db
        self.catalog = catalog
        self.repository = WeatherAIParentPolicyRepository(db)

    @staticmethod
    def _family(model_family):
        if model_family != "count_v2":
            raise PolicyValidationError("Only count_v2 policy is supported")

    def _disease(self, model_family, disease_id):
        self._family(model_family)
        if not isinstance(disease_id, str) or disease_id not in self.catalog.by_id:
            raise PolicyValidationError("Disease is outside verified Count model universe")
        return self.catalog.by_id[disease_id]

    def _project(self, disease, state):
        support = disease.support
        return ParentPolicyState(
            disease_group_id=disease.disease_group_id, disease_name=disease.disease_name,
            support_group=support.support_group, train_nonzero_windows=support.train_nonzero_windows,
            train_encounter_count=support.train_encounter_count, train_active_encounter_days=support.train_active_encounter_days,
            reliability_status=support.reliability_status, manifest_sha256=self.catalog.manifest_sha256,
            enabled=state["enabled"] if state else True, policy_version=state["version"] if state else 0,
            explicit_policy=state is not None,
            **{key: state[key] for key in ("reason", "created_at", "updated_at", "created_by", "updated_by")} if state else {},
        )

    def _states(self, model_family):
        self._family(model_family)
        try:
            states = self.repository.list_states(model_family)
        except SQLAlchemyError as exc:
            raise PolicyStorageError("Policy storage unavailable") from exc
        if any(row["disease_group_id"] not in self.catalog.by_id for row in states):
            raise PolicyStorageError("Policy storage contains unsupported identity")
        return {row["disease_group_id"]: row for row in states}

    def list_policies(self, model_family="count_v2") -> ParentPolicyList:
        states = self._states(model_family)
        return ParentPolicyList(total=221, items=[self._project(item, states.get(item.disease_group_id)) for item in self.catalog.diseases])

    def get_policy(self, disease_id: str, model_family="count_v2") -> ParentPolicyState:
        disease = self._disease(model_family, disease_id)
        try:
            state = self.repository.get_state(model_family, disease_id)
        except SQLAlchemyError as exc:
            raise PolicyStorageError("Policy storage unavailable") from exc
        return self._project(disease, state)

    def history(self, disease_id: str, model_family="count_v2") -> ParentPolicyHistory:
        self._disease(model_family, disease_id)
        try:
            rows = self.repository.history(model_family, disease_id)
        except SQLAlchemyError as exc:
            raise PolicyStorageError("Policy storage unavailable") from exc
        return ParentPolicyHistory(disease_group_id=disease_id, events=rows)

    def get_parent_eligibility_snapshot(self, model_family="count_v2") -> ParentEligibilitySnapshot:
        # One persisted SELECT gives both membership and deterministic revision;
        # no separate MAX(event_id) query that could see a different transaction.
        states = self._states(model_family)
        version_info = [(key, row["enabled"], row["version"]) for key, row in sorted(states.items())]
        revision = hashlib.sha256(json.dumps([model_family, "missing_enabled_v1", self.catalog.manifest_sha256, version_info], separators=(",", ":")).encode()).hexdigest()
        enabled = tuple(item.disease_group_id for item in self.catalog.diseases if states.get(item.disease_group_id, {}).get("enabled", True) is True)
        return ParentEligibilitySnapshot(enabled_ids=enabled, revision=revision, manifest_sha256=self.catalog.manifest_sha256)

    def _require_optional_reason_schema(self, payload):
        if payload.enabled or payload.reason is not None:
            return
        # Check the connected database, not ORM metadata: code can be newer than
        # the explicitly applied migration. No DDL or cached readiness state.
        inspector = inspect(self.db.connection())
        for model in (WeatherAIParentDiseasePolicy, WeatherAIParentDiseasePolicyEvent):
            columns = inspector.get_columns(model.__tablename__)
            reason = next((column for column in columns if column["name"] == "reason"), None)
            if reason is None:
                raise PolicyStorageError("Policy schema unavailable")
            if not reason["nullable"]:
                raise PolicySchemaUpgradeRequired("Optional hiding reason requires migration v022")

    def set_policy(self, disease_id: str, payload: ParentPolicyUpdate, *, actor_id: int, model_family="count_v2") -> ParentPolicyState:
        disease = self._disease(model_family, disease_id)
        payload = ParentPolicyUpdate.model_validate(payload.model_dump())
        if self.db.new or self.db.dirty or self.db.deleted:
            raise PolicyValidationError("Policy mutation requires a clean dedicated session")
        try:
            with self.db.no_autoflush:
                actor = self.db.scalar(select(User).where(User.id == actor_id)) if type(actor_id) is int else None
                if actor is None or not actor.is_active or not user_has_permission(self.db, actor, PARENT_DISEASE_ELIGIBILITY):
                    raise PolicyAuthorizationError("Tài khoản chưa được phân quyền để thực hiện chức năng này.")
                old = self.repository.get_state(model_family, disease_id)
                if (old["version"] if old else 0) != payload.expected_version:
                    raise PolicyConflictError("Policy changed; reload current version")
                self._require_optional_reason_schema(payload)
                now = datetime.utcnow()
                if old is None:
                    try:
                        policy_id = self.repository.create(model_family=model_family, disease_group_id=disease_id,
                            enabled=payload.enabled, version=1, reason=payload.reason, created_by=actor_id, updated_by=actor_id,
                            created_at=now, updated_at=now)
                    except IntegrityError as exc:
                        self.db.rollback()
                        if self.repository.get_state(model_family, disease_id) is not None:
                            raise PolicyConflictError("Concurrent policy creation; reload") from exc
                        raise
                else:
                    policy_id = old["id"]
                    if not self.repository.compare_and_swap(policy_id, payload.expected_version, enabled=payload.enabled,
                            reason=payload.reason, updated_by=actor_id, updated_at=now):
                        raise PolicyConflictError("Policy changed; reload current version")
                self.repository.append_event(policy_id=policy_id, old_enabled=old["enabled"] if old else None,
                    new_enabled=payload.enabled, old_version=payload.expected_version, new_version=payload.expected_version + 1,
                    reason=payload.reason, actor_user_id=actor_id, created_at=now)
                result = self._project(disease, self.repository.get_state(model_family, disease_id))
                self.db.commit()
                return result
        except SQLAlchemyError as exc:
            self.db.rollback()
            raise PolicyStorageError("Policy update failed; no policy/event committed") from exc
        except Exception:
            self.db.rollback()
            raise
