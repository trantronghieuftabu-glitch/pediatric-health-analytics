"""Small transaction-neutral dialect boundary; no business retries or commits."""
from sqlalchemy import insert, select
from sqlalchemy.exc import IntegrityError


def insert_if_absent(db, model, values, key):
    query = select(model).where(*(getattr(model, name) == value for name, value in key.items()))
    if db.get_bind().dialect.name == "mssql":
        query = query.with_hint(model, "WITH (UPDLOCK, HOLDLOCK)", dialect_name="mssql")
    if db.scalar(query) is not None:
        return False
    try:
        with db.begin_nested():
            db.execute(insert(model).values(**values))
        return True
    except IntegrityError as exc:
        message = str(exc.orig)
        if not any(token in message for token in ("2601", "2627", "UNIQUE constraint failed")):
            raise
        if db.scalar(query) is None:
            raise
        return False


def for_update(statement, model, db):
    if db.get_bind().dialect.name == "mssql":
        return statement.with_hint(model, "WITH (UPDLOCK, HOLDLOCK)", dialect_name="mssql")
    return statement.with_for_update()
