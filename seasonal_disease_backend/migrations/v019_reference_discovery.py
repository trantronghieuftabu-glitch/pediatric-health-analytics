"""Add empty reference-only metadata/job tables. No backfill or approval seed."""
from sqlalchemy import Connection, Engine
from app.reference_discovery_models import ReferenceTopicMetadata, ReferenceDiscoveryJob

def upgrade(bind: Engine | Connection):
    def apply(connection):
        ReferenceTopicMetadata.__table__.create(connection, checkfirst=True)
        ReferenceDiscoveryJob.__table__.create(connection, checkfirst=True)
    if isinstance(bind, Connection):
        apply(bind)
    else:
        with bind.begin() as connection:
            apply(connection)
