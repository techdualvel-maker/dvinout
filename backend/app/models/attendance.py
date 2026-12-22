from datetime import datetime
from typing import Any, Literal

from beanie import PydanticObjectId
from pydantic import BaseModel, Field
from pymongo import ASCENDING, DESCENDING, IndexModel

from app.models.base import BaseDoc, utcnow

# A session is "open" while the employee is clocked in. It becomes "closed" on clock out, or
# "unresolved" when it ended without a recorded clock-out (the employee reported they forgot)
# and is waiting for a manager to supply the real time.
SessionStatus = Literal["open", "closed", "unresolved"]
AttendanceState = Literal["off_duty", "working", "on_break"]
ReviewStatus = Literal["none", "pending", "resolved"]
BreakStatus = Literal["open", "closed", "unresolved"]


class Correction(BaseModel):
    by: PydanticObjectId
    by_name: str
    at: datetime = Field(default_factory=utcnow)
    reason: str
    changes: dict[str, Any] = Field(default_factory=dict)


class AttendanceSession(BaseDoc):
    employee_id: PydanticObjectId
    work_date: str  # company-local date of the clock-in, YYYY-MM-DD
    clock_in_at: datetime
    clock_out_at: datetime | None = None
    status: SessionStatus = "open"
    # The authoritative live state for the employee while this session is open.
    state: AttendanceState = "working"
    # Incremented on every transition; state changes are conditional on it (optimistic locking).
    version: int = 0
    break_count: int = 0
    total_session_seconds: int | None = None
    total_break_seconds: int | None = None
    net_work_seconds: int | None = None
    review_status: ReviewStatus = "none"
    review_reasons: list[str] = Field(default_factory=list)
    review_note: str | None = None
    proposed_clock_out_at: datetime | None = None
    flagged_at: datetime | None = None
    corrected: bool = False
    corrections: list[Correction] = Field(default_factory=list)

    class Settings:
        name = "attendance_sessions"
        indexes = [
            # The database itself refuses a second open session for the same employee.
            IndexModel(
                [("employee_id", ASCENDING)],
                unique=True,
                partialFilterExpression={"status": "open"},
                name="one_open_session_per_employee",
            ),
            IndexModel([("employee_id", ASCENDING), ("clock_in_at", DESCENDING)]),
            IndexModel([("work_date", ASCENDING)]),
            IndexModel([("status", ASCENDING), ("clock_in_at", ASCENDING)]),
            IndexModel([("review_status", ASCENDING)]),
        ]


class BreakRecord(BaseDoc):
    employee_id: PydanticObjectId
    session_id: PydanticObjectId
    started_at: datetime
    ended_at: datetime | None = None
    status: BreakStatus = "open"
    duration_seconds: int | None = None
    corrected: bool = False

    class Settings:
        name = "break_records"
        indexes = [
            IndexModel(
                [("session_id", ASCENDING)],
                unique=True,
                partialFilterExpression={"status": "open"},
                name="one_open_break_per_session",
            ),
            IndexModel([("session_id", ASCENDING), ("started_at", ASCENDING)]),
            IndexModel([("employee_id", ASCENDING), ("started_at", DESCENDING)]),
            IndexModel([("status", ASCENDING)]),
        ]
