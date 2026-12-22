from datetime import datetime

from beanie import PydanticObjectId
from pydantic import BaseModel, Field
from pymongo import ASCENDING, DESCENDING, IndexModel

from app.models.base import BaseDoc, DateStr, utcnow

PROJECT_STATUSES = ["planning", "in_progress", "on_hold", "completed", "cancelled"]
TASK_STATUSES = ["todo", "in_progress", "in_review", "blocked", "completed", "cancelled"]
# What an assignee may set on their own task; completing and cancelling belong to whoever manages it.
ASSIGNEE_STATUSES = ["todo", "in_progress", "in_review", "blocked"]
CLOSED_TASK_STATUSES = ["completed", "cancelled"]


class Project(BaseDoc):
    project_code: str
    name: str
    description: str | None = None
    client_id: PydanticObjectId | None = None  # None for internal work
    manager_id: PydanticObjectId | None = None
    start_date: DateStr | None = None
    deadline: DateStr | None = None
    priority: str = "medium"
    status: str = "planning"
    created_by: PydanticObjectId | None = None

    class Settings:
        name = "projects"
        indexes = [
            IndexModel([("project_code", ASCENDING)], unique=True),
            IndexModel([("manager_id", ASCENDING), ("status", ASCENDING)]),
            IndexModel([("client_id", ASCENDING)]),
            IndexModel([("status", ASCENDING), ("deadline", ASCENDING)]),
        ]


class ProjectMember(BaseDoc):
    project_id: PydanticObjectId
    employee_id: PydanticObjectId
    role_label: str | None = None
    added_by: PydanticObjectId | None = None

    class Settings:
        name = "project_members"
        indexes = [
            IndexModel([("project_id", ASCENDING), ("employee_id", ASCENDING)], unique=True),
            IndexModel([("employee_id", ASCENDING)]),
        ]


class Attachment(BaseModel):
    id: str
    filename: str
    stored_name: str
    content_type: str
    size: int
    uploaded_by: PydanticObjectId
    uploaded_at: datetime = Field(default_factory=utcnow)


class Task(BaseDoc):
    task_code: str
    title: str
    description: str | None = None
    project_id: PydanticObjectId | None = None
    assignee_id: PydanticObjectId | None = None
    assigned_by: PydanticObjectId | None = None
    priority: str = "medium"
    start_date: DateStr | None = None
    due_date: DateStr | None = None
    status: str = "todo"
    estimated_hours: float | None = None
    actual_hours: float | None = None
    attachments: list[Attachment] = Field(default_factory=list)
    status_changed_at: datetime | None = None
    status_changed_by: PydanticObjectId | None = None
    reviewed_by: PydanticObjectId | None = None
    reviewed_at: datetime | None = None
    completed_at: datetime | None = None

    class Settings:
        name = "tasks"
        indexes = [
            IndexModel([("task_code", ASCENDING)], unique=True),
            IndexModel([("assignee_id", ASCENDING), ("status", ASCENDING)]),
            IndexModel([("project_id", ASCENDING), ("status", ASCENDING)]),
            IndexModel([("due_date", ASCENDING), ("status", ASCENDING)]),
            IndexModel([("updated_at", DESCENDING)]),
        ]


class TaskComment(BaseDoc):
    task_id: PydanticObjectId
    author_id: PydanticObjectId
    body: str

    class Settings:
        name = "task_comments"
        indexes = [IndexModel([("task_id", ASCENDING), ("created_at", ASCENDING)])]
