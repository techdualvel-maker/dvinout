from pathlib import Path

from fastapi import APIRouter, Depends, File, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from app.core.deps import Principal, current_principal, require
from app.core.errors import bad_request, conflict, forbidden, not_found
from app.core.permissions import PRIVILEGED_ROLES, ROLE_LABELS, Role
from app.core.security import generate_password, hash_password, password_problem
from app.core.utils import (
    clean, clean_text, dump, month_bounds, normalize_email, normalize_phone, oid, oid_or_none, page_params,
    regex_contains, today_local, utcnow, valid_email,
)
from app.models import (
    AttendanceSession, AuditLog, Department, EmergencyContact, Employee, Project, ProjectMember,
    RefreshSession, Task, User,
)
from app.models.base import DateStr
from app.models.people import EMPLOYMENT_STATUSES, EMPLOYMENT_TYPES
from app.models.work import CLOSED_TASK_STATUSES
from app.services.audit import audit, changes
from app.services.company import company_tz
from app.services.employees import create_employee_account
from app.services.files import save_photo, upload_root
from app.services.people import people_map, person

router = APIRouter(prefix="/api", tags=["employees"])


class EmployeeIn(BaseModel):
    full_name: str = Field(min_length=2, max_length=80)
    work_email: str
    phone: str | None = None
    role: Role = Role.EMPLOYEE
    department_id: str | None = None
    designation: str | None = Field(default=None, max_length=80)
    reporting_manager_id: str | None = None
    joining_date: DateStr | None = None
    employment_type: str = "full_time"
    employment_status: str = "active"
    emergency_contact: EmergencyContact | None = None
    password: str | None = None


class EmployeePatch(BaseModel):
    full_name: str | None = Field(default=None, min_length=2, max_length=80)
    work_email: str | None = None
    phone: str | None = None
    department_id: str | None = None
    designation: str | None = Field(default=None, max_length=80)
    reporting_manager_id: str | None = None
    joining_date: DateStr | None = None
    employment_type: str | None = None
    employment_status: str | None = None
    emergency_contact: EmergencyContact | None = None


class StatusIn(BaseModel):
    is_active: bool
    reason: str | None = Field(default=None, max_length=300)


class RoleIn(BaseModel):
    role: Role


class DepartmentIn(BaseModel):
    name: str = Field(min_length=1, max_length=60)
    description: str | None = Field(default=None, max_length=300)
    head_id: str | None = None


def _check_choices(employment_type: str | None, employment_status: str | None) -> None:
    if employment_type is not None and employment_type not in EMPLOYMENT_TYPES:
        raise bad_request("Unknown employment type.")
    if employment_status is not None and employment_status not in EMPLOYMENT_STATUSES:
        raise bad_request("Unknown employment status.")


def _guard_privileged(principal: Principal, target_role: Role | None = None, new_role: Role | None = None) -> None:
    """Only a Super Admin may grant Admin/Super Admin or change the accounts that hold them."""
    if principal.is_super_admin:
        return
    if (target_role in PRIVILEGED_ROLES) or (new_role in PRIVILEGED_ROLES):
        raise forbidden("Only a Super Admin can manage Admin and Super Admin accounts.")


async def _check_manager(employee_id, manager_id) -> None:
    """A reporting line must not loop back to the employee."""
    seen = set()
    current = manager_id
    while current:
        if current == employee_id:
            raise bad_request("That reporting manager would create a loop in the reporting line.")
        if current in seen:
            break
        seen.add(current)
        manager = await Employee.get(current)
        current = manager.reporting_manager_id if manager else None


async def _revoke_sessions(user: User) -> None:
    await RefreshSession.find({"user_id": user.id, "revoked_at": None}).update({"$set": {"revoked_at": utcnow()}})


def _employee_row(e: Employee, user: User | None, departments: dict, people: dict) -> dict:
    return dump(
        e,
        department=departments.get(str(e.department_id)) if e.department_id else None,
        reporting_manager=person(people, e.reporting_manager_id),
        role=str(user.role) if user else None,
        role_label=ROLE_LABELS[user.role] if user else None,
        is_active=user.is_active if user else False,
        must_change_password=user.must_change_password if user else False,
        last_login_at=user.last_login_at if user else None,
    )


