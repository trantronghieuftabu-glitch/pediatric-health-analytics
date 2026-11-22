"""v022 rehearsal on isolated legacy databases, including physical rollback."""
import re

import pytest
from sqlalchemy import create_engine, event, inspect
from sqlalchemy.schema import CreateTable
from sqlalchemy.exc import IntegrityError

from app.weather_ai_parent_policy_models import WeatherAIParentDiseasePolicy as Policy, WeatherAIParentDiseasePolicyEvent as History
from migrations.v022_optional_hidden_policy_reason import upgrade, TABLES


def legacy_engine(tmp_path, *, autoincrement=False):
    engine = create_engine(f"sqlite:///{tmp_path / 'legacy.db'}")
    @event.listens_for(engine, "connect")
    def foreign_keys(connection, _record):
        connection.execute("PRAGMA foreign_keys=ON")
    with engine.begin() as c:
        c.exec_driver_sql("CREATE TABLE users (id INTEGER PRIMARY KEY)")
        c.exec_driver_sql("INSERT INTO users VALUES (1)")
        for model in (Policy, History):
            # Reconstruct the old v021 DDL without changing the applied migration.
            ddl = str(CreateTable(model.__table__).compile(engine))
            ddl = re.sub(r"reason VARCHAR\(1000\)", "reason VARCHAR(1000) NOT NULL", ddl)
            ddl = re.sub(r"\s*CONSTRAINT ck_weather_parent_(?:policy|event)_reason_when_enabled CHECK [^\n]+,", "", ddl)
            if autoincrement:
                ddl = re.sub(r"(?m)^(\s*)id INTEGER NOT NULL", r"\1id INTEGER PRIMARY KEY AUTOINCREMENT", ddl, count=1)
                ddl = re.sub(r"\s*PRIMARY KEY \(id\),", "", ddl)
            c.exec_driver_sql(ddl)
            for index in model.__table__.indexes:
                from sqlalchemy.schema import CreateIndex
                c.execute(CreateIndex(index))
        c.exec_driver_sql("INSERT INTO weather_ai_parent_disease_policies (id,model_family,disease_group_id,enabled,version,reason,created_at,updated_at,created_by,updated_by) VALUES (7,'count_v2','169',1,2,'Original reason','2020-01-01','2020-01-02',1,1)")
        c.exec_driver_sql("INSERT INTO weather_ai_parent_disease_policy_events (id,policy_id,old_enabled,new_enabled,old_version,new_version,reason,actor_user_id,created_at) VALUES (11,7,NULL,1,0,1,'First decision',1,'2020-01-01'),(12,7,1,1,1,2,'Original reason',1,'2020-01-02')")
    return engine


def rows(engine):
    with engine.connect() as c:
        return {t: c.exec_driver_sql(f'SELECT * FROM "{t}" ORDER BY id').all() for t in (*TABLES, 'users')}


def schema(engine):
    with engine.connect() as c:
        return c.exec_driver_sql("SELECT type,name,tbl_name,sql FROM sqlite_master ORDER BY type,name").all()


def test_upgrade_preserves_rows_keys_indexes_constraints_triggers_and_repeats(tmp_path):
    engine = legacy_engine(tmp_path)
    with engine.begin() as c:
        c.exec_driver_sql("CREATE INDEX extra_reason_index ON weather_ai_parent_disease_policies(reason)")
        c.exec_driver_sql("CREATE TABLE touched (id INTEGER)")
        c.exec_driver_sql("CREATE TRIGGER policy_touch AFTER UPDATE ON weather_ai_parent_disease_policies BEGIN INSERT INTO touched VALUES (NEW.id); END")
    before = rows(engine)
    inspector = inspect(engine)
    structure = {t: (inspector.get_indexes(t), inspector.get_unique_constraints(t), inspector.get_foreign_keys(t), inspector.get_check_constraints(t)) for t in TABLES}
    upgrade(engine)
    assert rows(engine) == before
    inspector = inspect(engine)
    for table in TABLES:
        assert next(col for col in inspector.get_columns(table) if col['name'] == 'reason')['nullable']
        old_indexes, old_unique, old_fk, old_checks = structure[table]
        assert inspector.get_indexes(table) == old_indexes
        assert inspector.get_unique_constraints(table) == old_unique
        assert inspector.get_foreign_keys(table) == old_fk
        assert all(check in inspector.get_check_constraints(table) for check in old_checks)
        assert len(inspector.get_check_constraints(table)) == len(old_checks) + 1
    after_schema = schema(engine)
    upgrade(engine)
    assert schema(engine) == after_schema and rows(engine) == before
    with engine.begin() as c:
        assert c.exec_driver_sql("PRAGMA foreign_keys").scalar() == 1
        assert c.exec_driver_sql("PRAGMA integrity_check").all() == [('ok',)]
        assert not c.exec_driver_sql("PRAGMA foreign_key_check").all()
        c.exec_driver_sql("UPDATE weather_ai_parent_disease_policies SET enabled=0,reason=NULL WHERE id=7")
        c.exec_driver_sql("INSERT INTO weather_ai_parent_disease_policy_events (id,policy_id,old_enabled,new_enabled,old_version,new_version,reason,actor_user_id,created_at) VALUES (13,7,1,0,2,3,NULL,1,'2020-01-03')")
        assert c.exec_driver_sql("SELECT * FROM touched").all() == [(7,)]
    engine.dispose()


