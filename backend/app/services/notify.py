from typing import Iterable

from beanie import PydanticObjectId
from pymongo.errors import DuplicateKeyError

from app.models import Notification


async def notify(
    user_ids: Iterable[PydanticObjectId | None],
    kind: str,
    title: str,
    body: str | None = None,
    link: str | None = None,
    *,
    skip: PydanticObjectId | None = None,
    dedupe_key: str | None = None,
) -> int:
    """Sends an in-app notification. `skip` is usually the person who caused it."""
    sent = 0
    for user_id in {u for u in user_ids if u and u != skip}:
        key = f"{dedupe_key}:{user_id}" if dedupe_key else None
        try:
            await Notification(
                user_id=user_id, kind=kind, title=title, body=body, link=link, dedupe_key=key
            ).insert()
            sent += 1
        except DuplicateKeyError:
            pass  # this reminder already went out
    return sent