async def _department_names() -> dict[str, str]:
    return {str(d.id): d.name for d in await Department.find_all().to_list()}


# ---------- directory: names for pickers, open to everyone signed in ----------


@router.get("/directory")
async def directory(principal: Principal = Depends(current_principal), include_inactive: bool = False):
    users = await User.find({} if include_inactive else {"is_active": True}).to_list()
    by_id = {str(u.id): u for u in users}
    employees = await Employee.find({"_id": {"$in": [u.id for u in users]}}).sort("full_name").to_list()
    departments = await _department_names()
    return [
        {
            "id": str(e.id), "name": e.full_name, "code": e.employee_code, "designation": e.designation,
            "department": departments.get(str(e.department_id)), "department_id": str(e.department_id) if e.department_id else None,
            "role": str(by_id[str(e.id)].role), "photo_url": e.photo_url, "is_active": by_id[str(e.id)].is_active,
        }
        for e in employees
    ]


# ---------- employees ----------


@router.get("/employees")
async def list_employees(
    principal: Principal = Depends(require("employees.view", "employees.manage")),
    q: str | None = None,
    department_id: str | None = None,
    designation: str | None = None,
    employment_status: str | None = None,
    account: str | None = None,  # active | inactive
    role: str | None = None,
    page: int = 1,
    page_size: int = 50,
):
    query: dict = {}
    if q:
        query["$or"] = [{"full_name": regex_contains(q)}, {"work_email": regex_contains(q)},
                        {"employee_code": regex_contains(q)}, {"phone": regex_contains(q)},
                        {"designation": regex_contains(q)}]
    if department_id:
        query["department_id"] = oid(department_id)
    if designation:
        query["designation"] = regex_contains(designation)
    if employment_status:
        query["employment_status"] = employment_status
    if account in ("active", "inactive") or role:
        user_query: dict = {}
        if account in ("active", "inactive"):
            user_query["is_active"] = account == "active"
        if role:
            user_query["role"] = role
        query["_id"] = {"$in": [u.id for u in await User.find(user_query).to_list()]}

    skip, limit = page_params(page, page_size)
    total = await Employee.find(query).count()
    employees = await Employee.find(query).sort("full_name").skip(skip).limit(limit).to_list()
    users = {str(u.id): u for u in await User.find({"_id": {"$in": [e.id for e in employees]}}).to_list()}
    departments = await _department_names()
    people = await people_map(e.reporting_manager_id for e in employees)
    designations = await Employee.get_pymongo_collection().distinct("designation")
    return {
        "items": [_employee_row(e, users.get(str(e.id)), departments, people) for e in employees],
        "total": total, "page": page, "page_size": limit,
        "designations": sorted(d for d in designations if d),
    }


@router.post("/employees", status_code=201)
async def create_employee(body: EmployeeIn, principal: Principal = Depends(require("employees.manage"))):
    _guard_privileged(principal, new_role=body.role)
    _check_choices(body.employment_type, body.employment_status)
    employee, user, generated = await create_employee_account(
        full_name=body.full_name,
        email=body.work_email,
        phone=body.phone,
        role=body.role,
        password=body.password or None,
        must_change_password=True,
        department_id=oid_or_none(body.department_id, "department"),
        designation=body.designation,
        reporting_manager_id=oid_or_none(body.reporting_manager_id, "reporting manager"),
        joining_date=body.joining_date,
        employment_type=body.employment_type,
        employment_status=body.employment_status,
        emergency_contact=body.emergency_contact,
    )
    await audit(principal, "employee.created", "employee", employee.id,
                f"Added {employee.full_name} ({employee.employee_code}) as {ROLE_LABELS[user.role]}")
    return {
        "employee": dump(employee),
        # Shown once so it can be handed over; they must change it at first sign-in.
        "login": {"email": user.email, "password": body.password or generated},
    }


