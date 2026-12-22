from datetime import datetime

from beanie import PydanticObjectId
from pydantic import BaseModel
from pymongo import ASCENDING, IndexModel

from app.core.permissions import Role
from app.models.base import BaseDoc, DateStr

EMPLOYMENT_TYPES = ["full_time", "part_time", "contract", "intern", "consultant"]
EMPLOYMENT_STATUSES = ["active", "probation", "notice_period", "inactive"]


class User(BaseDoc):
    """A login account. It shares its _id with the employee profile it belongs to."""

    email: str  # lower case; the work email
    phone: str | None = None
    password_hash: str
    role: Role = Role.EMPLOYEE
    is_active: bool = True
    must_change_password: bool = False
    last_login_at: datetime | None = None
    # Bumped on password change and deactivation so existing access tokens stop working.
    token_version: int = 0

    class Settings:
        name = "users"
        indexes = [
            IndexModel([("email", ASCENDING)], unique=True),
            IndexModel([("phone", ASCENDING)], unique=True, partialFilterExpression={"phone": {"$type": "string"}}),
            IndexModel([("role", ASCENDING), ("is_active", ASCENDING)]),
        ]


class EmergencyContact(BaseModel):
    name: str = ""
    relation: str = ""
    phone: str = ""


class Employee(BaseDoc):
    employee_code: str
    full_name: str
    work_email: str
    phone: str | None = None
    photo_url: str | None = None
    department_id: PydanticObjectId | None = None
    designation: str | None = None
    reporting_manager_id: PydanticObjectId | None = None
    joining_date: DateStr | None = None
    employment_type: str = "full_time"
    employment_status: str = "active"
    emergency_contact: EmergencyContact | None = None

    class Settings:
        name = "employees"
        indexes = [
            IndexModel([("employee_code", ASCENDING)], unique=True),
            IndexModel([("work_email", ASCENDING)], unique=True),
            IndexModel([("department_id", ASCENDING)]),
            IndexModel([("reporting_manager_id", ASCENDING)]),
            IndexModel([("full_name", ASCENDING)]),
        ]


class Department(BaseDoc):
    name: str
    name_key: str  # lower case, for case-insensitive uniqueness
    description: str | None = None
    head_id: PydanticObjectId | None = None

    class Settings:
        name = "departments"
        indexes = [IndexModel([("name_key", ASCENDING)], unique=True)]


class RefreshSession(BaseDoc):
    user_id: PydanticObjectId
    jti_hash: str
    expires_at: datetime
    revoked_at: datetime | None = None
    rotated: bool = False  # revoked because it was exchanged for a new token, not by logout
    user_agent: str | None = None
    ip: str | None = None

    class Settings:
        name = "refresh_sessions"
        indexes = [
            IndexModel([("jti_hash", ASCENDING)], unique=True),
            IndexModel([("user_id", ASCENDING)]),
            # MongoDB removes sessions once they expire.
            IndexModel([("expires_at", ASCENDING)], expireAfterSeconds=0),
        ]


class RolePermissions(BaseDoc):
    role: Role
    permissions: list[str]
    updated_by: PydanticObjectId | None = None

    class Settings:
        name = "role_permissions"
        indexes = [IndexModel([("role", ASCENDING)], unique=True)]
