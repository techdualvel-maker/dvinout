from beanie import init_beanie
from pymongo import AsyncMongoClient, ReturnDocument
from pymongo.asynchronous.database import AsyncDatabase

from app.core.config import get_settings
from app.models import ALL_MODELS

_client: AsyncMongoClient | None = None
_db: AsyncDatabase | None = None


async def connect_db(db_name: str | None = None) -> AsyncDatabase:
    global _client, _db
    s = get_settings()
    _client = AsyncMongoClient(s.mongodb_url, tz_aware=True)
    _db = _client[db_name or s.mongodb_db]
    await init_beanie(database=_db, document_models=ALL_MODELS)
    return _db


async def close_db() -> None:
    if _client is not None:
        await _client.close()


def database() -> AsyncDatabase:
    assert _db is not None, "database not connected"
    return _db


async def next_sequence(name: str) -> int:
    doc = await database()["counters"].find_one_and_update(
        {"_id": name}, {"$inc": {"seq": 1}}, upsert=True, return_document=ReturnDocument.AFTER
    )
    return int(doc["seq"])


async def next_code(prefix: str, width: int = 4) -> str:
    """Readable record numbers such as EMP-0001 or LD-00042."""
    return f"{prefix}-{await next_sequence(prefix):0{width}d}"
