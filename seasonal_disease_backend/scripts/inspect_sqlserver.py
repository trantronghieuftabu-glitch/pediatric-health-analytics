"""Read-only schema/count inventory; contains no patient/account row dump."""
import argparse
from collections import defaultdict
import json
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from sqlalchemy import inspect, text
from scripts.migrate_sqlserver import target_engine


def inventory(engine):
    inspector = inspect(engine)
    unique = defaultdict(list)
    checks = defaultdict(list)
    native_types = {}
    tables = {}
    with engine.connect() as connection:
        statistics = {name: connection.scalar(text(sql)) for name, sql in {
            "tables": "SELECT count(*) FROM sys.tables WHERE is_ms_shipped=0",
            "foreign_keys": "SELECT count(*) FROM sys.foreign_keys",
            "indexes": "SELECT count(*) FROM sys.indexes WHERE object_id IN (SELECT object_id FROM sys.tables WHERE is_ms_shipped=0) AND index_id>0",
            "primary_keys": "SELECT count(*) FROM sys.key_constraints WHERE type='PK'",
            "unique_constraints": "SELECT count(*) FROM sys.key_constraints WHERE type='UQ'",
            "check_constraints": "SELECT count(*) FROM sys.check_constraints",
            "untrusted_foreign_keys": "SELECT count(*) FROM sys.foreign_keys WHERE is_disabled=1 OR is_not_trusted=1",
            "untrusted_checks": "SELECT count(*) FROM sys.check_constraints WHERE is_disabled=1 OR is_not_trusted=1",
            "cascading_foreign_keys": "SELECT count(*) FROM sys.foreign_keys WHERE delete_referential_action<>0 OR update_referential_action<>0",
        }.items()}
        keys = defaultdict(list)
        for table, name, column, _order in connection.execute(text(
            "SELECT t.name,k.name,c.name,ic.key_ordinal FROM sys.key_constraints k "
            "JOIN sys.tables t ON t.object_id=k.parent_object_id "
            "JOIN sys.index_columns ic ON ic.object_id=t.object_id AND ic.index_id=k.unique_index_id "
            "JOIN sys.columns c ON c.object_id=ic.object_id AND c.column_id=ic.column_id "
            "WHERE k.type='UQ' ORDER BY t.name,k.name,ic.key_ordinal")):
            keys[(table, name)].append(column)
        for (table, name), columns in keys.items():
            unique[table].append({"name": name, "column_names": columns})
        for table, name, definition in connection.execute(text(
            "SELECT OBJECT_NAME(parent_object_id),name,definition FROM sys.check_constraints")):
            checks[table].append({"name": name, "definition": definition})
        for table, column, kind, length, precision, scale in connection.execute(text(
            "SELECT t.name,c.name,ty.name,c.max_length,c.precision,c.scale FROM sys.columns c "
            "JOIN sys.tables t ON t.object_id=c.object_id JOIN sys.types ty ON ty.user_type_id=c.user_type_id "
            "WHERE t.is_ms_shipped=0")):
            if kind in {"nvarchar", "nchar", "varchar", "char", "varbinary"}:
                suffix = "MAX" if length == -1 else str(length // 2 if kind.startswith('n') else length)
                kind += "(" + suffix + ")"
            elif kind in {"datetime2", "datetimeoffset", "time"}:
                kind += "(" + str(scale) + ")"
            elif kind in {"decimal", "numeric"}:
                kind += f"({precision},{scale})"
            native_types[(table, column)] = kind.upper()
        for name in inspector.get_table_names():
            if not name.replace('_', '').isalnum():
                raise RuntimeError("Unexpected table identifier")
            tables[name] = {
                "rows": connection.scalar(text(f"SELECT count(*) FROM [{name}]")),
                "columns": [{**column, "type": native_types[(name, column['name'])]} for column in inspector.get_columns(name)],
                "pk": inspector.get_pk_constraint(name), "fks": inspector.get_foreign_keys(name),
                "unique": unique[name], "indexes": inspector.get_indexes(name), "checks": checks[name],
            }
        return {"database": connection.scalar(text("SELECT DB_NAME()")),
            "server_version": connection.scalar(text("SELECT CAST(SERVERPROPERTY('ProductVersion') AS NVARCHAR(100))")),
            "database_collation": connection.scalar(text("SELECT CAST(DATABASEPROPERTYEX(DB_NAME(),'Collation') AS NVARCHAR(100))")),
            "statistics": statistics, "tables": tables}


if __name__ == "__main__":
    parser = argparse.ArgumentParser()
    parser.add_argument("--database", required=True)
    parser.add_argument("--output", required=True, type=Path)
    args = parser.parse_args()
    if args.output.exists():
        raise RuntimeError("Evidence must be a new file")
    engine = target_engine(args.database)
    try:
        result = inventory(engine)
        args.output.write_text(json.dumps(result, ensure_ascii=False, indent=2, default=str), encoding="utf8")
        print(json.dumps(result['statistics'], indent=2))
    finally:
        engine.dispose()