async def _get_employee(employee_id: str) -> tuple[Employee, User]:
    employee = await Employee.get(oid(employee_id))
    user = await User.get(employee.id) if employee else None
    if not employee or not user:
        raise not_found("Employee")
    return employee, user


@router.get("/employees/{employee_id}")
async def get_employee(employee_id: str, principal: Principal = Depends(current_principal)):
    employee, user = await _get_employee(employee_id)
    is_self = employee.id == principal.id
    if not is_self and not principal.can("employees.view", "employees.manage"):
        raise forbidden()
    departments = await _department_names()
    people = await people_map([employee.reporting_manager_id])
    row = _employee_row(employee, user, departments, people)

    # attendance this month
    tz = await company_tz()
    start, end = month_bounds(today_local(tz)[:7])
    sessions = await AttendanceSession.find(
        {"employee_id": employee.id, "work_date": {"$gte": start, "$lte": end}}
    ).to_list()
    row["attendance_month"] = {
        "month": start[:7],
        "days": len({s.work_date for s in sessions}),
        "sessions": len(sessions),
        "net_work_seconds": sum(s.net_work_seconds or 0 for s in sessions),
        "total_break_seconds": sum(s.total_break_seconds or 0 for s in sessions),
        "needs_review": sum(1 for s in sessions if s.review_status == "pending"),
    }
    memberships = await ProjectMember.find({"employee_id": employee.id}).to_list()
    project_ids = {m.project_id for m in memberships}
    projects = await Project.find(
        {"$or": [{"_id": {"$in": list(project_ids)}}, {"manager_id": employee.id}]}
    ).sort("-updated_at").to_list()
    row["projects"] = [{"id": str(p.id), "code": p.project_code, "name": p.name, "status": p.status,
                        "deadline": p.deadline, "is_manager": p.manager_id == employee.id} for p in projects]
    tasks = await Task.find(
        {"assignee_id": employee.id, "status": {"$nin": CLOSED_TASK_STATUSES}}
    ).sort("due_date").limit(20).to_list()
    row["open_tasks"] = [{"id": str(t.id), "code": t.task_code, "title": t.title, "status": t.status,
                          "priority": t.priority, "due_date": t.due_date} for t in tasks]
    row["reports"] = [
        {"id": str(e.id), "name": e.full_name, "designation": e.designation}
        for e in await Employee.find({"reporting_manager_id": employee.id}).sort("full_name").to_list()
    ]
    row["can_manage"] = principal.can("employees.manage") and (
        principal.is_super_admin or user.role not in PRIVILEGED_ROLES
    )
    return row


@router.patch("/employees/{employee_id}")
async def update_employee(employee_id: str, body: EmployeePatch, principal: Principal = Depends(require("employees.manage"))):
    employee, user = await _get_employee(employee_id)
    _guard_privileged(principal, target_role=user.role)
    data = body.model_dump(exclude_unset=True)
    _check_choices(data.get("employment_type"), data.get("employment_status"))
    updates: dict = {}

    if "full_name" in data:
        updates["full_name"] = clean(data["full_name"], 80)
    if "work_email" in data:
        email = normalize_email(data["work_email"])
        if not valid_email(email):
            raise bad_request("Enter a valid work email.")
        if email != employee.work_email:
            if await User.find_one({"email": email, "_id": {"$ne": user.id}}):
                raise conflict("Another account uses that email.")
            updates["work_email"] = email
    if "phone" in data:
        phone = normalize_phone(data["phone"]) if data["phone"] else None
        if data["phone"] and not phone:
            raise bad_request("Enter a valid phone number (7-15 digits).")
        if phone and await User.find_one({"phone": phone, "_id": {"$ne": user.id}}):
            raise conflict("Another account uses that phone number.")
        updates["phone"] = phone
    if "department_id" in data:
        dept_id = oid_or_none(data["department_id"], "department")
        if dept_id and not await Department.get(dept_id):
            raise bad_request("Unknown department.")
        updates["department_id"] = dept_id
    if "reporting_manager_id" in data:
        manager_id = oid_or_none(data["reporting_manager_id"], "reporting manager")
        if manager_id:
            if not await Employee.get(manager_id):
                raise bad_request("Unknown reporting manager.")
            await _check_manager(employee.id, manager_id)
        updates["reporting_manager_id"] = manager_id
    for field in ("designation", "joining_date", "employment_type", "employment_status"):
        if field in data:
            updates[field] = clean(data[field], 80) if field == "designation" else data[field]
    if "emergency_contact" in data:
        updates["emergency_contact"] = body.emergency_contact

    if not updates:
        return dump(employee)
    before, after = changes(employee.model_dump(), updates)
    for key, value in updates.items():
        setattr(employee, key, value)
    employee.updated_at = utcnow()
    await employee.save()
    if "work_email" in updates or "phone" in updates:
        user.email = employee.work_email
        user.phone = employee.phone
        await user.save()
    if after:
        await audit(principal, "employee.updated", "employee", employee.id,
                    f"Updated {employee.full_name}'s profile", before=before, after=after)
    return dump(employee)


