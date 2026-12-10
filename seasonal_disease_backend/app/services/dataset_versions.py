"""Checksum the effective Extra Trees input. No workbook or encounter copy is retained."""
from hashlib import sha256
import json

from sqlalchemy import func, select

from app.data_lifecycle_models import DatasetVersion, ForecastRun
from app.models import ForecastResult, PatientRecord
from app.services.dataset_lifecycle import database_utcnow, latest_dataset_version, latest_visit_import, verified_results


def feature_checksum(monthly):
    fields = ["period", "year", "month", "season", "disease_group", "age_group", "case_count"]
    digest = sha256(b"graduation:extra-trees:monthly-input:v1\n")
    if not monthly.empty:
        ordered = monthly.loc[:, fields].sort_values(fields)
        for period, year, month, season, group, age, count in ordered.itertuples(index=False, name=None):
            row = [str(period), int(year), int(month), str(season), str(group), str(age), int(count)]
            digest.update(json.dumps(row, ensure_ascii=False, separators=(",", ":")).encode("utf-8") + b"\n")
    return digest.hexdigest()


def active_dataset(db):
    return db.scalars(select(DatasetVersion).where(DatasetVersion.id == latest_dataset_version())).first()


def record_dataset_version(db, *, initial=False):
    from app.services.forecast_service import get_monthly_stats_df

    monthly = get_monthly_stats_df(db, "predict_current")
    digest = feature_checksum(monthly)
    current = active_dataset(db)
    if current is not None and current.content_sha256 == digest:
        return current
    count, first, last = db.execute(select(func.count_big(PatientRecord.id), func.min(PatientRecord.period), func.max(PatientRecord.period))
                                    .where(PatientRecord.data_type == "predict_current")).one()
    imported = None if initial else latest_visit_import(db)
    version = DatasetVersion(content_sha256=digest, encounter_count=count, feature_rows=len(monthly),
                             from_period=first, to_period=last, import_log_id=imported.id if imported else None,
                             created_at=database_utcnow(db))
    db.add(version)
    db.flush()
    return version


def require_current_dataset(db, monthly):
    return require_dataset_checksum(db, feature_checksum(monthly))


def require_dataset_checksum(db, checksum):
    version = active_dataset(db)
    if version is None or version.content_sha256 != checksum:
        raise ValueError("Dữ liệu đầu vào Forecast chưa khớp với phiên bản đã đăng ký. Cần kiểm tra dữ liệu trước khi chạy lại.")
    return version.id


def store_forecast_run(db, version_id, model_metadata, last_period, horizon, results, generated_at):
    run = ForecastRun(dataset_version_id=version_id, model_sha256=model_metadata["artifact_sha256"],
                      model_training_cutoff=model_metadata["training_cutoff"], last_completed_period=last_period,
                      horizon=horizon, result_rows=len(results), created_at=generated_at)
    db.add(run)
    db.flush()

    fields = [c.name for c in ForecastResult.__table__.columns if c.name not in {"id", "created_at"}]
    db.execute(verified_results.insert(), [
        {**{field: getattr(result, field) for field in fields}, "created_at": generated_at, "forecast_run_id": run.id}
        for result in results
    ])
    retained = select(ForecastRun.id).order_by(ForecastRun.id.desc()).limit(2)
    run_column = verified_results.c.forecast_run_id
    db.execute(verified_results.delete().where(run_column.is_not(None), run_column.not_in(retained)))
    return run.id
