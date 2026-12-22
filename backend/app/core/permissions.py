"""Roles and what each one may do.

Every endpoint checks these on the server; the web app only uses them to decide what to show.
Super Admin always has every permission. Other roles start from DEFAULT_ROLE_PERMISSIONS and a
Super Admin can change them in Settings → Roles (stored in the role_permissions collection).
"""

from enum import StrEnum


class Role(StrEnum):
    SUPER_ADMIN = "super_admin"
    ADMIN = "admin"
    HR_MANAGER = "hr_manager"
    SALES_MANAGER = "sales_manager"
    SALES_EXECUTIVE = "sales_executive"
    PROJECT_MANAGER = "project_manager"
    EMPLOYEE = "employee"


ROLE_LABELS = {
    Role.SUPER_ADMIN: "Super Admin",
    Role.ADMIN: "Admin",
    Role.HR_MANAGER: "HR Manager",
    Role.SALES_MANAGER: "Sales Manager",
    Role.SALES_EXECUTIVE: "Sales Executive",
    Role.PROJECT_MANAGER: "Project Manager",
    Role.EMPLOYEE: "Employee",
}

# Roles only a Super Admin may grant, or edit the accounts of.
PRIVILEGED_ROLES = {Role.SUPER_ADMIN, Role.ADMIN}

PERMISSIONS: dict[str, tuple[str, str]] = {
    # key: (group, description)
    "dashboard.overview": ("Dashboards", "Company overview dashboard"),
    "users.manage": ("Users", "Reset passwords, change roles, activate and deactivate accounts"),
    "settings.manage": ("Settings", "Company settings, sales pipeline and lead sources"),
    "audit.view": ("Settings", "Read the audit log"),
    "employees.view": ("Employees", "View the employee directory and profiles"),
    "employees.manage": ("Employees", "Add employees and edit their profiles"),
    "attendance.view_all": ("Attendance", "View everyone's attendance and breaks"),
    "attendance.correct": ("Attendance", "Resolve exceptions and correct attendance records"),
    "leave.view_all": ("Leave", "View all leave requests and the leave calendar"),
    "leave.approve": ("Leave", "Approve and reject leave requests"),
    "leave.configure": ("Leave", "Leave types, allowances and holidays"),
    "leads.view_all": ("Sales", "View every lead"),
    "leads.view_own": ("Sales", "View and work the leads assigned to them"),
    "leads.assign": ("Sales", "Assign and reassign leads"),
    "leads.import": ("Sales", "Import leads from CSV"),
    "leads.export": ("Sales", "Export leads to CSV"),
    "leads.delete": ("Sales", "Archive leads"),
    "clients.view_all": ("Clients", "View every client"),
    "clients.manage": ("Clients", "Create clients, edit any client and assign account managers"),
    "projects.view_all": ("Projects", "View every project"),
    "projects.manage": ("Projects", "Create projects and manage any project"),
    "tasks.view_all": ("Tasks", "View every task"),
    "tasks.manage": ("Tasks", "Create, assign and review any task"),
    "reports.attendance": ("Reports", "Attendance reports"),
    "reports.leave": ("Reports", "Leave reports"),
    "reports.sales": ("Reports", "Sales reports"),
    "reports.projects": ("Reports", "Project and task reports"),
}

ALL_PERMISSIONS = frozenset(PERMISSIONS)

DEFAULT_ROLE_PERMISSIONS: dict[Role, set[str]] = {
    Role.SUPER_ADMIN: set(ALL_PERMISSIONS),
    # Admins run the business. Editing role permissions stays with Super Admin (not a permission).
    Role.ADMIN: set(ALL_PERMISSIONS),
    Role.HR_MANAGER: {
        "employees.view", "employees.manage",
        "attendance.view_all", "attendance.correct",
        "leave.view_all", "leave.approve", "leave.configure",
        "reports.attendance", "reports.leave",
    },
    Role.SALES_MANAGER: {
        "employees.view",
        "leads.view_all", "leads.view_own", "leads.assign", "leads.import", "leads.export",
        "clients.view_all", "clients.manage",
        "reports.sales",
    },
    Role.SALES_EXECUTIVE: {"leads.view_own"},
    Role.PROJECT_MANAGER: {
        "employees.view",
        "projects.view_all", "projects.manage",
        "tasks.view_all", "tasks.manage",
        "reports.projects",
    },
    Role.EMPLOYEE: set(),
}
