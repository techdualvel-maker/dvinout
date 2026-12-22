import secrets
from datetime import date, timedelta

from fastapi import APIRouter, Depends, File, UploadFile
from fastapi.responses import FileResponse
from pydantic import BaseModel, Field

from app.core.db import next_code
from app.core.deps import Principal, current_principal
from app.core.errors import bad_request, conflict, forbidden, not_found
from app.core.utils import clean, clean_text, dump, oid, oid_or_none, page_params, regex_contains, today_local, utcnow
from app.models import Attachment, AuditLog, Project, ProjectMember, Task, TaskComment
from app.models.base import DateStr
from app.models.sales import PRIORITIES
from app.models.work import ASSIGNEE_STATUSES, CLOSED_TASK_STATUSES, TASK_STATUSES
from app.services.audit import audit, changes
from app.services.company import company_tz
from app.services.files import attachment_path, save_attachment, upload_root
from app.services.notify import notify
from app.services.people import active_employee, name_of, people_map, person
from app.services.projects import can_manage_project, get_visible_project, member_ids, visible_project_ids

router = APIRouter(prefix="/api/tasks", tags=["tasks"])

STATUS_LABELS = {"todo": "To Do", "in_progress": "In Progress", "in_review": "In Review", "blocked": "Blocked",
                 "completed": "Completed", "cancelled": "Cancelled"}
# Changes worth telling the assignee about; small edits are not.
MATERIAL_FIELDS = {"title", "description", "due_date", "priority", "project_id", "start_date"}


class TaskIn(BaseModel):
    title: str = Field(min_length=2, max_length=200)
    description: str | None = Field(default=None, max_length=10000)
    project_id: str | None = None
    assignee_id: str | None = None
    priority: str = "medium"
    start_date: DateStr | None = None
    due_date: DateStr | None = None
    estimated_hours: float | None = Field(default=None, ge=0, le=10000)


class TaskPatch(BaseModel):
    title: str | None = Field(default=None, min_length=2, max_length=200)
    description: str | None = Field(default=None, max_length=10000)
    project_id: str | None = None
    assignee_id: str | None = None
    priority: str | None = None
    start_date: DateStr | None = None
    due_date: DateStr | None = None
    status: str | None = None
    estimated_hours: float | None = Field(default=None, ge=0, le=10000)
    actual_hours: float | None = Field(default=None, ge=0, le=10000)


class ReviewIn(BaseModel):
    decision: str = Field(pattern="^(approve|changes)$")
    comment: str | None = Field(default=None, max_length=2000)


class CommentIn(BaseModel):
    body: str = Field(min_length=1, max_length=5000)


async def _project(task: Task) -> Project | None:
    return await Project.get(task.project_id) if task.project_id else None


async def can_view(principal: Principal, task: Task, project: Project | None) -> bool:
    if principal.can("tasks.view_all") or principal.id in (task.assignee_id, task.assigned_by):
        return True
    if project:
        return project.manager_id == principal.id or principal.id in await member_ids(project.id)
    return False


def can_manage(principal: Principal, task: Task, project: Project | None) -> bool:
    return (principal.can("tasks.manage") or task.assigned_by == principal.id
            or bool(project and can_manage_project(principal, project)))


async def get_visible_task(principal: Principal, task_id: str) -> tuple[Task, Project | None]:
    task = await Task.get(oid(task_id))
    if not task:
        raise not_found("Task")
    project = await _project(task)
    if not await can_view(principal, task, project):
        raise not_found("Task")
    return task, project


async def task_rows(tasks: list[Task], today: str) -> list[dict]:
    projects = {str(p.id): p for p in await Project.find({"_id": {"$in": [t.project_id for t in tasks if t.project_id]}}).to_list()}
    people = await people_map([t.assignee_id for t in tasks] + [t.assigned_by for t in tasks])
    return [dump(
        t,
        assignee=person(people, t.assignee_id),
        assigner=person(people, t.assigned_by),
        project={"id": str(t.project_id), "name": projects[str(t.project_id)].name,
                 "project_code": projects[str(t.project_id)].project_code} if str(t.project_id) in projects else None,
        overdue=bool(t.due_date and t.due_date < today and t.status not in CLOSED_TASK_STATUSES),
        due_today=t.due_date == today and t.status not in CLOSED_TASK_STATUSES,
    ) for t in tasks]


