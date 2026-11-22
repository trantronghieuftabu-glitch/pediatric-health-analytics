import asyncio
import logging
from app.database import SessionLocal
from app.services.reference_discovery_service import ReferenceDiscoveryService
from app.config import AUTO_MEDICAL_KNOWLEDGE_POLL_SECONDS

logger = logging.getLogger(__name__)

def process_reference_discovery_once():
    try:
        with SessionLocal() as db:
            return ReferenceDiscoveryService(db).process_once()
    except Exception:
        logger.warning("Reference discovery worker unavailable; retry on next poll")
        return False

async def run_reference_discovery_worker(stop_event):
    while not stop_event.is_set():
        await asyncio.to_thread(process_reference_discovery_once)
        try:
            await asyncio.wait_for(stop_event.wait(), timeout=AUTO_MEDICAL_KNOWLEDGE_POLL_SECONDS)
        except asyncio.TimeoutError:
            pass
