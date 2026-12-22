from fastapi import APIRouter, Depends

from app.core.deps import Principal, current_principal
from app.core.errors import not_found
from app.core.utils import dump, oid, page_params, utcnow
from app.models import Notification

router = APIRouter(prefix="/api/notifications", tags=["notifications"])


@router.get("")
async def list_notifications(
    principal: Principal = Depends(current_principal), unread: bool = False, page: int = 1, page_size: int = 30
):
    query: dict = {"user_id": principal.id}
    if unread:
        query["read_at"] = None
    skip, limit = page_params(page, page_size)
    items = await Notification.find(query).sort("-created_at").skip(skip).limit(limit).to_list()
    return {
        "items": [dump(n) for n in items],
        "total": await Notification.find(query).count(),
        "unread": await Notification.find({"user_id": principal.id, "read_at": None}).count(),
        "page": page, "page_size": limit,
    }


@router.get("/unread-count")
async def unread_count(principal: Principal = Depends(current_principal)):
    return {"unread": await Notification.find({"user_id": principal.id, "read_at": None}).count()}


@router.post("/{notification_id}/read")
async def mark_read(notification_id: str, principal: Principal = Depends(current_principal)):
    result = await Notification.get_pymongo_collection().update_one(
        {"_id": oid(notification_id), "user_id": principal.id, "read_at": None}, {"$set": {"read_at": utcnow()}}
    )
    if result.matched_count == 0 and not await Notification.find_one({"_id": oid(notification_id), "user_id": principal.id}):
        raise not_found("Notification")
    return {"ok": True}


@router.post("/read-all")
async def mark_all_read(principal: Principal = Depends(current_principal)):
    result = await Notification.get_pymongo_collection().update_many(
        {"user_id": principal.id, "read_at": None}, {"$set": {"read_at": utcnow()}}
    )
    return {"marked": result.modified_count}
