from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field
from pymongo.errors import DuplicateKeyError

from app.core.db import next_code
from app.core.deps import Principal, current_principal, require
from app.core.errors import bad_request, conflict, forbidden, not_found
from app.core.utils import clean, clean_text, dump, oid, oid_or_none, page_params, regex_contains, today_local, utcnow
from app.models import AuditLog, Client, Project, ProjectMember, Task
from app.models.base import DateStr
from app.models.sales import PRIORITIES
from app.models.work import CLOSED_TASK_STATUSES, PROJECT_STATUSES
from app.services.audit import audit, changes
from app.services.company import company_tz
from app.services.notify import notify
from app.services.people import active_employee, name_of, people_map, person
from app.services.projects import can_manage_project, get_visible_project, progress_for, visible_project_ids

router = APIRouter(prefix="/api/projects", tags=["projects"])

CLOSED_PROJECT_STATUSES = ["completed", "cancelled"]


class ProjectIn(BaseModel):
    name: str = Field(min_length=2, max_length=120)
    description: str | None = Field(default=None, max_length=5000)
    client_id: str | None = None
    manager_id: str | None = None
    member_ids: list[str] = Field(default_factory=list)
    start_date: DateStr | None = None
    deadline: DateStr | None = None
    priority: str = "medium"
    status: str = "planning"


class ProjectPatch(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=120)
    description: str | None = Field(default=None, max_length=5000)
    client_id: str | None = None
    manager_id: str | None = None
    start_date: DateStr | None = None
    deadline: DateStr | None = None
    priority: str | None = None
    status: str | None = None


class MemberIn(BaseModel):
    employee_id: str
    role_label: str | None = Field(default=None, max_length=60)


def _validate(data: dict) -> None:
    if data.get("priority") is not None and data["priority"] not in PRIORITIES:
        raise bad_request("Unknown priority.")
    if data.get("status") is not None and data["status"] not in PROJECT_STATUSES:
        raise bad_request("Unknown project status.")
    if data.get("start_date") and data.get("deadline") and data["deadline"] < data["start_date"]:
        raise bad_request("The deadline is before the start date.")


async def _client(client_id: str | None):
    cid = oid_or_none(client_id, "client")
    if cid and not await Client.get(cid):
        raise bad_request("Unknown client.")
    return cid


async def project_rows(projects: list[Project], today: str) -> list[dict]:
    progress = await progress_for([p.id for p in projects])
    clients = {str(c.id): c for c in await Client.find({"_id": {"$in": [p.client_id for p in projects if p.client_id]}}).to_list()}
    counts = {}
    async for row in await ProjectMember.get_pymongo_collection().aggregate([
        {"$match": {"project_id": {"$in": [p.id for p in projects]}}},
        {"$group": {"_id": "$project_id", "n": {"$sum": 1}}},
    ]):
        counts[str(row["_id"])] = row["n"]
    people = await people_map(p.manager_id for p in projects)
    rows = []
    for p in projects:
        client = clients.get(str(p.client_id))
        rows.append(dump(
            p, **progress[str(p.id)],
            manager=person(people, p.manager_id),
            client={"id": str(client.id), "name": client.name} if client else None,
            member_count=counts.get(str(p.id), 0),
            overdue=bool(p.deadline and p.deadline < today and p.status not in CLOSED_PROJECT_STATUSES),
        ))
    return rows


@router.get("")
async def list_projects(
    principal: Principal = Depends(current_principal),
    q: str | None = None,
    status: str | None = None,
    manager_id: str | None = None,
    member_id: str | None = None,
    client_id: str | None = None,
    overdue: bool = False,
    deadline_before: str | None = None,
    page: int = 1,
    page_size: int = 25,
):
    query: dict = {}
    visible = await visible_project_ids(principal)
    if visible is not None:
        query["_id"] = {"$in": visible}
    if q:
        query["$or"] = [{"name": regex_contains(q)}, {"project_code": regex_contains(q)}]
    if status:
        query["status"] = status
    if manager_id:
        query["manager_id"] = oid(manager_id)
    if client_id:
        query["client_id"] = None if client_id == "internal" else oid(client_id)
    if member_id:
        ids = [m.project_id for m in await ProjectMember.find({"employee_id": oid(member_id)}).to_list()]
        query.setdefault("$and", []).append({"_id": {"$in": ids}})
    today = today_local(await company_tz())
    if overdue:
        query["deadline"] = {"$lt": today, "$ne": None}
        query["status"] = {"$nin": CLOSED_PROJECT_STATUSES}
    elif deadline_before:
        query["deadline"] = {"$lte": deadline_before, "$ne": None}
    skip, limit = page_params(page, page_size)
    total = await Project.find(query).count()
    projects = await Project.find(query).sort("-updated_at").skip(skip).limit(limit).to_list()
    return {"items": await project_rows(projects, today), "total": total, "page": page, "page_size": limit}


@router.post("", status_code=201)
async def create_project(body: ProjectIn, principal: Principal = Depends(require("projects.manage"))):
    data = body.model_dump()
    _validate(data)
    manager = oid_or_none(body.manager_id, "project manager") or principal.id
    await active_employee(manager, "project manager")
    project = Project(
        project_code=await next_code("PRJ"), name=clean(body.name, 120), description=clean_text(body.description),
        client_id=await _client(body.client_id), manager_id=manager, start_date=body.start_date,
        deadline=body.deadline, priority=body.priority, status=body.status, created_by=principal.id,
    )
    await project.insert()
    await audit(principal, "project.created", "project", project.id, f"Created project {project.name} ({project.project_code})")
    if manager != principal.id:
        await notify([manager], "project_manager", f"You manage {project.name}", None, f"/projects/{project.id}")
    for member in {oid(m, "member") for m in body.member_ids} - {manager}:
        await _add_member(principal, project, member, None)
    return (await project_rows([project], today_local(await company_tz())))[0]


