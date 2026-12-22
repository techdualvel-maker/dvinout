from app.routers import (
    attendance, auth, clients, dashboard, employees, leads, leave, notifications, projects, reports, settings, tasks,
)

ROUTERS = [
    auth.router,
    attendance.router,
    employees.router,
    leave.router,
    leads.router,
    clients.router,
    projects.router,
    tasks.router,
    notifications.router,
    dashboard.router,
    reports.router,
    settings.router,
]
