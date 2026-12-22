from typing import Iterable

from beanie import PydanticObjectId

from app.core.errors import bad_request
from app.core.permissions import Role
from app.models import Employee, User
from app.services.company import permissions_for


async def people_map(ids: Iterable[PydanticObjectId | None]) -> dict[str, dict]:
    """Small name cards for the people referenced on a page, keyed by id."""
    unique = list({i for i in ids if i})
    if not unique:
        return {}
    employees = await Employee.find({"_id": {"$in": unique}}).to_list()
    return {
        str(e.id): {"id": str(e.id), "name": e.full_name, "code": e.employee_code, "photo_url": e.photo_url}
        for e in employees
    }


def person(people: dict[str, dict], person_id: PydanticObjectId | None) -> dict | None:
    return people.get(str(person_id)) if person_id else None


async def name_of(person_id: PydanticObjectId | None) -> str:
    if not person_id:
        return "Nobody"
    employee = await Employee.get(person_id)
    return employee.full_name if employee else "Unknown"


async def users_with_permission(perm: str) -> list[PydanticObjectId]:
    """Active users whose role grants `perm`, e.g. everyone who approves leave."""
    roles = [r for r in Role if perm in await permissions_for(r)]
    users = await User.find({"role": {"$in": [str(r) for r in roles]}, "is_active": True}).to_list()
    return [u.id for u in users]


async def active_employee(person_id: PydanticObjectId | None, what: str = "person") -> Employee | None:
    """Looks up someone being assigned to something; they must have an active account."""
    if person_id is None:
        return None
    user = await User.get(person_id)
    employee = await Employee.get(person_id)
    if not user or not employee or not user.is_active:
        raise bad_request(f"Pick an active employee as the {what}.")
    return employee
