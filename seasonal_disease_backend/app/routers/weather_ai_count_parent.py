"""Separate public Count route. OFF gate precedes session creation and Count IO."""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app import config
from app.database import get_db
from app.services.weather_ai_count_catalog import load_count_policy_catalog
from app.services.weather_ai_count_parent_service import WeatherAIParentCountService
from app.services.weather_ai_count_preview_service import CountPreviewError, get_preview_count_service
from app.services.weather_ai_count_runtime import CountRuntimeError
from app.services.weather_ai_parent_policy_service import PolicyStorageError, WeatherAIParentPolicyService
from app.weather_ai_count_parent_schemas import ParentCountRequest, ParentCountResponse

router = APIRouter(prefix="/api/public", tags=["Parent Count V2 (server gated)"])


def require_parent_count_enabled():
    if not config.WEATHER_AI_COUNT_V2_PARENT_ENABLED:
        raise HTTPException(404, detail={"code": "COUNT_PARENT_V2_DISABLED", "message": "Chức năng này chưa được bật."})


def make_parent_count_service(db):
    return WeatherAIParentCountService(get_preview_count_service(), WeatherAIParentPolicyService(db, load_count_policy_catalog()))


@router.post("/parent-count-v2", response_model=ParentCountResponse, dependencies=[Depends(require_parent_count_enabled)])
def predict_parent_count(payload: ParentCountRequest, db: Session = Depends(get_db)):
    try:
        return make_parent_count_service(db).predict(payload)
    except CountPreviewError as exc:
        raise HTTPException(exc.status, detail={"code": exc.code, "message": "Không thể chuẩn bị dữ liệu thời tiết."}) from exc
    except PolicyStorageError as exc:
        raise HTTPException(503, detail={"code": "COUNT_POLICY_UNAVAILABLE", "message": "Chưa đọc được cấu hình nhóm bệnh."}) from exc
    except CountRuntimeError as exc:
        raise HTTPException(503, detail={"code": "COUNT_PARENT_UNAVAILABLE", "message": "Chưa thể phân tích. Vui lòng thử lại sau."}) from exc
    except ValueError as exc:
        raise HTTPException(422, detail={"code": "COUNT_INPUT_INVALID", "message": "Thông tin hoặc dữ liệu thời tiết không hợp lệ."}) from exc
    except Exception as exc:
        raise HTTPException(503, detail={"code": "COUNT_PARENT_UNAVAILABLE", "message": "Chưa thể phân tích. Vui lòng thử lại sau."}) from exc