async def _check_assignment(principal: Principal, project: Project | None, assignee) -> None:
    """Who may give work to whom. Anyone may keep a task for themselves."""
    if assignee == principal.id:
        return
    if project:
        if not (principal.can("tasks.manage") or can_manage_project(principal, project)):
            raise forbidden("Only the project manager can assign project tasks to others.")
    elif not principal.can("tasks.manage"):
        raise forbidden("You can only create tasks for yourself.")


async def _ensure_member(principal: Principal, project: Project | None, assignee) -> None:
    """Project work goes to project members; the manager adding a task adds the assignee too."""
    if not project or not assignee or assignee == project.manager_id:
        return
    if assignee in await member_ids(project.id):
        return
    if not (principal.can("tasks.manage") or can_manage_project(principal, project)):
        raise bad_request("That person is not on this project.")
    await ProjectMember(project_id=project.id, employee_id=assignee, added_by=principal.id).insert()
    await notify([assignee], "project_member", f"You were added to {project.name}", None,
                 f"/projects/{project.id}", skip=principal.id)
    await audit(principal, "project.member_added", "project", project.id,
                f"Added {await name_of(assignee)} to {project.name} (task assignment)")


@router.get("")
async def list_tasks(
    principal: Principal = Depends(current_principal),
    scope: str = "mine",  # mine | created | all
    project_id: str | None = None,
    assignee_id: str | None = None,
    status: str | None = None,
    priority: str | None = None,
    due: str | None = None,  # overdue | today | week | none
    q: str | None = None,
    include_closed: bool = True,
    page: int = 1,
    page_size: int = 50,
):
    query: dict = {}
    and_parts: list[dict] = []
    if project_id:
        project = await get_visible_project(principal, oid(project_id))
        query["project_id"] = project.id
    elif scope == "mine":
        query["assignee_id"] = principal.id
    elif scope == "created":
        query["assigned_by"] = principal.id
    elif not principal.can("tasks.view_all"):
        visible = await visible_project_ids(principal) or []
        and_parts.append({"$or": [{"assignee_id": principal.id}, {"assigned_by": principal.id},
                                  {"project_id": {"$in": visible}}]})
    if assignee_id and scope != "mine":
        query["assignee_id"] = None if assignee_id == "none" else oid(assignee_id)
    if status:
        query["status"] = status
    elif not include_closed:
        query["status"] = {"$nin": CLOSED_TASK_STATUSES}
    if priority:
        query["priority"] = priority
    today = today_local(await company_tz())
    if due == "overdue":
        query["due_date"] = {"$lt": today, "$ne": None}
        query["status"] = {"$nin": CLOSED_TASK_STATUSES}
    elif due == "today":
        query["due_date"] = today
        query["status"] = {"$nin": CLOSED_TASK_STATUSES}
    elif due == "week":
        query["due_date"] = {"$gte": today, "$lte": (date.fromisoformat(today) + timedelta(days=7)).isoformat()}
        query["status"] = {"$nin": CLOSED_TASK_STATUSES}
    elif due == "none":
        query["due_date"] = None
    if q:
        and_parts.append({"$or": [{"title": regex_contains(q)}, {"task_code": regex_contains(q)}]})
    if and_parts:
        query["$and"] = and_parts

    skip, limit = page_params(page, page_size)
    total = await Task.find(query).count()
    tasks = await Task.find(query).sort("-updated_at").skip(skip).limit(limit).to_list()
    counts = {}
    count_query = {k: v for k, v in query.items() if k != "status"}
    async for row in await Task.get_pymongo_collection().aggregate(
        [{"$match": count_query}, {"$group": {"_id": "$status", "n": {"$sum": 1}}}]
    ):
        counts[row["_id"]] = row["n"]
    return {"items": await task_rows(tasks, today), "total": total, "page": page, "page_size": limit,
            "counts": counts}


