"""Apply or verify Graduation v028 on an explicit local SQL Server database."""
import argparse
from hashlib import sha256
import json
from pathlib import Path
import re
import sys

from sqlalchemy import text
from sqlalchemy.orm import Session

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from app.data_lifecycle_models import V028_CHECKSUM, V028_VERSION
from app.parent_display_models import V027_VERSION
from app.schema_readiness import require_snapshot_index, require_sqlserver_schema, require_v028_layout
from app.services.dataset_lifecycle import acquire_dataset_lock
from app.services.dataset_versions import record_dataset_version
from app.services.province_catalog import replace_province_catalog, validate_province_catalog
from scripts.migrate_sqlserver import target_engine

DDL = ROOT / "migrations" / "v028_data_lifecycle.sql"
QA_PREFIX = "Graduation_PediatricHealth_Verification_"
PRODUCTION_DATABASE = "Graduation_PediatricHealth"


def allowed_target(database, approved_production):
    return database == PRODUCTION_DATABASE if approved_production else database.startswith(QA_PREFIX)


def business_counts(conn):
    return tuple(conn.execute(text(
        "SELECT (SELECT COUNT_BIG(*) FROM dbo.patient_records),"
        "(SELECT COUNT_BIG(*) FROM dbo.monthly_statistics),"
        "(SELECT COUNT_BIG(*) FROM dbo.forecast_results)"
    )).one())


def apply_v028(engine, database, province_rows, *, approved_production=False, verify_only=False):
    if not allowed_target(database, approved_production):
        raise ValueError("Use a Graduation verification database or explicitly authorize the production target")
    script = DDL.read_text(encoding="utf-8")
    if sha256(script.encode("utf-8")).hexdigest() != V028_CHECKSUM:
        raise RuntimeError("v028 migration checksum does not match")
    if engine.dialect.name != "mssql" or require_sqlserver_schema(engine) != database:
        raise RuntimeError("Unexpected database or readiness failure")
    with engine.begin() as conn:
        if conn.scalar(text("SELECT DB_NAME()")) != database:
            raise RuntimeError("Unexpected database")
        if not verify_only:
            if approved_production:
                access, updateability = conn.execute(text(
                    "SELECT CONVERT(nvarchar(60), DATABASEPROPERTYEX(DB_NAME(), 'UserAccess')), "
                    "CONVERT(nvarchar(60), DATABASEPROPERTYEX(DB_NAME(), 'Updateability'))"
                )).one()
                if (access, updateability) != ("SINGLE_USER", "READ_WRITE"):
                    raise RuntimeError("Production migration requires exclusive maintenance access")
            acquire_dataset_lock(conn)
        marker = conn.scalar(text("SELECT checksum_sha256 FROM dbo.schema_migrations WHERE version_id=:v"),
                             {"v": V028_VERSION})
        if marker is not None:
            if marker != V028_CHECKSUM:
                raise RuntimeError("Unexpected v028 marker")
            require_v028_layout(conn)
            return False
        if verify_only:
            raise RuntimeError("v028 is not installed")
        if (not conn.scalar(text("SELECT COUNT(*) FROM dbo.schema_migrations WHERE version_id=:v"),
                            {"v": V027_VERSION})
                or conn.scalar(text("SELECT COUNT(*) FROM sys.tables WHERE is_ms_shipped=0")) != 47
                or conn.scalar(text("SELECT COL_LENGTH(N'dbo.forecast_results',N'forecast_run_id')")) is not None):
            raise RuntimeError("Expected a complete SQL Server schema through v027")
        require_snapshot_index(conn, "monthly_statistics", "uq_monthly_statistics_snapshot",
                               ["data_type", "period", "disease_group", "age_group"])
        require_snapshot_index(conn, "forecast_results", "uq_forecast_results_snapshot",
                               ["forecast_period", "disease_group", "age_group"])
        before = business_counts(conn)
        # Pass through the same SQLAlchemy transaction. Session.commit() cannot commit the outer DDL.
        with Session(bind=conn, join_transaction_mode="rollback_only") as db:
            validate_province_catalog(db, province_rows)
            for batch in re.split(r"(?m)^GO\s*$", script):
                if batch.strip():
                    conn.exec_driver_sql(batch)
            replace_province_catalog(db, province_rows)
            record_dataset_version(db, initial=True)
            db.commit()
        if (business_counts(conn) != before
                or conn.scalar(text("SELECT COUNT_BIG(*) FROM dbo.forecast_results WHERE forecast_run_id IS NOT NULL"))):
            raise RuntimeError("Unexpected change to existing encounters, aggregates or Forecast data")
        if conn.scalar(text("SELECT COUNT(*) FROM sys.tables WHERE is_ms_shipped=0")) != 50:
            raise RuntimeError("Unexpected v028 table count")
        require_v028_layout(conn)
        conn.execute(text("INSERT INTO dbo.schema_migrations (version_id,checksum_sha256) VALUES (:v,:h)"),
                     {"v": V028_VERSION, "h": V028_CHECKSUM})
    if require_sqlserver_schema(engine) != database:
        raise RuntimeError("Post-migration readiness check failed")
    return True


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--database", required=True, help="Dedicated QA or explicitly authorized production database")
    parser.add_argument("--approved-production", action="store_true", help="Allow exactly the local Graduation production database")
    parser.add_argument("--verify-only", action="store_true", help="Verify the installed migration without applying it")
    parser.add_argument("--province-json", type=Path, help="Approved file with the existing 63 provinces")
    args = parser.parse_args()
    if not allowed_target(args.database, args.approved_production):
        parser.error("database does not match the selected deployment target")
    if not args.verify_only and args.province_json is None:
        parser.error("--province-json is required when applying v028")
    provinces = None
    if args.province_json is not None:
        with args.province_json.open(encoding="utf-8-sig") as file:
            provinces = json.load(file)
    engine = target_engine(args.database)
    try:
        applied = apply_v028(engine, args.database, provinces, approved_production=args.approved_production,
                             verify_only=args.verify_only)
        print("v028 applied and verified" if applied else "v028 already applied and verified")
    finally:
        engine.dispose()


if __name__ == "__main__":
    main()