@router.get("/{project_id}")
async def get_project(project_id: str, principal: Principal = Depends(current_principal)):
    project = await get_visible_project(principal, oid(project_id))
    today = today_local(await company_tz())
    row = (await project_rows([project], today))[0]
    members = await ProjectMember.find({"project_id": project.id}).sort("created_at").to_list()
    tasks = await Task.find({"project_id": project.id}).to_list()
    people = await people_map([m.employee_id for m in members] + [t.assignee_id for t in tasks])
    by_status = {}
    for t in tasks:
        by_status[t.status] = by_status.get(t.status, 0) + 1
    open_by_member = {}
    for t in tasks:
        if t.status not in CLOSED_TASK_STATUSES and t.assignee_id:
            open_by_member[str(t.assignee_id)] = open_by_member.get(str(t.assignee_id), 0) + 1
    row["members"] = [{**(person(people, m.employee_id) or {"id": str(m.employee_id), "name": "Unknown"}),
                       "role_label": m.role_label, "added_at": m.created_at,
                       "open_tasks": open_by_member.get(str(m.employee_id), 0)} for m in members]
    row["tasks_by_status"] = by_status
    row["overdue_tasks"] = sum(1 for t in tasks if t.due_date and t.due_date < today and t.status not in CLOSED_TASK_STATUSES)
    history = await AuditLog.find({"entity_type": "project", "entity_id": str(project.id)}).sort("-created_at").limit(100).to_list()
    row["history"] = [{"id": str(h.id), "summary": h.summary, "actor_name": h.actor_name, "created_at": h.created_at,
                       "before": h.before, "after": h.after} for h in history]
    row["can_manage"] = can_manage_project(principal, project)
    return row


@router.patch("/{project_id}")
async def update_project(project_id: str, body: ProjectPatch, principal: Principal = Depends(current_principal)):
    project = await get_visible_project(principal, oid(project_id))
    if not can_manage_project(principal, project):
        raise forbidden()
    raw = body.model_dump(exclude_unset=True)
    data: dict = {}
    if "name" in raw:
        data["name"] = clean(raw["name"], 120)
    if "description" in raw:
        data["description"] = clean_text(raw["description"])
    if "client_id" in raw:
        data["client_id"] = await _client(raw["client_id"])
    if "manager_id" in raw:
        if not principal.can("projects.manage"):
            raise forbidden("Only a project administrator can change the project manager.")
        manager = oid_or_none(raw["manager_id"], "project manager")
        await active_employee(manager, "project manager")
        data["manager_id"] = manager
    for field in ("start_date", "deadline", "priority", "status"):
        if field in raw:
            data[field] = raw[field]
    _validate({"start_date": data.get("start_date", project.start_date),
               "deadline": data.get("deadline", project.deadline),
               "priority": data.get("priority"), "status": data.get("status")})
    before, after = changes(project.model_dump(), data)
    if not after:
        return (await project_rows([project], today_local(await company_tz())))[0]
    await Project.get_pymongo_collection().update_one({"_id": project.id}, {"$set": {**data, "updated_at": utcnow()}})
    summary = f"Updated project {project.name}"
    if "status" in after:
        summary = f"Moved {project.name} from {before['status']} to {after['status']}".replace("_", " ")
    await audit(principal, "project.updated", "project", project.id, summary, before=before, after=after)
    if after.get("manager_id"):
        await notify([data["manager_id"]], "project_manager", f"You now manage {project.name}", None,
                     f"/projects/{project.id}", skip=principal.id)
    project = await Project.get(project.id)
    return (await project_rows([project], today_local(await company_tz())))[0]


async def _add_member(principal: Principal, project: Project, employee_id, role_label: str | None) -> None:
    employee = await active_employee(employee_id, "member")
    try:
        await ProjectMember(project_id=project.id, employee_id=employee.id, role_label=clean(role_label, 60),
                            added_by=principal.id).insert()
    except DuplicateKeyError:
        raise conflict(f"{employee.full_name} is already on this project.")
    await notify([employee.id], "project_member", f"You were added to {project.name}", None,
                 f"/projects/{project.id}", skip=principal.id)
    await audit(principal, "project.member_added", "project", project.id, f"Added {employee.full_name} to {project.name}")


@router.post("/{project_id}/members", status_code=201)
async def add_member(project_id: str, body: MemberIn, principal: Principal = Depends(current_principal)):
    project = await get_visible_project(principal, oid(project_id))
    if not can_manage_project(principal, project):
        raise forbidden()
    await _add_member(principal, project, oid(body.employee_id, "employee"), body.role_label)
    return {"ok": True}


@router.delete("/{project_id}/members/{employee_id}")
async def remove_member(project_id: str, employee_id: str, principal: Principal = Depends(current_principal)):
    project = await get_visible_project(principal, oid(project_id))
    if not can_manage_project(principal, project):
        raise forbidden()
    member = await ProjectMember.find_one({"project_id": project.id, "employee_id": oid(employee_id)})
    if not member:
        raise not_found("Project member")
    open_tasks = await Task.find({"project_id": project.id, "assignee_id": member.employee_id,
                                  "status": {"$nin": CLOSED_TASK_STATUSES}}).count()
    if open_tasks:
        raise bad_request(f"Reassign their {open_tasks} open task{'s' if open_tasks != 1 else ''} on this project first.")
    await member.delete()
    name = await name_of(member.employee_id)
    await notify([member.employee_id], "project_member", f"You were removed from {project.name}", None, None,
                 skip=principal.id)
    await audit(principal, "project.member_removed", "project", project.id, f"Removed {name} from {project.name}")
    return {"ok": True}
