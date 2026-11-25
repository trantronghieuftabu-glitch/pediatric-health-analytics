"""Admin-only governance API. No predictions, weather, SHAP or Parent wiring."""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import User
from app.parent_display_schemas import DisplaySettings, DisplaySettingsUpdate
from app.security import require_admin_permission, require_admin_read_only, user_has_permission
from app.services.parent_display_settings import read_display_settings, save_display_settings
from app.services.weather_ai_count_catalog import load_count_policy_catalog
from app.services.weather_ai_count_runtime import CountRuntimeError
from app.services.weather_ai_parent_policy_service import POLICY_PERMISSION, PolicyAuthorizationError, PolicyConflictError, PolicySchemaUpgradeRequired, PolicyStorageError, PolicyValidationError, WeatherAIParentPolicyService
from app.weather_ai_parent_policy_schemas import CountFamily, ParentPolicyHistory, ParentPolicyList, ParentPolicyState, ParentPolicyUpdate


# Family is a validated query dimension of this governance resource. Only count_v2
# exists today; this does not repurpose or introduce a prediction endpoint.
router = APIRouter(prefix="/api/admin/weather-ai/parent-eligibility", tags=["Admin Count eligibility"])


def require_policy_read(db: Session = Depends(get_db), admin: User = Depends(require_admin_read_only)) -> User:
    with db.no_autoflush:
        if not user_has_permission(db, admin, POLICY_PERMISSION):
            raise HTTPException(403, "Admin chưa được phân quyền quản trị chức năng này.")
    return admin


def get_policy_service(db: Session = Depends(get_db)) -> WeatherAIParentPolicyService:
    try:
        return WeatherAIParentPolicyService(db, load_count_policy_catalog())
    except CountRuntimeError as exc:
        raise HTTPException(503, "Verified Count catalog unavailable.") from exc


def _call(method, *args, **kwargs):
    try:
        return method(*args, **kwargs)
    except PolicyValidationError as exc:
        raise HTTPException(422, str(exc)) from exc
    except PolicyConflictError as exc:
        raise HTTPException(409, str(exc)) from exc
    except PolicyAuthorizationError as exc:
        raise HTTPException(403, str(exc)) from exc
    except PolicySchemaUpgradeRequired as exc:
        raise HTTPException(503, detail={"code": "COUNT_POLICY_SCHEMA_UPGRADE_REQUIRED",
            "message": "Cơ sở dữ liệu chưa hỗ trợ lý do trống. Cần phê duyệt áp dụng migration v022."}) from exc
    except PolicyStorageError as exc:
        raise HTTPException(503, "Policy storage unavailable.") from exc


@router.get("", response_model=ParentPolicyList)
def list_policies(model_family: CountFamily = "count_v2", admin: User = Depends(require_policy_read), service: WeatherAIParentPolicyService = Depends(get_policy_service)):
    return _call(service.list_policies, model_family)


@router.get("/display-settings", response_model=DisplaySettings)
def get_display_settings(admin: User = Depends(require_policy_read), db: Session = Depends(get_db)):
    return _call(read_display_settings, db)


@router.patch("/display-settings", response_model=DisplaySettings)
def update_display_settings(payload: DisplaySettingsUpdate, admin: User = Depends(require_admin_permission(POLICY_PERMISSION)),
                            db: Session = Depends(get_db)):
    return _call(save_display_settings, db, payload, admin.id)


@router.get("/{disease_id}", response_model=ParentPolicyState)
def get_policy(disease_id: str, model_family: CountFamily = "count_v2", admin: User = Depends(require_policy_read), service: WeatherAIParentPolicyService = Depends(get_policy_service)):
    return _call(service.get_policy, disease_id, model_family)


@router.get("/{disease_id}/history", response_model=ParentPolicyHistory)
def get_history(disease_id: str, model_family: CountFamily = "count_v2", admin: User = Depends(require_policy_read), service: WeatherAIParentPolicyService = Depends(get_policy_service)):
    return _call(service.history, disease_id, model_family)


@router.patch("/{disease_id}", response_model=ParentPolicyState)
def update_policy(disease_id: str, payload: ParentPolicyUpdate, model_family: CountFamily = "count_v2", admin: User = Depends(require_admin_permission(POLICY_PERMISSION)), service: WeatherAIParentPolicyService = Depends(get_policy_service)):
    return _call(service.set_policy, disease_id, payload, actor_id=admin.id, model_family=model_family)
