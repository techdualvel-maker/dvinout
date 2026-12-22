from beanie import PydanticObjectId

from app.core.deps import Principal
from app.core.errors import bad_request, forbidden, not_found
from app.core.utils import normalize_email, phone_key, regex_exact
from app.models import Lead, LeadActivity, PipelineStage


def lead_scope(principal: Principal) -> dict:
    """The leads this person may see, as a query."""
    if principal.can("leads.view_all"):
        return {}
    if principal.can("leads.view_own"):
        return {"assigned_to": principal.id}
    raise forbidden("You do not have access to leads.")


async def get_visible_lead(principal: Principal, lead_id: PydanticObjectId) -> Lead:
    lead = await Lead.find_one({"_id": lead_id, "archived": False, **lead_scope(principal)})
    if not lead:
        raise not_found("Lead")
    return lead


async def stages() -> list[PipelineStage]:
    return await PipelineStage.find_all().sort("order").to_list()


async def stage_map() -> dict[str, PipelineStage]:
    return {s.key: s for s in await stages()}


async def valid_status(key: str) -> PipelineStage:
    stage = (await stage_map()).get(key)
    if not stage or not stage.active:
        raise bad_request("Unknown lead status.")
    return stage


async def log_activity(lead: Lead, actor_id, type_: str, summary: str, **fields) -> LeadActivity:
    activity = LeadActivity(lead_id=lead.id, type=type_, summary=summary, actor_id=actor_id, **fields)
    await activity.insert()
    return activity


async def refresh_next_follow_up(lead_id: PydanticObjectId) -> None:
    """The lead's next follow-up is always its earliest open follow-up."""
    nxt = await LeadActivity.find(
        {"lead_id": lead_id, "type": "follow_up", "done": False}
    ).sort("due_at").first_or_none()
    await Lead.get_pymongo_collection().update_one(
        {"_id": lead_id}, {"$set": {"next_follow_up_at": nxt.due_at if nxt else None}}
    )


async def find_duplicates(
    *, phone: str | None, email: str | None, name: str | None, company: str | None,
    exclude: PydanticObjectId | None = None,
) -> list[Lead]:
    ors = []
    key = phone_key(phone)
    if key:
        ors.append({"phone_key": key})
    email = normalize_email(email)
    if email:
        ors.append({"email": email})
    if name and company:
        ors.append({"name": regex_exact(name.strip()), "company": regex_exact(company.strip())})
    if not ors:
        return []
    query: dict = {"$or": ors, "archived": False}
    if exclude:
        query["_id"] = {"$ne": exclude}
    return await Lead.find(query).limit(5).to_list()
