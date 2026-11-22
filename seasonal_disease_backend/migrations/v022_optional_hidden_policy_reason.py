"""Allow NULL reasons for hidden Count policies/events, preserving all old rows.

Explicit maintenance migration for SQLite; deliberately NOT registered in the
application startup. Apply only after a separately approved backup/rehearsal.
Foreign-key enforcement is never disabled. SQLite DDL/copies are transactional.
"""
import re

from sqlalchemy import Connection, Engine


POLICY = "weather_ai_parent_disease_policies"
HISTORY = "weather_ai_parent_disease_policy_events"
TABLES = (POLICY, HISTORY)
REQUIRED = {
    POLICY: ("ck_weather_parent_policy_reason_when_enabled", "enabled"),
    HISTORY: ("ck_weather_parent_event_reason_when_enabled", "new_enabled"),
}


def _healthy(connection):
    if connection.exec_driver_sql("PRAGMA integrity_check").all() != [("ok",)]:
        raise RuntimeError("v022: database integrity check failed")
    if connection.exec_driver_sql("PRAGMA foreign_key_check").all():
        raise RuntimeError("v022: foreign-key violations; no migration permitted")


def _token(name):
    return rf'(?:"{name}"|\[{name}\]|`{name}`|{name})'


def _copy_ddl(ddl, table):
    temporary = "_v022_" + table
    sql, count = re.subn(r"^CREATE\s+TABLE\s+" + _token(table),
        f'CREATE TABLE "{temporary}"', ddl, count=1, flags=re.I)
    if count != 1:
        raise RuntimeError("v022: unsupported table declaration")
    sql, count = re.subn(r'(?im)^(\s*' + _token("reason") +
        r'\s+(?:N?VARCHAR|TEXT)(?:\(1000\))?)\s+NOT\s+NULL(?=\s*[,\n])', r"\1", sql, count=1)
    if count != 1:
        raise RuntimeError("v022: unsupported reason column; manual schema audit required")
    if table == HISTORY:
        sql, count = re.subn(r"(\bREFERENCES\s+)" + _token(POLICY) + r"(?=\s|\()",
            rf'\1"_v022_{POLICY}"', sql, flags=re.I)
        if count != 1:
            raise RuntimeError("v022: unexpected history foreign key")
    name, enabled = REQUIRED[table]
    end = sql.rfind(")")
    return sql[:end] + f',\n CONSTRAINT "{name}" CHECK ({enabled} = 0 OR reason IS NOT NULL)\n' + sql[end:]


def _apply(connection):
    if connection.dialect.name != "sqlite":
        raise RuntimeError("v022: this reviewed migration supports SQLite only")
    # SQLAlchemy's transaction object alone does not BEGIN physical SQLite DDL
    # transactions with the legacy sqlite3 driver. Start one before any DDL.
    if not connection.connection.driver_connection.in_transaction:
        connection.exec_driver_sql("BEGIN IMMEDIATE")
    _healthy(connection)
    schema = dict(connection.exec_driver_sql(
        "SELECT name, sql FROM sqlite_master WHERE type='table'").all())
    if not all(table in schema for table in TABLES):
        raise RuntimeError("v022: both v021 tables must already exist")
    nullables = [not next(row[3] for row in connection.exec_driver_sql(
        f'PRAGMA table_info("{table}")') if row[1] == "reason") for table in TABLES]
    if all(nullables) and all(REQUIRED[t][0] in schema[t] for t in TABLES):
        return  # Already applied, including fresh databases created from models.
    if any(nullables):
        raise RuntimeError("v022: mixed/unrecognized schema; no partial upgrade")
    for table in schema:
        for fk in connection.exec_driver_sql(f'PRAGMA foreign_key_list("{table}")'):
            if fk[2] in TABLES and not (table == HISTORY and fk[2] == POLICY):
                raise RuntimeError("v022: additional incoming FK needs a separate migration review")
    for (sql,) in connection.exec_driver_sql("SELECT sql FROM sqlite_master WHERE type='view'"):
        if any(re.search(r"\b" + table + r"\b", sql or "", re.I) for table in TABLES):
            raise RuntimeError("v022: dependent view needs a separate migration review")
    if any("_v022_" + t in schema for t in TABLES):
        raise RuntimeError("v022: unexpected staging table; no overwrite")
    objects = connection.exec_driver_sql(
        "SELECT sql FROM sqlite_master WHERE type IN ('index','trigger') "
        "AND tbl_name IN (?,?) AND sql IS NOT NULL", TABLES).scalars().all()
    sequences = connection.exec_driver_sql(
        "SELECT name,seq FROM sqlite_sequence WHERE name IN (?,?)", TABLES).all() if "sqlite_sequence" in schema else []
    copies = {table: _copy_ddl(schema[table], table) for table in TABLES}
    # Bind the history copy to the policy copy, so the original pair can be
    # removed child-first with foreign_keys=ON and no orphan interval.
    for table in TABLES:
        connection.exec_driver_sql(copies[table])
        columns = [row[1] for row in connection.exec_driver_sql(f'PRAGMA table_info("{table}")')]
        names = ",".join('"' + name.replace('"', '""') + '"' for name in columns)
        connection.exec_driver_sql(f'INSERT INTO "_v022_{table}" ({names}) SELECT {names} FROM "{table}"')
        for left, right in ((table, "_v022_" + table), ("_v022_" + table, table)):
            if connection.exec_driver_sql(f'SELECT * FROM "{left}" EXCEPT SELECT * FROM "{right}"').first():
                raise RuntimeError("v022: copied rows differ; rolling back")
    for table in reversed(TABLES):
        connection.exec_driver_sql(f'DROP TABLE "{table}"')
    for table in TABLES:
        connection.exec_driver_sql(f'ALTER TABLE "_v022_{table}" RENAME TO "{table}"')
    for sql in objects:
        connection.exec_driver_sql(sql)
    for name, seq in sequences:
        if not connection.exec_driver_sql("UPDATE sqlite_sequence SET seq=? WHERE name=?", (seq, name)).rowcount:
            connection.exec_driver_sql("INSERT INTO sqlite_sequence(name,seq) VALUES (?,?)", (name, seq))
    _healthy(connection)


def upgrade(bind: Engine | Connection) -> None:
    if isinstance(bind, Connection):
        # Savepoint protects a caller-owned transaction if it catches an error.
        if bind.dialect.name == "sqlite" and not bind.connection.driver_connection.in_transaction:
            bind.exec_driver_sql("BEGIN IMMEDIATE")
        with bind.begin_nested():
            _apply(bind)
    else:
        with bind.begin() as connection:
            _apply(connection)
