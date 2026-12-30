"""Explicit new-database deployment and lossless SQLite snapshot transfer.

Never opens the source writable, drops a database or replaces existing target data.
"""
import argparse
from datetime import datetime
import hashlib
import json
from pathlib import Path
import re
import sqlite3
import sys

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from sqlalchemy import create_engine, text, Boolean, DateTime, Float, Integer, JSON
from sqlalchemy.engine import URL
from app.schema_registry import application_metadata
from migrations.sqlserver_baseline import VERSION

BASELINE = ROOT / "migrations/sqlserver_baseline_v1.sql"


def database_url(name):
    if not re.fullmatch(r"[A-Za-z][A-Za-z0-9_]{0,95}", name):
        raise ValueError("Invalid dedicated database name")
    connect = ("DRIVER={ODBC Driver 18 for SQL Server};SERVER=.\\SQLEXPRESS;DATABASE=" + name +
        ";Trusted_Connection=yes;Encrypt=yes;TrustServerCertificate=yes;APP=GraduationLocalMigration")
    return URL.create("mssql+pyodbc", query={"odbc_connect": connect})


def target_engine(name):
    return create_engine(database_url(name), hide_parameters=True, pool_pre_ping=True)


def create_database(name):
    database_url(name)
    admin = create_engine(database_url("master"), isolation_level="AUTOCOMMIT", hide_parameters=True)
    try:
        with admin.connect() as connection:
            if connection.scalar(text("SELECT DB_ID(:name)"), {"name": name}) is not None:
                raise RuntimeError("Target already exists; refusing to overwrite")
            connection.exec_driver_sql(f"CREATE DATABASE [{name}] COLLATE Latin1_General_100_BIN2")
    finally:
        admin.dispose()


def apply_baseline(engine):
    script = BASELINE.read_text(encoding="utf8")
    checksum = hashlib.sha256(BASELINE.read_bytes()).hexdigest()
    with engine.begin() as connection:
        if connection.scalar(text("SELECT count(*) FROM sys.tables WHERE is_ms_shipped=0")):
            raise RuntimeError("Baseline requires a verified empty database")
        for batch in re.split(r"(?m)^GO\s*$", script):
            if batch.strip():
                connection.exec_driver_sql(batch)
        connection.execute(text("INSERT INTO schema_migrations(version_id,checksum_sha256) VALUES (:v,:h)"),
            {"v": VERSION, "h": checksum})


def normalized(value, column):
    if value is None:
        return None
    if isinstance(column.type, DateTime):
        return (value if isinstance(value, datetime) else datetime.fromisoformat(value)).isoformat(timespec="microseconds")
    if isinstance(column.type, Boolean):
        return bool(value)
    if isinstance(column.type, JSON):
        return {"json": json.loads(value) if isinstance(value, str) else value}
    if isinstance(column.type, Integer):
        return int(value)
    if isinstance(column.type, Float):
        return float(value)
    return value


def row_digest(rows, columns):
    digest = hashlib.sha256()
    count = 0
    for row in rows:
        values = [normalized(value, column) for value, column in zip(row, columns)]
        digest.update(json.dumps(values, ensure_ascii=False, sort_keys=True, separators=(",", ":")).encode("utf8"))
        digest.update(b"\n")
        count += 1
    return count, digest.hexdigest()