@router.patch("/employees/{employee_id}/status")
async def set_account_status(employee_id: str, body: StatusIn, principal: Principal = Depends(require("employees.manage", "users.manage"))):
    """Deactivation blocks sign-in but keeps every record: attendance, tasks, leads and audit history."""
    employee, user = await _get_employee(employee_id)
    _guard_privileged(principal, target_role=user.role)
    if user.id == principal.id and not body.is_active:
        raise bad_request("You cannot deactivate your own account.")
    if not body.is_active and user.role == Role.SUPER_ADMIN:
        others = await User.find({"role": "super_admin", "is_active": True, "_id": {"$ne": user.id}}).count()
        if not others:
            raise bad_request("This is the only active Super Admin. Make someone else Super Admin first.")
    if user.is_active == body.is_active:
        return {"ok": True}
    user.is_active = body.is_active
    if not body.is_active:
        user.token_version += 1
        await _revoke_sessions(user)
    await user.save()
    verb = "Activated" if body.is_active else "Deactivated"
    await audit(principal, f"user.{verb.lower()}", "employee", employee.id,
                f"{verb} {employee.full_name}'s account", reason=body.reason)
    return {"ok": True}


@router.patch("/employees/{employee_id}/role")
async def set_role(employee_id: str, body: RoleIn, principal: Principal = Depends(require("users.manage"))):
    employee, user = await _get_employee(employee_id)
    _guard_privileged(principal, target_role=user.role, new_role=body.role)
    if user.id == principal.id:
        raise bad_request("You cannot change your own role.")
    if user.role == Role.SUPER_ADMIN and body.role != Role.SUPER_ADMIN:
        others = await User.find({"role": "super_admin", "is_active": True, "_id": {"$ne": user.id}}).count()
        if not others:
            raise bad_request("This is the only Super Admin. Make someone else Super Admin first.")
    if user.role == body.role:
        return {"ok": True}
    before = ROLE_LABELS[user.role]
    user.role = body.role
    user.token_version += 1  # their open sessions pick up the new permissions at next refresh
    await user.save()
    await audit(principal, "user.role_changed", "employee", employee.id,
                f"Changed {employee.full_name}'s role from {before} to {ROLE_LABELS[body.role]}",
                before={"role": before}, after={"role": ROLE_LABELS[body.role]})
    return {"ok": True}


@router.post("/employees/{employee_id}/reset-password")
async def reset_password(employee_id: str, principal: Principal = Depends(require("users.manage"))):
    employee, user = await _get_employee(employee_id)
    _guard_privileged(principal, target_role=user.role)
    password = generate_password()
    assert password_problem(password) is None
    user.password_hash = hash_password(password)
    user.must_change_password = True
    user.token_version += 1
    await user.save()
    await _revoke_sessions(user)
    await audit(principal, "user.password_reset", "employee", employee.id, f"Reset {employee.full_name}'s password")
    return {"email": user.email, "password": password}


