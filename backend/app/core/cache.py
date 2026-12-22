"""Small cache and rate limiter. Uses Redis when REDIS_URL is set, otherwise process memory."""

import json
import time
from typing import Any

from app.core.config import get_settings

_redis = None
_memory: dict[str, tuple[float, Any]] = {}


async def connect_redis() -> None:
    global _redis
    url = get_settings().redis_url
    if not url:
        return
    import redis.asyncio as redis

    _redis = redis.from_url(url, decode_responses=True)
    await _redis.ping()


async def close_redis() -> None:
    if _redis is not None:
        await _redis.aclose()


def redis_enabled() -> bool:
    return _redis is not None


async def cache_get(key: str) -> Any:
    if _redis is not None:
        raw = await _redis.get(f"cache:{key}")
        return json.loads(raw) if raw else None
    hit = _memory.get(key)
    if not hit or hit[0] < time.monotonic():
        _memory.pop(key, None)
        return None
    return hit[1]


async def cache_set(key: str, value: Any, ttl: int) -> None:
    if _redis is not None:
        await _redis.set(f"cache:{key}", json.dumps(value), ex=ttl)
        return
    _memory[key] = (time.monotonic() + ttl, value)


async def cache_delete(key: str) -> None:
    if _redis is not None:
        await _redis.delete(f"cache:{key}")
    _memory.pop(key, None)


async def hit_rate_limit(key: str, limit: int, window_seconds: int) -> bool:
    """Counts one attempt; returns True when the caller is over the limit."""
    if _redis is not None:
        full = f"rl:{key}"
        count = await _redis.incr(full)
        if count == 1:
            await _redis.expire(full, window_seconds)
        return count > limit
    now = time.monotonic()
    expires, count = _memory.get(f"rl:{key}", (0.0, 0))
    if expires < now:
        expires, count = now + window_seconds, 0
    count += 1
    _memory[f"rl:{key}"] = (expires, count)
    return count > limit


async def reset_rate_limit(key: str) -> None:
    if _redis is not None:
        await _redis.delete(f"rl:{key}")
    _memory.pop(f"rl:{key}", None)
