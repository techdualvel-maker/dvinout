from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from app.core.db import next_code
from app.core.deps import Principal, current_principal, require
from app.core.errors import bad_request, forbidden, not_found
from app.core.utils import clean, clean_text, dump, normalize_email, oid, oid_or_none, page_params, regex_contains, utcnow, valid_email
from app.models import Client, ClientActivity, Lead, Project
from app.models.sales import CLIENT_STATUSES
from app.services.audit import audit, changes
from app.services.notify import notify
from app.services.people import active_employee, people_map, person
from app.services.projects import progress_for

router = APIRouter(prefix="/api/clients", tags=["clients"])

STATUS_LABELS = {"active": "Active", "on_hold": "On Hold", "completed": "Completed", "inactive": "Inactive"}


class ClientIn(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    contact_person: str | None = Field(default=None, max_length=100)
    phone: str | None = Field(default=None, max_length=30)
    email: str | None = Field(default=None, max_length=120)
    address: str | None = Field(default=None, max_length=300)
    website: str | None = Field(default=None, max_length=200)
    account_manager_id: str | None = None
    services: list[str] = Field(default_factory=list)
    status: str = "active"


class ClientPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    contact_person: str | None = Field(default=None, max_length=100)
    phone: str | None = Field(default=None, max_length=30)
    email: str | None = Field(default=None, max_length=120)
    address: str | None = Field(default=None, max_length=300)
    website: str | None = Field(default=None, max_length=200)
    account_manager_id: str | None = None
    services: list[str] | None = None
    status: str | None = None


class ClientActivityIn(BaseModel):
    type: str = Field(pattern="^(note|call|meeting|email)$")
    summary: str = Field(min_length=1, max_length=200)
    body: str | None = Field(default=None, max_length=5000)


def client_scope(principal: Principal) -> dict:
    if principal.can("clients.view_all"):
        return {}
    return {"account_manager_id": principal.id}


def can_edit(principal: Principal, client: Client) -> bool:
    return principal.can("clients.manage") or client.account_manager_id == principal.id


async def get_visible(principal: Principal, client_id: str) -> Client:
    client = await Client.find_one({"_id": oid(client_id), **client_scope(principal)})
    if not client:
        raise not_found("Client")
    return client


def _fields(data: dict) -> dict:
    out = {}
    for field, size in (("name", 120), ("contact_person", 100), ("phone", 30), ("address", 300), ("website", 200)):
        if field in data:
            out[field] = clean(data[field], size)
    if "name" in data and not out["name"]:
        raise bad_request("Client name is required.")
    if "email" in data:
        email = normalize_email(data["email"])
        if email and not valid_email(email):
            raise bad_request("Enter a valid email address.")
        out["email"] = email
    if data.get("services") is not None:
        out["services"] = sorted({s for s in (clean(x, 100) for x in data["services"]) if s})
    if data.get("status") is not None:
        if data["status"] not in CLIENT_STATUSES:
            raise bad_request("Unknown client status.")
        out["status"] = data["status"]
    return out


async def client_rows(clients: list[Client]) -> list[dict]:
    people = await people_map(c.account_manager_id for c in clients)
    counts = {}
    async for row in await Project.get_pymongo_collection().aggregate([
        {"$match": {"client_id": {"$in": [c.id for c in clients]}}},
        {"$group": {"_id": "$client_id", "n": {"$sum": 1}}},
    ]):
        counts[str(row["_id"])] = row["n"]
    return [dump(c, account_manager=person(people, c.account_manager_id), project_count=counts.get(str(c.id), 0),
                 deal_value=sum(d.value for d in c.deals)) for c in clients]


@router.get("")
async def list_clients(
    principal: Principal = Depends(current_principal),
    q: str | None = None,
    status: str | None = None,
    account_manager_id: str | None = None,
    page: int = 1,
    page_size: int = 25,
):
    query: dict = client_scope(principal)
    if q:
        query["$or"] = [{"name": regex_contains(q)}, {"contact_person": regex_contains(q)}, {"email": regex_contains(q)},
                        {"phone": regex_contains(q)}, {"client_code": regex_contains(q)}]
    if status:
        query["status"] = status
    if account_manager_id and principal.can("clients.view_all"):
        query["account_manager_id"] = oid(account_manager_id)
    skip, limit = page_params(page, page_size)
    total = await Client.find(query).count()
    clients = await Client.find(query).sort("name").skip(skip).limit(limit).to_list()
    return {"items": await client_rows(clients), "total": total, "page": page, "page_size": limit}


@router.get("/options")
async def client_options(principal: Principal = Depends(current_principal)):
    """Names for pickers such as the project form."""
    if not principal.can("clients.view_all", "projects.manage", "projects.view_all"):
        query = {"account_manager_id": principal.id}
    else:
        query = {}
    clients = await Client.find(query).sort("name").to_list()
    return [{"id": str(c.id), "name": c.name, "client_code": c.client_code, "status": c.status} for c in clients]


@router.post("", status_code=201)
async def create_client(body: ClientIn, principal: Principal = Depends(require("clients.manage"))):
    data = _fields(body.model_dump())
    manager = oid_or_none(body.account_manager_id, "account manager")
    await active_employee(manager, "account manager")
    client = Client(client_code=await next_code("CL"), **data, account_manager_id=manager, created_by=principal.id)
    await client.insert()
    await ClientActivity(client_id=client.id, type="created", summary="Client created", actor_id=principal.id).insert()
    if manager and manager != principal.id:
        await notify([manager], "client_assigned", "You are the account manager for a new client", client.name,
                     f"/clients/{client.id}")
    await audit(principal, "client.created", "client", client.id, f"Created client {client.name} ({client.client_code})")
    return (await client_rows([client]))[0]


@router.get("/{client_id}")
async def get_client(client_id: str, principal: Principal = Depends(current_principal)):
    client = await get_visible(principal, client_id)
    row = (await client_rows([client]))[0]
    activities = await ClientActivity.find({"client_id": client.id}).sort("-created_at").to_list()
    leads = await Lead.find({"$or": [{"client_id": client.id}, {"_id": client.related_lead_id}]}).sort("-created_at").to_list()
    projects = await Project.find({"client_id": client.id}).sort("-created_at").to_list()
    progress = await progress_for([p.id for p in projects])
    people = await people_map([a.actor_id for a in activities] + [l.assigned_to for l in leads] + [p.manager_id for p in projects])
    row["activities"] = [dump(a, actor=person(people, a.actor_id)) for a in activities]
    row["leads"] = [{"id": str(l.id), "lead_code": l.lead_code, "name": l.name, "status": l.status, "value": l.value,
                     "assignee": person(people, l.assigned_to), "is_origin": l.id == client.related_lead_id}
                    for l in leads]
    row["projects"] = [{"id": str(p.id), "project_code": p.project_code, "name": p.name, "status": p.status,
                        "deadline": p.deadline, "manager": person(people, p.manager_id), **progress[str(p.id)]}
                       for p in projects]
    row["can_edit"] = can_edit(principal, client)
    row["can_reassign"] = principal.can("clients.manage")
    return row


@router.patch("/{client_id}")
async def update_client(client_id: str, body: ClientPatch, principal: Principal = Depends(current_principal)):
    client = await get_visible(principal, client_id)
    if not can_edit(principal, client):
        raise forbidden()
    raw = body.model_dump(exclude_unset=True)
    data = _fields(raw)
    if "account_manager_id" in raw:
        if not principal.can("clients.manage"):
            raise forbidden("Only a client manager can change the account manager.")
        manager = oid_or_none(raw["account_manager_id"], "account manager")
        await active_employee(manager, "account manager")
        data["account_manager_id"] = manager
    before, after = changes(client.model_dump(), data)
    if not after:
        return (await client_rows([client]))[0]
    await Client.get_pymongo_collection().update_one({"_id": client.id}, {"$set": {**data, "updated_at": utcnow()}})
    if "status" in after:
        await ClientActivity(client_id=client.id, type="status_change", actor_id=principal.id,
                             from_status=client.status, to_status=data["status"],
                             summary=f"{STATUS_LABELS[client.status]} → {STATUS_LABELS[data['status']]}").insert()
    if "account_manager_id" in after and data["account_manager_id"]:
        await notify([data["account_manager_id"]], "client_assigned", "You are now the account manager",
                     client.name, f"/clients/{client.id}", skip=principal.id)
    edited = [k for k in after if k != "status"]
    if edited:
        await ClientActivity(client_id=client.id, type="edited", actor_id=principal.id,
                             summary="Updated " + ", ".join(sorted(edited)).replace("_", " ")).insert()
    await audit(principal, "client.updated", "client", client.id, f"Updated client {client.name}", before=before, after=after)
    return (await client_rows([await Client.get(client.id)]))[0]


@router.post("/{client_id}/activities", status_code=201)
async def add_activity(client_id: str, body: ClientActivityIn, principal: Principal = Depends(current_principal)):
    client = await get_visible(principal, client_id)
    if not can_edit(principal, client):
        raise forbidden()
    activity = ClientActivity(client_id=client.id, type=body.type, summary=clean(body.summary, 200),
                              body=clean_text(body.body, 5000), actor_id=principal.id)
    await activity.insert()
    await Client.get_pymongo_collection().update_one({"_id": client.id}, {"$set": {"updated_at": utcnow()}})
    return dump(activity)