@router.post("", status_code=201)
async def create_task(body: TaskIn, principal: Principal = Depends(current_principal)):
    if body.priority not in PRIORITIES:
        raise bad_request("Unknown priority.")
    if body.start_date and body.due_date and body.due_date < body.start_date:
        raise bad_request("The due date is before the start date.")
    project = await get_visible_project(principal, oid(body.project_id, "project")) if body.project_id else None
    if project and project.status in ("completed", "cancelled"):
        raise bad_request("That project is closed.")
    assignee = oid_or_none(body.assignee_id, "assignee") or principal.id
    await _check_assignment(principal, project, assignee)
    await active_employee(assignee, "assignee")
    await _ensure_member(principal, project, assignee)

    task = Task(
        task_code=await next_code("TSK", 5), title=clean(body.title, 200), description=clean_text(body.description, 10000),
        project_id=project.id if project else None, assignee_id=assignee, assigned_by=principal.id,
        priority=body.priority, start_date=body.start_date, due_date=body.due_date,
        estimated_hours=body.estimated_hours,
    )
    await task.insert()
    await audit(principal, "task.created", "task", task.id, f"Created {task.task_code}: {task.title}")
    if assignee != principal.id:
        await notify([assignee], "task_assigned", f"New task: {task.title}",
                     f"from {await name_of(principal.id)}" + (f" · due {task.due_date}" if task.due_date else ""),
                     f"/tasks/{task.id}")
    return (await task_rows([task], today_local(await company_tz())))[0]


@router.get("/{task_id}")
async def get_task(task_id: str, principal: Principal = Depends(current_principal)):
    task, project = await get_visible_task(principal, task_id)
    row = (await task_rows([task], today_local(await company_tz())))[0]
    comments = await TaskComment.find({"task_id": task.id}).sort("created_at").to_list()
    history = await AuditLog.find({"entity_type": "task", "entity_id": str(task.id)}).sort("-created_at").to_list()
    people = await people_map([c.author_id for c in comments] + [a.uploaded_by for a in task.attachments] + [task.reviewed_by])
    row["comments"] = [dump(c, author=person(people, c.author_id)) for c in comments]
    row["attachments"] = [{**a.model_dump(mode="json", exclude={"stored_name"}), "uploader": person(people, a.uploaded_by)}
                          for a in task.attachments]
    row["reviewer"] = person(people, task.reviewed_by)
    row["history"] = [{"id": str(h.id), "summary": h.summary, "actor_name": h.actor_name, "created_at": h.created_at,
                       "before": h.before, "after": h.after, "reason": h.reason} for h in history]
    manage = can_manage(principal, task, project)
    row["can_manage"] = manage
    row["allowed_statuses"] = TASK_STATUSES if manage else (ASSIGNEE_STATUSES if task.assignee_id == principal.id else [])
    return row


