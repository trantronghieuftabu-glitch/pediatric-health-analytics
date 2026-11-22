"""Official authenticated Weather AI. Legacy API paths remain compatible."""
from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import User
from app.security import require_staff_or_admin_read_only, user_has_permission
from app.services.weather_ai_count_catalog import load_count_policy_catalog
from app.services.weather_ai_count_runtime import CountRuntimeError
from app.services.weather_ai_count_preview_service import CountPreviewError, WeatherAICountPreviewService, get_preview_count_service
from app.services.weather_ai_parent_policy_service import PolicyStorageError, WeatherAIParentPolicyService
from app.weather_ai_count_preview_schemas import CountPreviewRequest, CountPreviewResponse

router=APIRouter(prefix="/api/weather-ai/count",tags=["Authenticated Weather AI"])


def require_preview_access(db: Session=Depends(get_db), user: User=Depends(require_staff_or_admin_read_only)):
    with db.no_autoflush:
        if not user_has_permission(db,user,"feature.weather_risk"):
            raise HTTPException(403,detail={"code":"COUNT_PREVIEW_FORBIDDEN","message":"Chưa có quyền xem AI thời tiết."})
    return user


def get_preview_service(db: Session=Depends(get_db)):
    try:
        return WeatherAICountPreviewService(get_preview_count_service(),WeatherAIParentPolicyService(db,load_count_policy_catalog()))
    except CountRuntimeError as exc:
        raise HTTPException(503,detail={"code":exc.code,"message":"Dữ liệu mô hình AI thời tiết chưa sẵn sàng."}) from exc


@router.get("/options")
def options(user: User=Depends(require_preview_access)):
    try:
        mappings=get_preview_count_service().bundle.category_mappings
        return {"model_family":"count_v2","age_groups":list(mappings["age_group"]),"genders":list(mappings["gender"]),"preview_modes":["ALL_MODELS","PARENT_ELIGIBLE"]}
    except CountRuntimeError as exc:
        raise HTTPException(503,detail={"code":exc.code,"message":"Mô hình AI thời tiết chưa sẵn sàng."}) from exc


@router.post("/preview",response_model=CountPreviewResponse)
def preview(payload: CountPreviewRequest,user: User=Depends(require_preview_access),service: WeatherAICountPreviewService=Depends(get_preview_service)):
    try:
        return service.preview(payload)
    except CountPreviewError as exc:
        raise HTTPException(exc.status,detail={"code":exc.code,"message":"Không thể chuẩn bị dữ liệu thời tiết để dự đoán."}) from exc
    except CountRuntimeError as exc:
        raise HTTPException(503,detail={"code":exc.code,"message":"Mô hình AI thời tiết chưa thể trả kết quả hợp lệ."}) from exc
    except PolicyStorageError as exc:
        raise HTTPException(503,detail={"code":"COUNT_POLICY_UNAVAILABLE","message":"Không đọc được policy eligibility."}) from exc
    except ValueError as exc:
        raise HTTPException(422,detail={"code":"COUNT_INPUT_INVALID","message":"Thông tin hoặc chuỗi thời tiết bảy ngày không hợp lệ."}) from exc
