from datetime import datetime
from typing import Literal

from beanie import PydanticObjectId
from pymongo import ASCENDING, IndexModel

from app.models.base import BaseDoc, DateStr

LeaveStatus = Literal["pending", "approved", "rejected", "cancelled"]


class LeaveType(BaseDoc):
    name: str
    code: str
    color: str = "#2563eb"
    # Days per calendar year. None means the company does not track a balance for this type.
    annual_allowance: float | None = None
    is_paid: bool = True
    allow_half_day: bool = True
    active: bool = True
    order: int = 0

    class Settings:
        name = "leave_types"
        indexes = [IndexModel([("code", ASCENDING)], unique=True)]


class LeaveRequest(BaseDoc):
    employee_id: PydanticObjectId
    leave_type_id: PydanticObjectId
    start_date: DateStr
    end_date: DateStr
    half_day: bool = False
    days: float
    reason: str
    status: LeaveStatus = "pending"
    decided_by: PydanticObjectId | None = None
    decided_at: datetime | None = None
    decision_comment: str | None = None
    cancelled_by: PydanticObjectId | None = None
    cancelled_at: datetime | None = None

    class Settings:
        name = "leave_requests"
        indexes = [
            IndexModel([("employee_id", ASCENDING), ("start_date", ASCENDING)]),
            IndexModel([("status", ASCENDING), ("start_date", ASCENDING)]),
            IndexModel([("start_date", ASCENDING), ("end_date", ASCENDING)]),
        ]


class Holiday(BaseDoc):
    date: DateStr
    name: str
    is_optional: bool = False

    class Settings:
        name = "holidays"
        indexes = [IndexModel([("date", ASCENDING)], unique=True)]
