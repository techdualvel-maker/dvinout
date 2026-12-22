"""Periodic checks: attendance needing review, task deadlines and lead follow-up reminders.

Production runs several worker processes; a lease in MongoDB makes sure only one of them runs the
checks in each round.
"""

import asyncio
import logging
import os
import socket
from datetime import timedelta

from pymongo.errors import DuplicateKeyError

from app.core.config import get_settings
from app.core.db import database
from app.core.utils import utcnow

log = logging.getLogger("dualvel.jobs")
_OWNER = f"{socket.gethostname()}:{os.getpid()}"


async def acquire_lease(name: str, seconds: int) -> bool:
    now = utcnow()
    try:
        result = await database()["locks"].update_one(
            {"_id": name, "$or": [{"until": {"$lt": now}}, {"owner": _OWNER}]},
            {"$set": {"until": now + timedelta(seconds=seconds), "owner": _OWNER}},
            upsert=True,
        )
    except DuplicateKeyError:
        return False  # another process holds the lease
    return result.modified_count == 1 or result.upserted_id is not None


async def run_checks_once() -> dict:
    from app.services.attendance import flag_stale_sessions
    from app.services.reminders import follow_up_reminders, task_deadline_reminders

    return {
        "attendance_flagged": await flag_stale_sessions(),
        "task_reminders": await task_deadline_reminders(),
        "follow_up_reminders": await follow_up_reminders(),
    }


async def job_loop() -> None:
    interval = get_settings().job_interval_seconds
    await asyncio.sleep(5)
    while True:
        try:
            if await acquire_lease("periodic-checks", max(interval - 5, 30)):
                result = await run_checks_once()
                if any(result.values()):
                    log.info("periodic checks: %s", result)
        except asyncio.CancelledError:
            raise
        except Exception:
            log.exception("periodic checks failed")
        await asyncio.sleep(interval)
