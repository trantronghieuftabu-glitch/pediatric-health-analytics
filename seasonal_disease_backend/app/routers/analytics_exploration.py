from typing import Annotated, Literal

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy.orm import Session

from app.database import get_db
from app.periods import MONTH_PERIOD_PATTERN
from app.routers.disease_analytics import read_filters
from app.security import get_current_user_read_only, require_staff_or_admin, user_has_permission
from app.services.analytics_exploration_service import COMMON_SORT, SORT_FIELDS, explore
from app.services.disease_analytics_service import DiseaseAnalyticsError, DiseaseFilters, validate_filters

router = APIRouter(prefix="/api/analytics/explore", tags=["Analytics exploration"])
GroupView = Literal["seasonal", "age", "monthly", "gender", "trend", "annual", "areas", "dashboard"]
Kind = Literal["groups", "icd"]
GROUP_PERMISSIONS = {
    "seasonal": ("feature.seasonal",), "age": ("feature.age_analysis",),
    "monthly": ("feature.monthly_disease",), "gender": ("feature.gender_analysis",),
    "trend": ("feature.disease_trend",), "annual": ("feature.disease_trend", "feature.seasonal"),
    "areas": ("feature.areas",), "dashboard": ("feature.dashboard", "feature.reports"),
}


def authorised(kind, view, db, user):
    if kind == "icd":
        require_staff_or_admin(user)
    permissions = ("feature.disease_analytics",) if kind == "icd" else GROUP_PERMISSIONS[view]
    with db.no_autoflush:
        if not any(user_has_permission(db, user, permission) for permission in permissions):
            raise HTTPException(403, "Tài khoản chưa được cấp quyền phân tích này.")


@router.get("/{kind}/{view}")
def read_exploration(
    kind: Kind, view: GroupView,
    filters: DiseaseFilters = Depends(read_filters),
    codes: Annotated[list[str] | None, Query(min_length=1, max_length=5)] = None,
    groups: Annotated[list[str] | None, Query(min_length=1, max_length=500)] = None,
    period: str | None = Query(None, pattern=MONTH_PERIOD_PATTERN),
    month: int | None = Query(None, ge=1, le=12),
    district: str | None = Query(None, max_length=20),
    ward: str | None = Query(None, max_length=20),
    level: Literal["province", "district", "ward"] = "province",
    ranking: Literal["default", "comparison"] = "default",
    entity: str | None = Query(None, min_length=1, max_length=514),
    search: str = Query("", max_length=200),
    sort: str = Query("case_count", max_length=30),
    direction: Literal["asc", "desc"] = "desc",
    offset: int = Query(0, ge=0, le=1000000),
    limit: int = Query(20, ge=20, le=100),
    export_all: bool = False,
    db: Session = Depends(get_db),
    user=Depends(get_current_user_read_only),
):
    authorised(kind, view, db, user)
    if kind == "icd" and view in ("annual", "dashboard"):
        raise HTTPException(404, "Không có phạm vi phân tích này cho mã ICD.")
    if sort not in COMMON_SORT | SORT_FIELDS[view]:
        raise HTTPException(422, "Cột sắp xếp không hợp lệ.")
    if limit not in (20, 50, 100):
        raise HTTPException(422, "Chọn 20, 50 hoặc 100 dòng mỗi trang.")
    if kind == "groups" and ((view == "monthly" and not period) or (view == "annual" and month is None)):
        raise HTTPException(422, "Chọn kỳ hoặc tháng để phân tích.")
    if kind == "icd" and any(not code or len(code) > 50 or code != code.strip() or any(ord(c) < 32 for c in code)
                             for code in [*(codes or []), *([entity] if entity else [])]):
        raise HTTPException(422, "Mã ICD không hợp lệ.")
    if kind == "groups" and any(not key.startswith("g:") or len(key) > 514 for key in [*(groups or []), *([entity] if entity else [])]):
        raise HTTPException(422, "Định danh nhóm bệnh không hợp lệ.")
    try:
        validate_filters(filters)
        return explore(db, kind, view, filters, codes=codes, group_keys=groups, period=period, month=month,
                       district=district, ward=ward, level=level, ranking=ranking, entity=entity, search=search,
                       sort=sort, direction=direction, offset=offset, limit=limit, export_all=export_all)
    except DiseaseAnalyticsError as error:
        raise HTTPException(error.status, {"code": error.code, "message": error.message}) from error
