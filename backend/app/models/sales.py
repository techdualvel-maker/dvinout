from datetime import datetime
from typing import Literal

from beanie import PydanticObjectId
from pydantic import BaseModel, Field
from pymongo import ASCENDING, DESCENDING, IndexModel

from app.models.base import BaseDoc, utcnow

PRIORITIES = ["low", "medium", "high", "urgent"]
CLIENT_STATUSES = ["active", "on_hold", "completed", "inactive"]
StageKind = Literal["open", "won", "lost"]


class PipelineStage(BaseDoc):
    """A lead status. Admins can rename, recolour, reorder, add and retire them."""

    key: str
    label: str
    color: str
    order: int
    kind: StageKind = "open"
    active: bool = True

    class Settings:
        name = "pipeline_stages"
        indexes = [IndexModel([("key", ASCENDING)], unique=True)]


class Option(BaseDoc):
    """A configurable pick-list value, e.g. a lead source or a service the company sells."""

    kind: Literal["lead_source", "service"]
    label: str
    label_key: str
    active: bool = True
    order: int = 0

    class Settings:
        name = "options"
        indexes = [IndexModel([("kind", ASCENDING), ("label_key", ASCENDING)], unique=True)]


class Lead(BaseDoc):
    lead_code: str
    name: str
    company: str | None = None
    phone: str | None = None
    phone_key: str | None = None  # last 10 digits, for duplicate checks
    email: str | None = None
    source: str | None = None
    service: str | None = None
    assigned_to: PydanticObjectId | None = None
    priority: str = "medium"
    value: float = 0
    status: str = "new"
    next_follow_up_at: datetime | None = None
    notes: str | None = None
    client_id: PydanticObjectId | None = None
    won_at: datetime | None = None
    lost_reason: str | None = None
    created_by: PydanticObjectId | None = None
    archived: bool = False

    class Settings:
        name = "leads"
        indexes = [
            IndexModel([("lead_code", ASCENDING)], unique=True),
            IndexModel([("assigned_to", ASCENDING), ("status", ASCENDING)]),
            IndexModel([("status", ASCENDING), ("updated_at", DESCENDING)]),
            IndexModel([("phone_key", ASCENDING)]),
            IndexModel([("email", ASCENDING)]),
            IndexModel([("next_follow_up_at", ASCENDING)]),
            IndexModel([("created_at", DESCENDING)]),
        ]


class LeadActivity(BaseDoc):
    lead_id: PydanticObjectId
    # created | note | call | meeting | follow_up | status_change | assignment | edited | converted
    type: str
    summary: str
    body: str | None = None
    actor_id: PydanticObjectId | None = None
    from_status: str | None = None
    to_status: str | None = None
    due_at: datetime | None = None  # follow-ups
    done: bool = False
    done_at: datetime | None = None
    reminded: bool = False

    class Settings:
        name = "lead_activities"
        indexes = [
            IndexModel([("lead_id", ASCENDING), ("created_at", DESCENDING)]),
            IndexModel([("type", ASCENDING), ("done", ASCENDING), ("due_at", ASCENDING)]),
            IndexModel([("actor_id", ASCENDING)]),
        ]


class Deal(BaseModel):
    lead_id: PydanticObjectId
    title: str
    value: float = 0
    won_at: datetime = Field(default_factory=utcnow)


class Client(BaseDoc):
    client_code: str
    name: str
    contact_person: str | None = None
    phone: str | None = None
    email: str | None = None
    address: str | None = None
    website: str | None = None
    account_manager_id: PydanticObjectId | None = None
    services: list[str] = Field(default_factory=list)
    status: str = "active"
    # The lead this client was converted from. Unique, so one lead can never create two clients.
    related_lead_id: PydanticObjectId | None = None
    deals: list[Deal] = Field(default_factory=list)
    created_by: PydanticObjectId | None = None

    class Settings:
        name = "clients"
        indexes = [
            IndexModel([("client_code", ASCENDING)], unique=True),
            IndexModel(
                [("related_lead_id", ASCENDING)],
                unique=True,
                partialFilterExpression={"related_lead_id": {"$type": "objectId"}},
            ),
            IndexModel([("account_manager_id", ASCENDING)]),
            IndexModel([("status", ASCENDING)]),
            IndexModel([("name", ASCENDING)]),
        ]


class ClientActivity(BaseDoc):
    client_id: PydanticObjectId
    # created | note | call | meeting | email | status_change | deal | edited
    type: str
    summary: str
    body: str | None = None
    actor_id: PydanticObjectId | None = None
    from_status: str | None = None
    to_status: str | None = None

    class Settings:
        name = "client_activities"
        indexes = [IndexModel([("client_id", ASCENDING), ("created_at", DESCENDING)])]