@router.patch("/{task_id}")
async def update_task(task_id: str, body: TaskPatch, principal: Principal = Depends(current_principal)):
    task, project = await get_visible_task(principal, task_id)
    raw = body.model_dump(exclude_unset=True)
    manage = can_manage(principal, task, project)
    is_assignee = task.assignee_id == principal.id
    if not manage:
        allowed = {"status", "actual_hours"} if is_assignee else set()
        if set(raw) - allowed:
            raise forbidden("Only the task's manager can change that.")
        if "status" in raw and raw["status"] not in ASSIGNEE_STATUSES:
            raise forbidden("Submit the task for review; the manager marks it completed.")

    data: dict = {}
    if "title" in raw:
        data["title"] = clean(raw["title"], 200)
    if "description" in raw:
        data["description"] = clean_text(raw["description"], 10000)
    for field in ("start_date", "due_date", "estimated_hours", "actual_hours"):
        if field in raw:
            data[field] = raw[field]
    if "priority" in raw:
        if raw["priority"] not in PRIORITIES:
            raise bad_request("Unknown priority.")
        data["priority"] = raw["priority"]
    start, due = data.get("start_date", task.start_date), data.get("due_date", task.due_date)
    if start and due and due < start:
        raise bad_request("The due date is before the start date.")
    new_project = project
    if "project_id" in raw:
        new_project = await get_visible_project(principal, oid(raw["project_id"], "project")) if raw["project_id"] else None
        if new_project and not (principal.can("tasks.manage") or can_manage_project(principal, new_project)):
            raise forbidden("You cannot move tasks into that project.")
        data["project_id"] = new_project.id if new_project else None
    if "assignee_id" in raw:
        assignee = oid_or_none(raw["assignee_id"], "assignee")
        if not assignee:
            raise bad_request("A task needs an assignee.")
        await active_employee(assignee, "assignee")
        await _ensure_member(principal, new_project, assignee)
        data["assignee_id"] = assignee
    elif "project_id" in raw and task.assignee_id:
        await _ensure_member(principal, new_project, task.assignee_id)

    now = utcnow()
    if "status" in raw and raw["status"] != task.status:
        if raw["status"] not in TASK_STATUSES:
            raise bad_request("Unknown status.")
        data.update({"status": raw["status"], "status_changed_at": now, "status_changed_by": principal.id,
                     "completed_at": now if raw["status"] == "completed" else None})

    before, after = changes(task.model_dump(), data)
    if not after:
        return (await task_rows([task], today_local(await company_tz())))[0]
    result = await Task.get_pymongo_collection().update_one(
        {"_id": task.id, "status": task.status}, {"$set": {**data, "updated_at": now}}
    )
    if result.modified_count != 1:
        raise conflict("This task changed while you were editing it. Reload and try again.")

    actor = await name_of(principal.id)
    summary = f"Updated {task.task_code}"
    if "status" in after:
        summary = f"{STATUS_LABELS[task.status]} → {STATUS_LABELS[data['status']]}"
    await audit(principal, "task.updated", "task", task.id, summary, before=before, after=after)

    link = f"/tasks/{task.id}"
    new_assignee = data.get("assignee_id")
    if new_assignee and new_assignee != task.assignee_id:
        await notify([new_assignee], "task_assigned", f"Task assigned to you: {data.get('title', task.title)}",
                     f"from {actor}", link, skip=principal.id)
        await notify([task.assignee_id], "task_reassigned", f"{task.title} was reassigned",
                     f"to {await name_of(new_assignee)}", link, skip=principal.id)
    current_assignee = new_assignee or task.assignee_id
    if "status" in after:
        if principal.id == current_assignee:
            if data["status"] in ("in_review", "blocked"):
                watchers = [task.assigned_by] + ([project.manager_id] if project else [])
                await notify(watchers, "task_status", f"{task.title}: {STATUS_LABELS[data['status']]}",
                             f"by {actor}", link, skip=principal.id)
        else:
            await notify([current_assignee], "task_status", f"{task.title}: {STATUS_LABELS[data['status']]}",
                         f"by {actor}", link, skip=principal.id)
    elif set(after) & MATERIAL_FIELDS and not new_assignee:
        await notify([current_assignee], "task_updated", f"{task.title} was updated",
                     f"{actor} changed " + ", ".join(sorted(set(after) & MATERIAL_FIELDS)).replace("_", " "),
                     link, skip=principal.id)
    return (await task_rows([await Task.get(task.id)], today_local(await company_tz())))[0]


