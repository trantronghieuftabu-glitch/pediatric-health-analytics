"""Explicit additive R02 migration. No legacy visibility/source rewrite or startup registration."""
from sqlalchemy import Engine, inspect, select
from app.bibliography_models import TABLES, BibliographySettings


def upgrade(bind):
    def apply(connection):
        for table in TABLES:
            table.create(connection, checkfirst=True)
        if connection.execute(select(BibliographySettings.id).where(BibliographySettings.id == 1)).first() is None:
            connection.execute(BibliographySettings.__table__.insert().values(id=1, paused=False, version=1))
        required = {table.name for table in TABLES}
        if not required.issubset(inspect(connection).get_table_names()):
            raise RuntimeError("Bibliography v023 did not complete")
    if isinstance(bind, Engine):
        with bind.begin() as connection:
            apply(connection)
    else:
        apply(bind)
