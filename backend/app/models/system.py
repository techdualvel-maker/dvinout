from datetime import datetime
from typing import Any

from beanie import PydanticObjectId
from pydantic import Field
from pymongo import ASCENDING, DESCENDING, IndexModel

from app.models.base import BaseDoc


class Notification(BaseDoc):
    user_id: PydanticObjectId
    kind: str
    title: str
    body: str | None = None
    link: str | None = None
    read_at: datetime | None = None
    # Background reminders set this so the same reminder is never sent twice.
    dedupe_key: str | None = None

    class Settings:
        name = "notifications"
        indexes = [
            IndexModel([("user_id", ASCENDING), ("read_at", ASCENDING), ("created_at", DESCENDING)]),
            IndexModel(
                [("dedupe_key", ASCENDING)],
                unique=True,
                partialFilterExpression={"dedupe_key": {"$type": "string"}},
            ),
        ]


class AuditLog(BaseDoc):
    actor_id: PydanticObjectId | None = None  # None for the system (background jobs)
    actor_name: str = "System"
    action: str
    entity_type: str
    entity_id: str
    summary: str
    before: dict[str, Any] | None = None
    after: dict[str, Any] | None = None
    reason: str | None = None

    class Settings:
        name = "audit_logs"
        indexes = [
            IndexModel([("entity_type", ASCENDING), ("entity_id", ASCENDING), ("created_at", DESCENDING)]),
            IndexModel([("actor_id", ASCENDING), ("created_at", DESCENDING)]),
            IndexModel([("created_at", DESCENDING)]),
            IndexModel([("action", ASCENDING)]),
        ]


class CompanySettings(BaseDoc):
    company_name: str = "DualVel"
    timezone: str = "Asia/Kolkata"
    currency: str = "INR"
    # Python weekday numbers, Monday = 0. Used when counting leave days.
    weekend_days: list[int] = Field(default_factory=lambda: [5, 6])
    # Open sessions and breaks older than this are flagged for a manager to look at. Flagging
    # never ends the session or limits working time. 0 turns the check off.
    review_open_session_hours: int = 16
    review_open_break_hours: int = 4

    class Settings:
        name = "company_settings"
