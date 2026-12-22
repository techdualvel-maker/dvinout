from app.models.attendance import AttendanceSession, BreakRecord, Correction
from app.models.leave import Holiday, LeaveRequest, LeaveType
from app.models.people import Department, EmergencyContact, Employee, RefreshSession, RolePermissions, User
from app.models.sales import Client, ClientActivity, Deal, Lead, LeadActivity, Option, PipelineStage
from app.models.system import AuditLog, CompanySettings, EmailCode, Notification
from app.models.work import Attachment, Project, ProjectMember, Task, TaskComment

ALL_MODELS = [
    User, Employee, Department, RefreshSession, RolePermissions,
    AttendanceSession, BreakRecord,
    LeaveType, LeaveRequest, Holiday,
    PipelineStage, Option, Lead, LeadActivity, Client, ClientActivity,
    Project, ProjectMember, Task, TaskComment,
    Notification, AuditLog, CompanySettings, EmailCode,
]

__all__ = [
    "ALL_MODELS", "AttendanceSession", "BreakRecord", "Correction", "Holiday", "LeaveRequest", "LeaveType",
    "Department", "EmergencyContact", "Employee", "RefreshSession", "RolePermissions", "User",
    "Client", "ClientActivity", "Deal", "Lead", "LeadActivity", "Option", "PipelineStage",
    "AuditLog", "CompanySettings", "EmailCode", "Notification",
    "Attachment", "Project", "ProjectMember", "Task", "TaskComment",
]