@pytest.mark.parametrize('table,reason,enabled', [
    (TABLES[0], None, 1), (TABLES[1], None, 1),
    (TABLES[0], '', 0), (TABLES[1], '   ', 0),
    (TABLES[0], 'x'*1001, 0), (TABLES[1], 'x'*1001, 0),
])
def test_new_schema_still_rejects_empty_strings_overflow_and_enabled_null(tmp_path, table, reason, enabled):
    engine = legacy_engine(tmp_path); upgrade(engine)
    with engine.begin() as c:
        with pytest.raises(IntegrityError):
            with c.begin_nested():
                c.exec_driver_sql(f'UPDATE "{table}" SET reason=?,{ "enabled" if table == TABLES[0] else "new_enabled" }=?', (reason, enabled))
    engine.dispose()


def test_mid_rebuild_failure_rolls_back_every_ddl_and_row(tmp_path):
    engine = legacy_engine(tmp_path); before = rows(engine); original = schema(engine)
    def fail(_c, _cursor, sql, *_args):
        if sql.startswith('ALTER TABLE'):
            raise RuntimeError('injected after original tables dropped')
    event.listen(engine, 'before_cursor_execute', fail)
    with pytest.raises(RuntimeError, match='injected'):
        upgrade(engine)
    event.remove(engine, 'before_cursor_execute', fail)
    assert schema(engine) == original and rows(engine) == before
    upgrade(engine); assert rows(engine) == before
    engine.dispose()


def test_caller_connection_keeps_transaction_ownership_and_can_rollback(tmp_path):
    engine = legacy_engine(tmp_path); before = schema(engine)
    with engine.connect() as c:
        transaction = c.begin()
        upgrade(c)
        assert c.in_transaction()
        transaction.rollback()
    assert schema(engine) == before
    engine.dispose()


def test_preserves_autoincrement_high_water_mark_above_existing_ids(tmp_path):
    engine = legacy_engine(tmp_path, autoincrement=True)
    with engine.begin() as c:
        c.exec_driver_sql("UPDATE sqlite_sequence SET seq=500 WHERE name IN (?,?)", TABLES)
    upgrade(engine)
    with engine.begin() as c:
        assert c.exec_driver_sql("SELECT seq FROM sqlite_sequence WHERE name IN (?,?)", TABLES).all() == [(500,), (500,)]
        c.exec_driver_sql("INSERT INTO weather_ai_parent_disease_policies (model_family,disease_group_id,enabled,version,reason,created_at,updated_at,created_by,updated_by) VALUES ('count_v2','170',0,1,NULL,'2020-01-03','2020-01-03',1,1)")
        assert c.exec_driver_sql("SELECT id FROM weather_ai_parent_disease_policies WHERE disease_group_id='170'").scalar() == 501
    engine.dispose()


def test_unknown_incoming_fk_stops_without_changing_schema(tmp_path):
    engine = legacy_engine(tmp_path)
    with engine.begin() as c:
        c.exec_driver_sql('CREATE TABLE dependent (policy_id INTEGER REFERENCES weather_ai_parent_disease_policies(id))')
    before = schema(engine)
    with pytest.raises(RuntimeError, match='incoming FK'):
        upgrade(engine)
    assert schema(engine) == before
    engine.dispose()


def test_not_registered_in_startup():
    from pathlib import Path
    main = (Path(__file__).resolve().parents[1] / 'app/main.py').read_text(encoding='utf-8')
    assert 'v022_optional_hidden_policy_reason' not in main
