"""Serialize snapshot writers and identify whether saved forecasts are current."""
from contextlib import contextmanager
from datetime import datetime
from threading import Lock

from sqlalchemy import BigInteger, column, func, literal_column, or_, select, table, text

from app.data_lifecycle_models import DatasetVersion, ForecastRun, V028_CHECKSUM, V028_VERSION
from app.models import ForecastResult, ImportLog


class DatasetBusy(RuntimeError):
    pass


_local_lock = Lock()
verified_results = table("forecast_results", *(column(c.name, c.type) for c in ForecastResult.__table__.columns),
                         column("forecast_run_id", BigInteger))
result_run_id = literal_column("forecast_results.forecast_run_id", BigInteger)


def acquire_dataset_lock(connection):
    result = connection.execute(text(
        "DECLARE @had_nocount int = @@OPTIONS & 512; "
        "SET NOCOUNT ON; IF @@TRANCOUNT=0 BEGIN TRANSACTION; "
        "DECLARE @result int; EXEC @result=sys.sp_getapplock "
        "@Resource=N'graduation:dataset-operation', @LockMode=N'Exclusive', "
        "@LockOwner=N'Transaction', @LockTimeout=0; "
        "IF @had_nocount=0 SET NOCOUNT OFF; SELECT @result;"
    )).scalar_one()
    if result in (-1, -2, -3):
        raise DatasetBusy
    if result < 0:
        raise RuntimeError("Unable to acquire database operation lock")


@contextmanager
def dataset_operation(db):
    """Hold the database-wide operation lock across commits and file publication."""
    bind = db.get_bind()
    if bind.dialect.name != "mssql":
        if not _local_lock.acquire(blocking=False):
            raise DatasetBusy
        try:
            yield
        finally:
            _local_lock.release()
        return
    engine = bind.engine
    with engine.connect() as lock_connection:
        try:
            acquire_dataset_lock(lock_connection)
            yield
        finally:
            lock_connection.rollback()


def database_utcnow(db):
    if db.get_bind().dialect.name == "mssql":
        return db.scalar(text("SELECT CAST(SYSUTCDATETIME() AS datetime2(6))"))
    return datetime.utcnow()


def latest_visit_import(db):
    return db.scalars(select(ImportLog).where(ImportLog.data_type == "predict_current")
                      .order_by(ImportLog.id.desc()).limit(1)).first()


def lifecycle_enabled(db):
    if db.get_bind().dialect.name != "mssql":
        return False
    marker = db.scalar(text("SELECT checksum_sha256 FROM dbo.schema_migrations WHERE version_id=:version"),
                       {"version": V028_VERSION})
    if marker is not None and marker != V028_CHECKSUM:
        raise RuntimeError("Unexpected v028 migration checksum")
    return marker is not None


def latest_dataset_version():
    return select(func.max(DatasetVersion.id)).scalar_subquery()


def latest_forecast_run():
    return select(func.max(ForecastRun.id)).scalar_subquery()


def current_forecast_rows(db=None):
    if db is not None and lifecycle_enabled(db):
        active_run = select(ForecastRun.id).where(
            ForecastRun.dataset_version_id == latest_dataset_version(),
            ForecastRun.id == latest_forecast_run(),
        ).scalar_subquery()
        return result_run_id == active_run
    cutoff = (select(ImportLog.created_at).where(ImportLog.data_type == "predict_current")
              .order_by(ImportLog.id.desc()).limit(1).scalar_subquery())
    return or_(cutoff.is_(None), ForecastResult.created_at > cutoff)


def forecast_data_status(db):
    """Age saved results against the last successful visit replacement, including legacy results."""
    if lifecycle_enabled(db):
        version = db.scalar(select(latest_dataset_version()))
        run_version = db.scalar(select(ForecastRun.dataset_version_id).where(ForecastRun.id == latest_forecast_run()))
        if run_version is None:
            legacy = db.scalar(select(ForecastResult.id).where(result_run_id.is_(None)).limit(1))
            return "unverified" if legacy is not None else "empty"
        return "current" if run_version == version else "stale"
    imported = latest_visit_import(db)
    oldest = db.scalar(select(func.min(ForecastResult.created_at)))
    if oldest is None:
        return "empty"
    if imported is None:
        # Legacy fixtures and deployments can have saved forecasts but no import log.
        return "unverified"
    return "stale" if oldest <= imported.created_at else "current"
