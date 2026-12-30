"""Read-only deployment contract for SQL Server. No schema updates at startup."""
from sqlalchemy import text
from app.sqlserver_contract import VERSION, CHECKSUM, PATIENT_MONTH_AGE_VERSION, PATIENT_MONTH_AGE_CHECKSUM
from app.notification_models import (
    SCHEMA_VERSION, SCHEMA_CHECKSUM, PERMISSIONS_SCHEMA_VERSION, PERMISSIONS_SCHEMA_CHECKSUM,
)
from app.parent_display_models import V027_VERSION, V027_CHECKSUM
from app.data_lifecycle_models import V028_VERSION, V028_CHECKSUM


def require_snapshot_index(connection, table, name, keys, predicate=None):
    rows = connection.execute(text(
        "SELECT c.name,i.is_unique,i.is_disabled,i.filter_definition,ic.is_descending_key "
        "FROM sys.indexes i JOIN sys.index_columns ic ON i.object_id=ic.object_id AND i.index_id=ic.index_id "
        "JOIN sys.columns c ON c.object_id=ic.object_id AND c.column_id=ic.column_id "
        "WHERE i.object_id=OBJECT_ID(:table) AND i.name=:name AND ic.key_ordinal>0 ORDER BY ic.key_ordinal"
    ), {"table": "dbo." + table, "name": name}).all()
    if ([row[0] for row in rows] != keys or
            any(not row[1] or row[2] or row[4] for row in rows)):
        raise RuntimeError(f"Unexpected SQL Server snapshot index {name}")
    actual = rows[0][3]
    if actual is not None:
        actual = actual.translate(str.maketrans("", "", "[]() \t\r\n")).casefold()
    if actual != predicate:
        raise RuntimeError(f"Unexpected SQL Server snapshot index filter for {name}")


def require_v028_layout(connection):
    if (connection.scalar(text("SELECT COUNT(*) FROM sys.tables WHERE schema_id=SCHEMA_ID(N'dbo') "
                               "AND name IN (N'dataset_versions',N'forecast_runs',N'province_regions')")) != 3
            or connection.scalar(text("SELECT COL_LENGTH(N'dbo.forecast_results',N'forecast_run_id')")) != 8
            or connection.scalar(text("SELECT COL_LENGTH(N'dbo.province_regions',N'display_name')")) != 510
            or connection.scalar(text(
                "SELECT COUNT(*) FROM sys.columns WHERE object_id=OBJECT_ID(N'dbo.forecast_results') "
                "AND name=N'forecast_run_id' AND is_nullable=1 AND TYPE_NAME(user_type_id)=N'bigint'"
            )) != 1
            or connection.scalar(text(
                "SELECT COUNT(*) FROM sys.foreign_keys WHERE is_disabled=0 AND is_not_trusted=0 "
                "AND delete_referential_action=0 AND update_referential_action=0 "
                "AND name IN(N'fk_forecast_result_run',N'fk_forecast_run_dataset',N'fk_dataset_version_import',N'fk_province_region_province')"
            )) != 4
            or connection.scalar(text(
                "SELECT COUNT(*) FROM sys.check_constraints WHERE is_disabled=0 AND is_not_trusted=0 "
                "AND name IN(N'ck_dataset_version_shape',N'ck_forecast_run_shape',N'ck_province_region_shape')"
            )) != 3
            or connection.scalar(text("SELECT COUNT(*) FROM dbo.province_regions")) != 63
            or not connection.scalar(text("SELECT COUNT_BIG(*) FROM dbo.dataset_versions"))):
        raise RuntimeError("SQL Server v028 layout or initial catalogue is incomplete")
    # Validate the columns consumed by runtime even when the marker and
    # the table names exist. These projections perform no writes or row reads.
    connection.execute(text(
        "SELECT TOP (0) id,content_sha256,encounter_count,feature_rows,from_period,to_period,import_log_id,created_at "
        "FROM dbo.dataset_versions"
    ))
    connection.execute(text(
        "SELECT TOP (0) id,dataset_version_id,model_sha256,model_training_cutoff,last_completed_period,horizon,"
        "result_rows,created_at FROM dbo.forecast_runs"
    ))
    connection.execute(text(
        "SELECT TOP (0) province_code,display_name,region_code,region_name,aliases,display_order "
        "FROM dbo.province_regions"
    ))
    require_snapshot_index(connection, "monthly_statistics", "uq_monthly_statistics_snapshot",
                           ["data_type", "period", "disease_group", "age_group"])
    require_snapshot_index(connection, "forecast_results", "uq_forecast_results_snapshot",
                           ["forecast_period", "disease_group", "age_group"], "forecast_run_idisnull")
    require_snapshot_index(connection, "forecast_results", "uq_forecast_results_run_snapshot",
                           ["forecast_run_id", "forecast_period", "disease_group", "age_group"], "forecast_run_idisnotnull")


def require_sqlserver_schema(engine, *, require_v028=False):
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
        lifecycle = connection.scalar(text("SELECT checksum_sha256 FROM schema_migrations WHERE version_id=:version"),
                                      {"version": V028_VERSION})
        if require_v028 and lifecycle is None:
            raise RuntimeError("SQL Server migration v028 is required before starting Graduation")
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
            if lifecycle is not None:
                if lifecycle != V028_CHECKSUM:
                    raise RuntimeError("SQL Server v028 checksum does not match this release")
                require_v028_layout(connection)
                expected_tables += 3
            elif connection.scalar(text("SELECT COL_LENGTH(N'dbo.forecast_results',N'forecast_run_id')")) is not None:
                raise RuntimeError("SQL Server v028 column exists without its marker")
        elif lifecycle is not None:
            raise RuntimeError("SQL Server v028 marker is present without its v027 prerequisite")
        if connection.scalar(text(
    "SELECT COUNT(*) FROM sys.tables "
    "WHERE is_ms_shipped=0 "
    "AND NOT (schema_id=SCHEMA_ID(N'dbo') AND name=N'sysdiagrams')"
)) != expected_tables:
            raise RuntimeError("SQL Server table inventory does not match the baseline")
        return connection.scalar(text("SELECT DB_NAME()"))
