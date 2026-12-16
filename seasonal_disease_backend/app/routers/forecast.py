from statistics import median

from fastapi import APIRouter, Depends, Query, HTTPException
from sqlalchemy import func, select
from sqlalchemy.exc import OperationalError
from sqlalchemy.orm import Session

from app.database import get_db
from app.models import ForecastResult, MonthlyStatistic, PatientRecord, User
from app.periods import MONTH_PERIOD_PATTERN, previous_period
from app.security import get_current_user_read_only, require_permission, user_has_permission
from app.services.dataset_lifecycle import (
    DatasetBusy, current_forecast_rows, forecast_data_status, latest_dataset_version,
    latest_forecast_run, lifecycle_enabled, result_run_id,
)
from app.services.forecast_jobs import forecast_job_status, submit_forecast
from app.services.forecast_service import run_forecast

router = APIRouter(prefix="/api/forecast", tags=["Forecast"])


def _forecast_window(db: Session) -> tuple[str | None, str | None]:
    # The model groups predict_current encounters by their visit date.
    latest = db.scalar(select(func.max(PatientRecord.check_in_date)).where(
        PatientRecord.data_type == "predict_current"
    ))
    if latest is None:
        return None, None
    year, month = latest.year, latest.month
    following = f"{year + 1}-01" if month == 12 else f"{year}-{month + 1:02d}"
    return f"{year}-{month:02d}", following


def _source_coverage(db: Session, latest: str | None) -> dict:
    if latest is None:
        return {"source_missing_periods": [], "source_coverage_warning": False}
    history = [latest]
    for _ in range(4):
        history.append(previous_period(history[-1]))
    totals = dict(db.execute(
        select(MonthlyStatistic.period, func.sum(MonthlyStatistic.case_count))
        .where(MonthlyStatistic.data_type == "predict_current", MonthlyStatistic.period.in_(history))
        .group_by(MonthlyStatistic.period)
    ).all())
    missing = sorted(period for period in history if not totals.get(period))
    # An unusually low volume merits a check. It cannot establish coverage or
    # change the actual-data month or the forecast target.
    low_volume = not missing and totals[latest] < 0.7 * median(totals[p] for p in history[1:])
    return {"source_missing_periods": missing, "source_coverage_warning": low_volume}


@router.post("/run", status_code=202)
def run_ai_forecast(
    last_completed_period: str = Query("auto", pattern=r"^auto$"),
    forecast_horizon: int = Query(1, ge=1, le=1),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("feature.forecast")),
):
    try:
        return submit_forecast(db.get_bind().engine, current_user.id, last_completed_period, forecast_horizon, run_forecast)
    except DatasetBusy:
        raise HTTPException(409, "Đang nhập dữ liệu, xem trước hoặc chạy một dự đoán khác. Vui lòng thử lại.") from None
    except OperationalError:
        raise  # The application returns the shared sanitized 503.
    except (OSError, ValueError, RuntimeError):
        raise HTTPException(503, "Chưa thể tiếp nhận yêu cầu dự đoán. Vui lòng thử lại.") from None


@router.get("/job-status")
def get_forecast_job_status(
    db: Session = Depends(get_db),
    current_user: User = Depends(get_current_user_read_only),
):
    if not any(user_has_permission(db, current_user, code) for code in ("feature.forecast", "feature.data_import")):
        raise HTTPException(403, "Tài khoản chưa được phân quyền để xem trạng thái dự báo.")
    return forecast_job_status(db, current_user.id)


@router.get("/data-status")
def get_data_status(
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("feature.forecast")),
):
    status = forecast_data_status(db)
    latest_source_period, next_forecast_period = _forecast_window(db)
    forecast_window = {
        "latest_source_period": latest_source_period,
        "next_forecast_period": next_forecast_period,
        **_source_coverage(db, latest_source_period),
    }
    if not lifecycle_enabled(db):
        return {"status": status, **forecast_window}
    return {
        "status": status,
        **forecast_window,
        "dataset_version_id": db.scalar(select(latest_dataset_version())),
        "latest_run_id": db.scalar(select(latest_forecast_run())),
        "legacy_result_count": db.scalar(select(func.count()).select_from(ForecastResult).where(result_run_id.is_(None))),
    }


@router.get("/results")
def get_forecast_results(
    forecast_period: str | None = Query(None, pattern=MONTH_PERIOD_PATTERN),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("feature.forecast")),
):
    if forecast_data_status(db) == "stale":
        return []
    query = db.query(ForecastResult).filter(current_forecast_rows(db))

    period_filter = forecast_period or _forecast_window(db)[1]
    if period_filter is None:
        return []
    query = query.filter(ForecastResult.forecast_period == period_filter)

    rows = query.order_by(
        ForecastResult.forecast_period.desc(),
        ForecastResult.risk_level.asc(),
        ForecastResult.predicted_cases.desc()
    ).all()

    return rows

