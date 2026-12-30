"""Baseline DESIGN generator. Deployment executes the frozen SQL file, not create_all.

No connection or DDL executes on import. SQLite historical migrations stay immutable.
"""
import hashlib
from sqlalchemy import MetaData, Column, Unicode, Computed, ForeignKeyConstraint, Index
from sqlalchemy.dialects import mssql
from sqlalchemy.schema import CreateTable, CreateIndex, AddConstraint
from app.schema_registry import application_metadata
from app.storage_types import DateTime

VERSION = "graduation_mssql_v1"


def target_metadata():
    target = MetaData()
    for table in application_metadata().tables.values():
        if table.info.get("sqlserver_extension"):
            continue  # Explicit additive releases never rewrite the frozen baseline.
        table.to_metadata(target)
    # The frozen v1 DDL predates v026. Runtime ORM and snapshot transfers omit this field.
    target.tables["patient_records"].append_column(Column("date_of_birth", DateTime, nullable=True))
    for table in target.tables.values():
        if table.primary_key.name is None:
            table.primary_key.name = "pk_" + table.name
        for fk in table.foreign_key_constraints:
            # Retain all relationships, without cascades erasing history.
            fk.ondelete = "NO ACTION"
            for item in fk.elements:
                item.ondelete = "NO ACTION"
            if fk.name is None:
                label = "fk_" + table.name + "_" + "_".join(fk.column_keys)
                fk.name = label[:110] + "_" + hashlib.sha256(label.encode()).hexdigest()[:8]
    additions = [
        ("user_permissions", "user_id", "users.id"),
        ("user_profiles", "user_id", "users.id"),
        ("login_sessions", "user_id", "users.id"),
        ("area_districts", "province_code", "area_provinces.code"),
        ("area_wards", "district_code", "area_districts.code"),
        ("area_wards", "province_code", "area_provinces.code"),
    ]
    for child, field, parent in additions:
        target.tables[child].append_constraint(ForeignKeyConstraint(
            [field], [parent], name="fk_" + child + "_" + field, ondelete="NO ACTION"))
    topic = target.tables["medical_knowledge_topics"]
    for index in list(topic.indexes):
        if index.name == "uq_medical_topics_generic_selector":
            topic.indexes.remove(index)
    topic.append_column(Column("factor_value_key", Unicode(100),
        Computed("COALESCE(factor_value, N'')", persisted=True)))
    Index("uq_medical_topics_generic_selector", topic.c.disease_group_id,
        topic.c.factor_type, topic.c.factor_key, topic.c.factor_value_key, unique=True)
    for index in target.tables["auto_medical_knowledge_jobs"].indexes:
        if index.name == "uq_auto_mk_jobs_one_active_topic":
            index.dialect_options["mssql"]["where"] = index.dialect_options["sqlite"]["where"]
    for name, keys in [
        ("monthly_statistics", ["data_type", "period", "disease_group", "age_group"]),
        ("forecast_results", ["forecast_period", "disease_group", "age_group"]),
    ]:
        table = target.tables[name]
        Index("uq_" + name + "_snapshot", *(table.c[key] for key in keys), unique=True)
    return target


def render_baseline():
    dialect = mssql.dialect(deprecate_large_types=True)
    dialect.server_version_info = (17, 0)
    metadata = target_metadata()
    batches = ["-- Frozen Graduation SQL Server baseline: " + VERSION]
    for table in sorted(metadata.tables.values(), key=lambda x: x.name):
        statement = CreateTable(table, include_foreign_key_constraints=[])
        if table.name == "patient_records":
            columns = statement.columns
            birth_column = columns.pop()
            columns.insert(next(i for i, col in enumerate(columns) if col.element.name == "age"), birth_column)
        batches.append(str(statement.compile(dialect=dialect)))
    for table in sorted(metadata.tables.values(), key=lambda x: x.name):
        for fk in sorted(table.foreign_key_constraints, key=lambda x: str(x.name)):
            batches.append(str(AddConstraint(fk).compile(dialect=dialect)))
        for index in sorted(table.indexes, key=lambda x: str(x.name)):
            batches.append(str(CreateIndex(index).compile(dialect=dialect)))
    batches.append("CREATE TABLE schema_migrations (version_id VARCHAR(100) NOT NULL PRIMARY KEY, "
        "checksum_sha256 VARCHAR(64) NOT NULL, applied_at DATETIME2(6) NOT NULL DEFAULT SYSUTCDATETIME())")
    return "\nGO\n".join(batch.strip() for batch in batches) + "\n"