@router.post("/{task_id}/review")
async def review(task_id: str, body: ReviewIn, principal: Principal = Depends(current_principal)):
    task, project = await get_visible_task(principal, task_id)
    if not can_manage(principal, task, project):
        raise forbidden("Only the task's manager can review it.")
    if task.status != "in_review":
        raise bad_request("This task is not waiting for review.")
    now = utcnow()
    approved = body.decision == "approve"
    status = "completed" if approved else "in_progress"
    result = await Task.get_pymongo_collection().update_one({"_id": task.id, "status": "in_review"}, {"$set": {
        "status": status, "status_changed_at": now, "status_changed_by": principal.id,
        "reviewed_by": principal.id, "reviewed_at": now, "completed_at": now if approved else None, "updated_at": now,
    }})
    if result.modified_count != 1:
        raise conflict("This task changed. Reload and try again.")
    comment = clean_text(body.comment, 2000)
    if comment:
        await TaskComment(task_id=task.id, author_id=principal.id, body=comment).insert()
    verdict = "approved" if approved else "sent back for changes"
    await audit(principal, "task.reviewed", "task", task.id, f"Review: {verdict}", reason=comment,
                before={"status": "in_review"}, after={"status": status})
    await notify([task.assignee_id], "task_review", f"{task.title} was {verdict}",
                 comment or f"by {await name_of(principal.id)}", f"/tasks/{task.id}", skip=principal.id)
    return await get_task(task_id, principal)


@router.post("/{task_id}/comments", status_code=201)
async def add_comment(task_id: str, body: CommentIn, principal: Principal = Depends(current_principal)):
    task, project = await get_visible_task(principal, task_id)
    comment = TaskComment(task_id=task.id, author_id=principal.id, body=clean_text(body.body, 5000))
    await comment.insert()
    await Task.get_pymongo_collection().update_one({"_id": task.id}, {"$set": {"updated_at": utcnow()}})
    # The conversation is between whoever does the task and whoever handed it out.
    await notify([task.assignee_id, task.assigned_by], "task_comment", f"New comment on {task.title}",
                 f"{await name_of(principal.id)}: {comment.body[:120]}", f"/tasks/{task.id}", skip=principal.id)
    people = await people_map([principal.id])
    return dump(comment, author=person(people, principal.id))


@router.post("/{task_id}/attachments", status_code=201)
async def upload_attachment(task_id: str, file: UploadFile = File(...), principal: Principal = Depends(current_principal)):
    task, project = await get_visible_task(principal, task_id)
    if task.assignee_id != principal.id and not can_manage(principal, task, project):
        raise forbidden("Only the assignee or the task's manager can attach files.")
    if len(task.attachments) >= 25:
        raise bad_request("A task can hold up to 25 attachments.")
    filename, stored, size = await save_attachment(file)
    attachment = Attachment(id=secrets.token_hex(8), filename=filename, stored_name=stored,
                            content_type=file.content_type or "application/octet-stream", size=size,
                            uploaded_by=principal.id)
    await Task.get_pymongo_collection().update_one(
        {"_id": task.id}, {"$push": {"attachments": attachment.model_dump(mode="python")}, "$set": {"updated_at": utcnow()}}
    )
    await audit(principal, "task.attachment_added", "task", task.id, f"Attached {filename}")
    return attachment.model_dump(mode="json", exclude={"stored_name"})


@router.get("/{task_id}/attachments/{attachment_id}")
async def download_attachment(task_id: str, attachment_id: str, principal: Principal = Depends(current_principal)):
    task, _ = await get_visible_task(principal, task_id)
    attachment = next((a for a in task.attachments if a.id == attachment_id), None)
    if not attachment:
        raise not_found("Attachment")
    # Always downloaded, never rendered inline, so an uploaded file cannot run in the app's origin.
    return FileResponse(attachment_path(attachment.stored_name), filename=attachment.filename,
                        media_type="application/octet-stream")


@router.delete("/{task_id}/attachments/{attachment_id}")
async def delete_attachment(task_id: str, attachment_id: str, principal: Principal = Depends(current_principal)):
    task, project = await get_visible_task(principal, task_id)
    attachment = next((a for a in task.attachments if a.id == attachment_id), None)
    if not attachment:
        raise not_found("Attachment")
    if attachment.uploaded_by != principal.id and not can_manage(principal, task, project):
        raise forbidden()
    await Task.get_pymongo_collection().update_one({"_id": task.id}, {"$pull": {"attachments": {"id": attachment_id}}})
    (upload_root() / "attachments" / attachment.stored_name).unlink(missing_ok=True)
    await audit(principal, "task.attachment_removed", "task", task.id, f"Removed attachment {attachment.filename}")
    return {"ok": True}
