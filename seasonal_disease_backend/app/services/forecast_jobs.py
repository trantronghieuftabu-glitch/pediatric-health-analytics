"""Local Forecast worker and restart recovery without a SQL schema change."""
from concurrent.futures import Future
from hashlib import sha256
import json
import logging
from pathlib import Path
from threading import Lock, Thread
from uuid import uuid4
from weakref import WeakKeyDictionary

from sqlalchemy.orm import Session

from app.data_lifecycle_models import ForecastRun
from app.services.dataset_lifecycle import DatasetBusy, dataset_operation, lifecycle_enabled
from app.services.notification_service import notify_completed, write_forecast_notification

logger = logging.getLogger(__name__)
JOB_DIRECTORY = Path(__file__).resolve().parents[2] / "uploads" / "forecast_jobs"
_journal_lock = Lock()
_sqlite_jobs = WeakKeyDictionary()


def _job_path(engine):
    namespace = sha256(engine.url.render_as_string(hide_password=True).encode()).hexdigest()
    return JOB_DIRECTORY / (namespace + ".json")


def _read_job(engine):
    with _journal_lock:
        if engine.dialect.name != "mssql":
            return _sqlite_jobs.get(engine)
        try:
            return json.loads(_job_path(engine).read_text(encoding="utf-8"))
        except FileNotFoundError:
            return None


def _save_job(engine, job):
    with _journal_lock:
        if engine.dialect.name != "mssql":
            _sqlite_jobs[engine] = job
            return
        path = _job_path(engine)
        path.parent.mkdir(parents=True, exist_ok=True)
        # Replace atomically so a killed worker cannot leave a partial status.
        pending = path.with_name(f"{path.stem}.{uuid4().hex}.tmp")
        try:
            pending.write_text(json.dumps(job), encoding="utf-8")
            pending.replace(path)
        finally:
            pending.unlink(missing_ok=True)


def _public_status(job, user_id):
    if job is None:
        return {"status": "idle"}
    return {"id": job["id"], "status": job["status"], "owned": job["actor_id"] == user_id}


def _recover_job(db, job):
    # The caller owns the same application lock as the worker. A running
    # record under this lock is abandoned. A committed run ID proves success
    # even if the worker stopped just after committing its transaction.
    if job is not None and job["status"] == "running":
        run_id = job.get("run_id")
        committed = run_id is not None and db.get(ForecastRun, run_id) is not None
        job = {**job, "status": "completed" if committed else "failed"}
        _save_job(db.get_bind(), job)
    return job


def forecast_job_status(db, user_id):
    engine = db.get_bind().engine
    job = _read_job(engine)
    if job is not None and job["status"] == "running":
        try:
            with dataset_operation(db):
                job = _recover_job(db, _read_job(engine))
        except DatasetBusy:
            job = _read_job(engine)
    return _public_status(job, user_id)


def submit_forecast(engine, actor_id, period, horizon, run_forecast):
    accepted = Future()

    def execute():
        try:
            with Session(engine, autoflush=False) as db, dataset_operation(db):
                _recover_job(db, _read_job(engine))
                versioned = lifecycle_enabled(db)
                job = {"id": uuid4().hex, "actor_id": actor_id, "status": "running"}
                _save_job(engine, job)
                accepted.set_result(_public_status(job, actor_id))

                def before_commit(tx, run_id):
                    write_forecast_notification(tx, actor_id, f"forecast:{run_id}")
                    _save_job(engine, {**job, "run_id": run_id})

                try:
                    options = {"before_commit": before_commit, "isolated_compute": True} if versioned else {}
                    run_forecast(db=db, last_completed_period=period, forecast_horizon=horizon, **options)
                except Exception:
                    db.rollback()
                    logger.warning("Forecast job could not finish.")
                    _recover_job(db, _read_job(engine))
                else:
                    if not versioned:
                        notify_completed(engine, actor_id, "forecast", "forecast:" + job["id"])
                    _save_job(engine, {**job, "status": "completed"})
        except Exception as error:
            if not accepted.done():
                accepted.set_exception(error)
            else:
                # SQL and session contexts have unwound. Status can recover
                # the accepted record by inspecting the committed run.
                logger.error("Forecast job status could not be finalized.")

    Thread(target=execute, name="graduation-forecast", daemon=True).start()
    return accepted.result()
