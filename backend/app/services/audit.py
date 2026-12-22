from datetime import date, datetime
from typing import Any

from beanie import PydanticObjectId
from pydantic import BaseModel

from app.models import AuditLog, Employee


def _plain(value: Any) -> Any:
    if isinstance(value, PydanticObjectId):
        return str(value)
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, BaseModel):
        return value.model_dump(mode="json")
    if isinstance(value, list):
        return [_plain(v) for v in value]
    if isinstance(value, dict):
        return {k: _plain(v) for k, v in value.items()}
    return value


def changes(before: dict, after: dict) -> tuple[dict, dict]:
    """Only the fields that actually changed, as JSON-safe values."""
    keys = [k for k in after if _plain(before.get(k)) != _plain(after.get(k))]
    return {k: _plain(before.get(k)) for k in keys}, {k: _plain(after[k]) for k in keys}


async def audit(
    actor: Any,
    action: str,
    entity_type: str,
    entity_id: Any,
    summary: str,
    *,
    before: dict | None = None,
    after: dict | None = None,
    reason: str | None = None,
) -> None:
    """Writes one audit entry. `actor` is a Principal, or None for the system."""
    actor_id, actor_name = None, "System"
    if actor is not None:
        actor_id = actor.id
        employee = await Employee.get(actor.id)
        actor_name = employee.full_name if employee else actor.user.email
    await AuditLog(
        actor_id=actor_id,
        actor_name=actor_name,
        action=action,
        entity_type=entity_type,
        entity_id=str(entity_id),
        summary=summary,
        before=_plain(before) if before else None,
        after=_plain(after) if after else None,
        reason=reason,
    ).insert()
