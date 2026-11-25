"""Read-only deployment contract for SQL Server. No schema updates at startup."""
from sqlalchemy import text
from app.sqlserver_contract import VERSION, CHECKSUM, PATIENT_MONTH_AGE_VERSION, PATIENT_MONTH_AGE_CHECKSUM
from app.notification_models import (
    SCHEMA_VERSION, SCHEMA_CHECKSUM, PERMISSIONS_SCHEMA_VERSION, PERMISSIONS_SCHEMA_CHECKSUM,
)
from app.parent_display_models import V027_VERSION, V027_CHECKSUM


def require_sqlserver_schema(engine):
    with engine.connect() as connection:
        row = connection.execute(text("SELECT checksum_sha256 FROM schema_migrations WHERE version_id=:version"),
            {"version": VERSION}).first()
        if not row or row[0] != CHECKSUM:
            raise RuntimeError("SQL Server baseline is missing or does not match this release")
        if connection.scalar(text("SELECT count(*) FROM schema_migrations WHERE version_id='graduation_sqlite_import_v1'")) != 1:
            raise RuntimeError("SQL Server snapshot import has not passed validation")
        if connection.scalar(text("SELECT count(*) FROM sys.foreign_keys WHERE is_disabled=1 OR is_not_trusted=1")):
            raise RuntimeError("SQL Server constraints are not fully trusted")
        if connection.scalar(text("SELECT count(*) FROM sys.check_constraints WHERE is_disabled=1 OR is_not_trusted=1")):
            raise RuntimeError("SQL Server check constraints are not fully trusted")
        extension = connection.scalar(text("SELECT checksum_sha256 FROM schema_migrations WHERE version_id=:version"),
                                      {"version": SCHEMA_VERSION})
        if extension is not None and extension != SCHEMA_CHECKSUM:
            raise RuntimeError("Notifications extension does not match this release")
        permissions = connection.scalar(text("SELECT checksum_sha256 FROM schema_migrations WHERE version_id=:version"),
                                        {"version": PERMISSIONS_SCHEMA_VERSION})
        if permissions is not None and (permissions != PERMISSIONS_SCHEMA_CHECKSUM or extension != SCHEMA_CHECKSUM):
            raise RuntimeError("Notifications permission extension does not match this release")
        expected_tables = 45 if extension == SCHEMA_CHECKSUM else 44
        patient_month_age = connection.scalar(text("SELECT checksum_sha256 FROM schema_migrations WHERE version_id=:version"),
                                             {"version": PATIENT_MONTH_AGE_VERSION})
        legacy_dob_column = connection.scalar(text("SELECT COL_LENGTH(N'dbo.patient_records', N'date_of_birth')"))
        if patient_month_age is None:
            if legacy_dob_column is None:
                raise RuntimeError("SQL Server patient schema change is missing its v026 marker")
        elif patient_month_age != PATIENT_MONTH_AGE_CHECKSUM or legacy_dob_column is not None:
            raise RuntimeError("SQL Server v026 marker or patient schema does not match this release")
        parent_display = connection.scalar(text("SELECT checksum_sha256 FROM schema_migrations WHERE version_id=:version"),
                                           {"version": V027_VERSION})
        if parent_display is not None:
            if (parent_display != V027_CHECKSUM or patient_month_age != PATIENT_MONTH_AGE_CHECKSUM
                    or permissions != PERMISSIONS_SCHEMA_CHECKSUM):
                raise RuntimeError("SQL Server v027 marker or prerequisites do not match this release")
            if connection.scalar(text("SELECT COUNT(*) FROM sys.tables WHERE schema_id=SCHEMA_ID(N'dbo') "
                                      "AND name IN (N'parent_display_settings',N'parent_disease_references')")) != 2:
                raise RuntimeError("SQL Server v027 tables are missing")
            expected_tables += 2
        if connection.scalar(text("SELECT count(*) FROM sys.tables WHERE is_ms_shipped=0")) != expected_tables:
            raise RuntimeError("SQL Server table inventory does not match the baseline")
        return connection.scalar(text("SELECT DB_NAME()"))
