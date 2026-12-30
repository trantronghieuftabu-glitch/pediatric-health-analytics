from typing import Annotated, Literal
from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session
from app.database import get_db
from app.security import require_staff_or_admin_read_only, user_has_permission
from app.services.disease_analytics_service import DiseaseAnalyticsService, DiseaseAnalyticsError, DiseaseFilters

router = APIRouter(prefix="/api/analytics/diseases", tags=["Specific disease analytics"])
View = Literal["seasonal", "age", "monthly", "gender", "trend", "areas"]
Month = Annotated[str | None, Query(pattern=r"^[1-9][0-9]{3}-(0[1-9]|1[0-2])$")]


def require_disease_analytics(db: Session = Depends(get_db), user=Depends(require_staff_or_admin_read_only)):
    with db.no_autoflush:
        if not user_has_permission(db, user, "feature.disease_analytics"):
            raise HTTPException(403, "Tài khoản chưa được cấp quyền phân tích bệnh cụ thể.")
    return user


def read_service(db: Session = Depends(get_db), user=Depends(require_disease_analytics)):
    return DiseaseAnalyticsService(db)


def read_filters(from_period: Month = None, to_period: Month = None,
    year: int | None = Query(None, ge=1900, le=2200), season: str | None = Query(None, min_length=1, max_length=50),
    gender: str | None = Query(None, min_length=1, max_length=50), province: str | None = Query(None, min_length=1, max_length=20),
    unknown_province: bool = False, min_month_age: int | None = Query(None, ge=0, le=2400),
    max_month_age: int | None = Query(None, ge=0, le=2400), include_unknown_age: bool = True):
    return DiseaseFilters(from_period, to_period, year, season, gender, province, unknown_province,
        min_month_age, max_month_age, include_unknown_age)


@router.get("/options")
def options(service=Depends(read_service)):
    return service.options()


@router.get("")
def catalogue(search: str = Query("", max_length=200), offset: int = Query(0, ge=0, le=1000000),
              limit: int = Query(40, ge=1, le=100), service=Depends(read_service)):
    return service.catalogue(search, offset, limit)


@router.get("/{view}")
def analyse(view: View, codes: Annotated[list[str] | None, Query(min_length=1, max_length=5)] = None,
            filters: DiseaseFilters = Depends(read_filters), service=Depends(read_service),
            limit: int = Query(5, ge=5, le=10)):
    if any(not code or len(code) > 50 or code != code.strip() or any(ord(c) < 32 for c in code) for code in codes or []):
        raise HTTPException(422, "Mã ICD không hợp lệ.")
    try:
        return service.analyse(view, codes, filters, limit)
    except DiseaseAnalyticsError as error:
        raise HTTPException(error.status, {"code": error.code, "message": error.message}) from error
