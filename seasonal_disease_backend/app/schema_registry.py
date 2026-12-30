"""Register persistence models without importing routers or starting workers."""
from app import models, medical_knowledge_models, parent_trusted_reference_models
from app import reference_discovery_models, reference_document_models
from app import weather_ai_parent_policy_models, bibliography_models
from app import notification_models
from app.database import Base
from sqlalchemy import MetaData


def application_metadata():
    # Frozen baseline/import tools must retain their original table inventory.
    # Independently applied extensions are registered for runtime, not v1 transfer.
    metadata = MetaData()
    for table in Base.metadata.tables.values():
        if not table.info.get("sqlserver_extension"):
            table.to_metadata(metadata)
    return metadata
