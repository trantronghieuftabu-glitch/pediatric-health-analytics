"""Add document state; existing topic memberships become visible by default.

No approval conversion, account import, source rewrite or domain-data deletion.
Existing hidden/deleted states are never overwritten by repeated startup.
"""
from datetime import datetime
from sqlalchemy import Connection, Engine, exists, insert, literal, select
from app.reference_document_models import ReferenceDocumentState as State, ReferenceDocumentSchemaVersion as Version
from app.medical_knowledge_models import MedicalKnowledgeTopicSource as Membership


def upgrade(bind: Engine | Connection):
    def apply(connection):
        State.__table__.create(connection, checkfirst=True)
        Version.__table__.create(connection, checkfirst=True)
        if connection.dialect.name == 'sqlite':
            # Acquire the write lock and claim completion in the same transaction
            # as backfill. Failure rolls both back, so retry remains safe.
            result = connection.execute(insert(Version).prefix_with('OR IGNORE').values(version=20))
            fresh = result.rowcount == 1
        else:
            query = select(Version.version)
            if connection.dialect.name == 'mssql':
                query = query.with_hint(Version, 'WITH (TABLOCKX, HOLDLOCK)', dialect_name='mssql')
            fresh = 20 not in connection.scalars(query).all()
            if fresh:
                connection.execute(insert(Version).values(version=20))
        if fresh:
            _backfill(connection)
    if isinstance(bind, Connection):
        apply(bind)
    else:
        with bind.begin() as connection:
            apply(connection)


def _backfill(connection):
    connection.execute(insert(State).from_select(
        ['topic_id', 'source_id', 'visible', 'deleted', 'version', 'updated_at'],
        select(Membership.topic_id, Membership.source_id, literal(True), literal(False), literal(1), literal(datetime.utcnow()))
        .where(~exists(select(State.topic_id).where(State.topic_id == Membership.topic_id, State.source_id == Membership.source_id))),
    ))
