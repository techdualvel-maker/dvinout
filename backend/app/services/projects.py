from beanie import PydanticObjectId

from app.core.deps import Principal
from app.core.errors import not_found
from app.models import Project, ProjectMember, Task


async def progress_for(project_ids: list[PydanticObjectId]) -> dict[str, dict]:
    """Progress always comes from the tasks themselves, so it can never disagree with them.

    Cancelled tasks do not count; progress = completed / remaining tasks.
    """
    result = {str(p): {"task_total": 0, "task_completed": 0, "task_open": 0, "progress": 0} for p in project_ids}
    if not project_ids:
        return result
    async for row in await Task.get_pymongo_collection().aggregate([
        {"$match": {"project_id": {"$in": project_ids}, "status": {"$ne": "cancelled"}}},
        {"$group": {
            "_id": "$project_id",
            "total": {"$sum": 1},
            "completed": {"$sum": {"$cond": [{"$eq": ["$status", "completed"]}, 1, 0]}},
        }},
    ]):
        total, done = row["total"], row["completed"]
        result[str(row["_id"])] = {
            "task_total": total, "task_completed": done, "task_open": total - done,
            "progress": round(done * 100 / total) if total else 0,
        }
    return result


async def member_ids(project_id: PydanticObjectId) -> set[PydanticObjectId]:
    return {m.employee_id for m in await ProjectMember.find({"project_id": project_id}).to_list()}


async def visible_project_ids(principal: Principal) -> list[PydanticObjectId] | None:
    """None means every project."""
    if principal.can("projects.view_all", "projects.manage"):
        return None
    member_of = {m.project_id for m in await ProjectMember.find({"employee_id": principal.id}).to_list()}
    managed = {p.id for p in await Project.find({"manager_id": principal.id}).to_list()}
    return list(member_of | managed)


async def get_visible_project(principal: Principal, project_id: PydanticObjectId) -> Project:
    project = await Project.get(project_id)
    if not project:
        raise not_found("Project")
    visible = await visible_project_ids(principal)
    if visible is not None and project.id not in visible:
        raise not_found("Project")
    return project


def can_manage_project(principal: Principal, project: Project) -> bool:
    return principal.can("projects.manage") or project.manager_id == principal.id