def transfer(snapshot, engine, *, resume=False):
    """Raw typed binding keeps JSON text, hashes, IDs and timestamps intact."""
    import pyodbc
    source = sqlite3.connect(Path(snapshot).resolve().as_uri() + "?mode=ro", uri=True)
    source.execute("PRAGMA query_only=ON")
    if source.execute("PRAGMA integrity_check").fetchall() != [("ok",)] or source.execute("PRAGMA foreign_key_check").fetchall():
        raise RuntimeError("Source snapshot integrity/FK failed")
    names = [name for name, in source.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name")]
    metadata = application_metadata()
    completed = set()
    with engine.connect() as connection:
        for name in metadata.tables:
            if connection.scalar(text(f"SELECT count(*) FROM [{name}]")):
                if not resume or name not in names:
                    raise RuntimeError("Transfer requires empty business tables")
                table = metadata.tables[name]
                columns = list(table.columns)
                fields = ','.join('"' + col.name + '"' for col in columns)
                order = ','.join('"' + col.name + '"' for col in table.primary_key)
                expected = row_digest(source.execute(f'SELECT {fields} FROM "{name}" ORDER BY {order}'), columns)
                actual = row_digest(connection.exec_driver_sql(f'SELECT {fields} FROM [{name}] ORDER BY {order}'), columns)
                if expected != actual:
                    raise RuntimeError("Resume refuses to overwrite a nonmatching table")
                completed.add(name)
    raw = engine.raw_connection()
    try:
        cursor = raw.cursor()
        fks = cursor.execute("SELECT OBJECT_NAME(parent_object_id),name FROM sys.foreign_keys").fetchall()
        for table, name in fks:
            cursor.execute(f"ALTER TABLE [{table}] NOCHECK CONSTRAINT [{name}]")
        raw.commit()
        for name in names:
            if name in completed:
                continue
            cursor.close()
            cursor = raw.cursor()
            table = metadata.tables[name]
            columns = list(table.columns)
            fields = ",".join("[" + col.name + "]" for col in columns)
            sqlite_fields = ",".join('"' + col.name + '"' for col in columns)
            read = source.execute(f'SELECT {sqlite_fields} FROM "{name}"')
            identity = cursor.execute("SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS WHERE TABLE_NAME=? AND COLUMNPROPERTY(OBJECT_ID(TABLE_NAME),COLUMN_NAME,'IsIdentity')=1", name).fetchone()
            if identity:
                cursor.execute(f"SET IDENTITY_INSERT [{name}] ON")
            try:
                while batch := read.fetchmany(500):
                    values = [[datetime.fromisoformat(value) if value is not None and isinstance(column.type, DateTime) and isinstance(value, str) else value
                        for value, column in zip(row, columns)] for row in batch]
                    sizes = []
                    for index, column in enumerate(columns):
                        if isinstance(column.type, Boolean): sizes.append((pyodbc.SQL_BIT, 0, 0))
                        elif isinstance(column.type, Integer): sizes.append((pyodbc.SQL_INTEGER, 0, 0))
                        elif isinstance(column.type, Float): sizes.append((pyodbc.SQL_DOUBLE, 0, 0))
                        elif isinstance(column.type, DateTime): sizes.append((pyodbc.SQL_TYPE_TIMESTAMP, 26, 6))
                        else:
                            maximum = max((len(str(row[index]).encode('utf-16-le')) // 2 for row in values if row[index] is not None), default=1)
                            sizes.append((pyodbc.SQL_WVARCHAR, max(1, maximum), 0))
                    cursor.fast_executemany = True
                    cursor.setinputsizes(sizes)
                    cursor.executemany(f"INSERT INTO [{name}] ({fields}) VALUES ({','.join('?' for _ in columns)})", values)
                cursor.fast_executemany = False
                cursor.setinputsizes([])
                if identity:
                    maximum = cursor.execute(f"SELECT MAX([{identity[0]}]) FROM [{name}]").fetchone()[0]
                    if maximum is not None:
                        cursor.execute(f"DBCC CHECKIDENT ('{name}', RESEED, {int(maximum)}) WITH NO_INFOMSGS")
            finally:
                if identity:
                    cursor.execute(f"SET IDENTITY_INSERT [{name}] OFF")
            raw.commit()
        for table, name in fks:
            cursor.execute(f"ALTER TABLE [{table}] WITH CHECK CHECK CONSTRAINT [{name}]")
        cursor.execute("INSERT INTO bibliography_settings(id,paused,version,updated_at) VALUES (1,0,1,SYSUTCDATETIME())")
        raw.commit()
    except Exception:
        raw.rollback()
        raise
    finally:
        raw.close()
        source.close()
    report = validate(snapshot, engine)
    if not report['passed']:
        raise RuntimeError("Transfer fingerprints differ; cutover forbidden")
    with engine.begin() as connection:
        connection.execute(text("INSERT INTO schema_migrations(version_id,checksum_sha256) VALUES ('graduation_sqlite_import_v1',:h)"),
            {"h": hashlib.sha256(Path(snapshot).read_bytes()).hexdigest()})
    return report


def validate(snapshot, engine):
    source = sqlite3.connect(Path(snapshot).resolve().as_uri() + "?mode=ro", uri=True)
    results = {}
    try:
        with engine.connect() as destination:
            for name, in source.execute("SELECT name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%' ORDER BY name"):
                table = application_metadata().tables[name]
                columns = list(table.columns)
                order = ",".join('"' + col.name + '"' for col in table.primary_key)
                fields = ",".join('"' + col.name + '"' for col in columns)
                expected = row_digest(source.execute(f'SELECT {fields} FROM "{name}" ORDER BY {order}'), columns)
                # SQL Server BIN2 ordering differs for numeric-looking string keys;
                # both engines still agree on current canonical ASCII PK values.
                actual = row_digest(destination.exec_driver_sql(f'SELECT {fields} FROM [{name}] ORDER BY {order}'), columns)
                results[name] = {"rows": expected[0], "target_rows": actual[0], "fingerprint": expected[1], "target_fingerprint": actual[1], "equal": expected == actual}
            untrusted = destination.scalar(text("SELECT count(*) FROM sys.foreign_keys WHERE is_disabled=1 OR is_not_trusted=1"))
            check_result = destination.exec_driver_sql("DBCC CHECKCONSTRAINTS WITH ALL_CONSTRAINTS")
            checks = check_result.fetchall() if check_result.returns_rows else []
        return {"tables": results, "foreign_keys_trusted": untrusted == 0, "check_violations": len(checks),
            "passed": all(row['equal'] for row in results.values()) and untrusted == 0 and not checks}
    finally:
        source.close()


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--database", required=True)
    parser.add_argument("--snapshot", type=Path, required=True)
    parser.add_argument("--evidence", type=Path, required=True)
    parser.add_argument("--verify-only", action="store_true")
    parser.add_argument("--finalize-new-target", action="store_true",
        help="Validate the fully copied task-owned target before recording completion")
    parser.add_argument("--resume-new-target", action="store_true",
        help="Only for this task's newly created partial target; verifies every existing row before skipping")
    args = parser.parse_args()
    if not args.snapshot.is_file() or args.evidence.exists():
        raise RuntimeError("Existing snapshot and a NEW evidence filename are required")
    engine = target_engine(args.database)
    try:
        if args.verify_only or args.finalize_new_target:
            report = validate(args.snapshot, engine)
            if args.finalize_new_target:
                if not report['passed']:
                    raise RuntimeError("Cannot finalize a nonmatching target")
                with engine.begin() as connection:
                    expected = hashlib.sha256(BASELINE.read_bytes()).hexdigest()
                    if connection.scalar(text("SELECT checksum_sha256 FROM schema_migrations WHERE version_id=:v"), {"v": VERSION}) != expected:
                        raise RuntimeError("Finalize baseline mismatch")
                    if connection.scalar(text("SELECT count(*) FROM schema_migrations WHERE version_id='graduation_sqlite_import_v1'")):
                        raise RuntimeError("Target is already finalized; use verify-only")
                    connection.execute(text("INSERT INTO schema_migrations(version_id,checksum_sha256) VALUES ('graduation_sqlite_import_v1',:h)"),
                        {"h": hashlib.sha256(args.snapshot.read_bytes()).hexdigest()})
        else:
            if not args.resume_new_target:
                create_database(args.database)
                apply_baseline(engine)
            else:
                with engine.connect() as connection:
                    actual = connection.scalar(text("SELECT checksum_sha256 FROM schema_migrations WHERE version_id=:v"), {"v": VERSION})
                    if actual != hashlib.sha256(BASELINE.read_bytes()).hexdigest():
                        raise RuntimeError("Resume baseline mismatch")
            report = transfer(args.snapshot, engine, resume=args.resume_new_target)
        args.evidence.write_text(json.dumps(report, ensure_ascii=False, indent=2), encoding="utf8")
        print("Validation:", "PASS" if report['passed'] else "FAIL", "; tables:", len(report['tables']))
    finally:
        engine.dispose()


if __name__ == "__main__":
    main()