@router.post("/employees/{employee_id}/photo")
async def upload_photo(employee_id: str, file: UploadFile = File(...), principal: Principal = Depends(current_principal)):
    employee, user = await _get_employee(employee_id)
    if employee.id != principal.id:
        principal.require("employees.manage")
        _guard_privileged(principal, target_role=user.role)
    old = employee.photo_url
    employee.photo_url = await save_photo(file)
    employee.updated_at = utcnow()
    await employee.save()
    if old and old.startswith("/api/files/photos/"):
        (upload_root() / "photos" / Path(old).name).unlink(missing_ok=True)
    return {"photo_url": employee.photo_url}


@router.get("/employees/{employee_id}/activity")
async def employee_activity(employee_id: str, principal: Principal = Depends(require("employees.manage", "audit.view"))):
    employee, _ = await _get_employee(employee_id)
    about = await AuditLog.find({"entity_type": "employee", "entity_id": str(employee.id)}).sort("-created_at").limit(100).to_list()
    by = await AuditLog.find({"actor_id": employee.id}).sort("-created_at").limit(100).to_list()
    row = lambda h: {"id": str(h.id), "action": h.action, "summary": h.summary, "actor_name": h.actor_name,
                     "reason": h.reason, "before": h.before, "after": h.after, "created_at": h.created_at}
    return {"changes": [row(h) for h in about], "actions": [row(h) for h in by]}


@router.get("/files/photos/{name}")
async def photo_file(name: str):
    # Photo names are random and unguessable; <img> tags cannot send an auth header.
    path = (upload_root() / "photos" / Path(name).name)
    if not path.is_file():
        raise not_found("Photo")
    return FileResponse(path, headers={"Cache-Control": "public, max-age=86400"})


# ---------- departments ----------


@router.get("/departments")
async def list_departments(principal: Principal = Depends(current_principal)):
    departments = await Department.find_all().sort("name").to_list()
    counts = {}
    async for row in await Employee.get_pymongo_collection().aggregate(
        [{"$group": {"_id": "$department_id", "n": {"$sum": 1}}}]
    ):
        counts[str(row["_id"])] = row["n"]
    people = await people_map(d.head_id for d in departments)
    return [dump(d, members=counts.get(str(d.id), 0), head=person(people, d.head_id)) for d in departments]


@router.post("/departments", status_code=201)
async def create_department(body: DepartmentIn, principal: Principal = Depends(require("employees.manage"))):
    name = clean(body.name, 60)
    if await Department.find_one({"name_key": name.lower()}):
        raise conflict("That department already exists.")
    dept = Department(name=name, name_key=name.lower(), description=clean_text(body.description, 300),
                      head_id=oid_or_none(body.head_id, "department head"))
    await dept.insert()
    await audit(principal, "department.created", "department", dept.id, f"Created department {name}")
    return dump(dept)


@router.patch("/departments/{department_id}")
async def update_department(department_id: str, body: DepartmentIn, principal: Principal = Depends(require("employees.manage"))):
    dept = await Department.get(oid(department_id))
    if not dept:
        raise not_found("Department")
    name = clean(body.name, 60)
    if await Department.find_one({"name_key": name.lower(), "_id": {"$ne": dept.id}}):
        raise conflict("That department already exists.")
    before = {"name": dept.name}
    dept.name, dept.name_key = name, name.lower()
    dept.description = clean_text(body.description, 300)
    dept.head_id = oid_or_none(body.head_id, "department head")
    dept.updated_at = utcnow()
    await dept.save()
    await audit(principal, "department.updated", "department", dept.id, f"Updated department {name}",
                before=before, after={"name": name})
    return dump(dept)


@router.delete("/departments/{department_id}")
async def delete_department(department_id: str, principal: Principal = Depends(require("employees.manage"))):
    dept = await Department.get(oid(department_id))
    if not dept:
        raise not_found("Department")
    members = await Employee.find({"department_id": dept.id}).count()
    if members:
        raise bad_request(f"Move its {members} employee{'s' if members != 1 else ''} to another department first.")
    await dept.delete()
    await audit(principal, "department.deleted", "department", dept.id, f"Deleted department {dept.name}")
    return {"ok": True}