@router.get("/group-summary")
def get_group_summary(
    forecast_period: str | None = Query(None, pattern=MONTH_PERIOD_PATTERN),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("feature.forecast")),
):
    if forecast_data_status(db) == "stale":
        return []
    query = db.query(ForecastResult).filter(current_forecast_rows(db))

    period_filter = forecast_period or _forecast_window(db)[1]
    if period_filter is None:
        return []
    query = query.filter(ForecastResult.forecast_period == period_filter)

    rows = query.all()

    # Bỏ các dòng "Không thể dự đoán" khi tổng hợp theo nhóm bệnh để
    # predicted_cases tổng không bị kéo xuống bởi các nhóm không dự đoán được.
    rows = [r for r in rows if r.trend != "Không thể dự đoán"]

    summary = {}

    for r in rows:
        key = (r.forecast_period, r.disease_group)

        if key not in summary:
            summary[key] = {
                "forecast_period": r.forecast_period,
                "disease_group": r.disease_group,
                "previous_cases": 0,
                "predicted_cases": 0,
            }

        summary[key]["previous_cases"] += r.previous_cases
        summary[key]["predicted_cases"] += r.predicted_cases

    output = []

    for item in summary.values():
        previous_cases = item["previous_cases"]
        predicted_cases = item["predicted_cases"]

        if previous_cases > 0:
            change_percent = (predicted_cases - previous_cases) / previous_cases * 100
        else:
            change_percent = None

        if previous_cases == 0 and predicted_cases > 0:
            trend = "Tăng từ 0 ca"
        elif change_percent is None:
            trend = "Không đủ dữ liệu"
        elif change_percent >= 30:
            trend = "Tăng mạnh"
        elif change_percent >= 10:
            trend = "Tăng"
        elif change_percent <= -30:
            trend = "Giảm mạnh"
        elif change_percent <= -10:
            trend = "Giảm"
        else:
            trend = "Ổn định"

        if change_percent is None:
            risk_level = "Trung bình" if predicted_cases > 0 else "Thấp"
        elif change_percent >= 30 and predicted_cases >= 5:
            risk_level = "Cao"
        elif change_percent >= 10 and predicted_cases >= 5:
            risk_level = "Trung bình"
        else:
            risk_level = "Thấp"

        item["change_percent"] = round(change_percent, 2) if change_percent is not None else None
        item["trend"] = trend
        item["risk_level"] = risk_level

        output.append(item)

    risk_rank = {"Cao": 3, "Trung bình": 2, "Thấp": 1}

    output = sorted(
        output,
        key=lambda x: (x["forecast_period"], risk_rank.get(x["risk_level"], 0), x["predicted_cases"]),
        reverse=True
    )

    return output


@router.get("/accuracy")
def get_forecast_accuracy(
    forecast_period: str = Query(..., pattern=MONTH_PERIOD_PATTERN, description="Tháng đã dự báo trước đó, ví dụ: 2026-05"),
    db: Session = Depends(get_db),
    current_user: User = Depends(require_permission("feature.forecast")),
):
    """
    So sánh dự đoán cũ vs thực tế.
    Lấy forecast_results của tháng đó, đối chiếu với monthly_statistics
    (predict_current) nếu đã có dữ liệu thực tế import vào.
    """
    # Lấy kết quả dự báo cho tháng này
    if forecast_data_status(db) == "stale":
        raise HTTPException(409, "Dữ liệu lượt khám đã thay đổi. Cần cập nhật Forecast trước khi đánh giá.")
    forecasts = db.query(ForecastResult).filter(
        current_forecast_rows(db),
        ForecastResult.forecast_period == forecast_period
    ).all()

    if not forecasts:
        raise HTTPException(
            status_code=404,
            detail=f"Không có kết quả dự báo cho tháng {forecast_period}."
        )

    # Lấy số ca thực tế từ predict_current cho tháng này (nếu đã import)
    actuals = db.query(
        MonthlyStatistic.disease_group,
        func.sum(MonthlyStatistic.case_count).label("actual_cases")
    ).filter(
        MonthlyStatistic.data_type == "predict_current",
        MonthlyStatistic.period == forecast_period
    ).group_by(
        MonthlyStatistic.disease_group
    ).all()

    actual_map = {r.disease_group: int(r.actual_cases) for r in actuals}

    if forecast_data_status(db) == "stale":
        raise HTTPException(409, "Dữ liệu lượt khám đã thay đổi. Cần cập nhật Forecast trước khi đánh giá.")
    if not actual_map:
        raise HTTPException(
            status_code=404,
            detail=f"Chưa có dữ liệu thực tế cho tháng {forecast_period}. "
                   "Hãy import predict_current chứa tháng này để so sánh."
        )

    # Gom predicted_cases theo disease_group (cộng tất cả age_group)
    predicted_map = {}
    for f in forecasts:
        if f.trend == "Không thể dự đoán":
            continue
        if f.disease_group not in predicted_map:
            predicted_map[f.disease_group] = 0
        predicted_map[f.disease_group] += f.predicted_cases

    # So sánh
    output = []
    total_predicted = 0
    total_actual = 0
    total_error = 0

    all_groups = set(predicted_map.keys()) | set(actual_map.keys())

    for dg in all_groups:
        predicted = predicted_map.get(dg, 0)
        actual = actual_map.get(dg, 0)
        error = abs(predicted - actual)
        accuracy = round((1 - error / actual) * 100, 1) if actual > 0 else None

        total_predicted += predicted
        total_actual += actual
        total_error += error

        output.append({
            "disease_group": dg,
            "predicted_cases": predicted,
            "actual_cases": actual,
            "error": error,
            "accuracy_percent": accuracy,
        })

    output.sort(key=lambda x: x["actual_cases"], reverse=True)

    overall_accuracy = round((1 - total_error / total_actual) * 100, 1) if total_actual > 0 else None

    return {
        "forecast_period": forecast_period,
        "overall": {
            "total_predicted": total_predicted,
            "total_actual": total_actual,
            "total_error": total_error,
            "overall_accuracy_percent": overall_accuracy,
        },
        "details": output,
    }
