import csv
import io
from datetime import datetime
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, File, Form, UploadFile
from pydantic import BaseModel, Field
from pymongo.errors import DuplicateKeyError

from app.core.db import next_code
from app.core.deps import Principal, current_principal, require
from app.core.errors import AppError, bad_request, conflict, forbidden, not_found
from app.core.utils import (
    clean, clean_text, csv_response, dump, local_day_bounds, normalize_email, normalize_phone, oid, oid_or_none,
    page_params, phone_key, regex_contains, to_utc, today_local, utcnow, valid_email,
)
from app.models import Client, ClientActivity, Deal, Lead, LeadActivity, Option, User
from app.models.sales import PRIORITIES
from app.services.audit import audit, changes
from app.services.company import company_tz
from app.services.leads import (
    find_duplicates, get_visible_lead, lead_scope, log_activity, refresh_next_follow_up, stage_map, stages,
    valid_status,
)
from app.services.notify import notify
from app.services.people import active_employee, name_of, people_map, person

router = APIRouter(prefix="/api/leads", tags=["leads"])

EDITABLE = ("name", "company", "phone", "email", "source", "service", "priority", "value", "notes", "lost_reason")


class LeadIn(BaseModel):
    name: str = Field(min_length=1, max_length=100)
    company: str | None = Field(default=None, max_length=100)
    phone: str | None = Field(default=None, max_length=30)
    email: str | None = Field(default=None, max_length=120)
    source: str | None = Field(default=None, max_length=60)
    service: str | None = Field(default=None, max_length=100)
    assigned_to: str | None = None
    priority: str = "medium"
    value: float = Field(default=0, ge=0)
    status: str = "new"
    notes: str | None = Field(default=None, max_length=5000)
    next_follow_up_at: datetime | None = None
    force: bool = False  # create even though it looks like a duplicate


class LeadPatch(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=100)
    company: str | None = Field(default=None, max_length=100)
    phone: str | None = Field(default=None, max_length=30)
    email: str | None = Field(default=None, max_length=120)
    source: str | None = Field(default=None, max_length=60)
    service: str | None = Field(default=None, max_length=100)
    priority: str | None = None
    value: float | None = Field(default=None, ge=0)
    status: str | None = None
    notes: str | None = Field(default=None, max_length=5000)
    lost_reason: str | None = Field(default=None, max_length=300)


class AssignIn(BaseModel):
    assigned_to: str


class ActivityIn(BaseModel):
    type: str = Field(pattern="^(note|call|meeting)$")
    summary: str = Field(min_length=1, max_length=200)
    body: str | None = Field(default=None, max_length=5000)


class FollowUpIn(BaseModel):
    summary: str = Field(min_length=1, max_length=200)
    due_at: datetime
    body: str | None = Field(default=None, max_length=2000)


class FollowUpPatch(BaseModel):
    done: bool


class ConvertIn(BaseModel):
    client_id: str | None = None  # attach the deal to an existing client instead
    name: str | None = Field(default=None, max_length=120)
    contact_person: str | None = Field(default=None, max_length=100)
    phone: str | None = Field(default=None, max_length=30)
    email: str | None = Field(default=None, max_length=120)
    address: str | None = Field(default=None, max_length=300)
    website: str | None = Field(default=None, max_length=200)
    account_manager_id: str | None = None
    services: list[str] = Field(default_factory=list)


def _contact_fields(data: dict) -> dict:
    out = {}
    for field, size in (("name", 100), ("company", 100), ("source", 60), ("service", 100), ("lost_reason", 300)):
        if field in data:
            out[field] = clean(data[field], size)
    if "notes" in data:
        out["notes"] = clean_text(data["notes"], 5000)
    if "phone" in data:
        raw = clean(data["phone"], 30)
        if raw and not normalize_phone(raw):
            raise bad_request("Enter a valid phone number.")
        out["phone"], out["phone_key"] = raw, phone_key(raw)
    if "email" in data:
        email = normalize_email(data["email"])
        if email and not valid_email(email):
            raise bad_request("Enter a valid email address.")
        out["email"] = email
    if "priority" in data and data["priority"] is not None:
        if data["priority"] not in PRIORITIES:
            raise bad_request("Unknown priority.")
        out["priority"] = data["priority"]
    if "value" in data and data["value"] is not None:
        out["value"] = float(data["value"])
    if out.get("name") == "" or ("name" in data and not out.get("name")):
        raise bad_request("Lead name is required.")
    return out


async def lead_rows(leads: list[Lead]) -> list[dict]:
    people = await people_map([l.assigned_to for l in leads] + [l.created_by for l in leads])
    return [dump(l, assignee=person(people, l.assigned_to), creator=person(people, l.created_by)) for l in leads]


def _status_change_fields(stage, now: datetime) -> dict:
    return {"won_at": now if stage.kind == "won" else None}


# ---------- reference data ----------


@router.get("/meta")
async def meta(principal: Principal = Depends(current_principal)):
    options = await Option.find({"active": True}).sort("order").to_list()
    return {
        "stages": [dump(s) for s in await stages()],
        "sources": [o.label for o in options if o.kind == "lead_source"],
        "services": [o.label for o in options if o.kind == "service"],
        "priorities": PRIORITIES,
    }


# ---------- list, search, export ----------


async def _list_query(principal: Principal, f: "LeadFilters") -> dict:
    """Every filter except status, which list_leads applies after counting the status tabs."""
    query: dict = {"archived": False, **lead_scope(principal)}
    if f.q:
        q = f.q.strip()
        query["$or"] = [{"name": regex_contains(q)}, {"company": regex_contains(q)}, {"email": regex_contains(q)},
                        {"phone": regex_contains(q)}, {"lead_code": regex_contains(q)}]
    if f.assigned_to and principal.can("leads.view_all"):
        query["assigned_to"] = None if f.assigned_to == "none" else oid(f.assigned_to)
    for field in ("source", "priority", "service"):
        if getattr(f, field):
            query[field] = getattr(f, field)
    tz = await company_tz()
    if f.created_from:
        query.setdefault("created_at", {})["$gte"] = local_day_bounds(f.created_from, tz)[0]
    if f.created_to:
        query.setdefault("created_at", {})["$lt"] = local_day_bounds(f.created_to, tz)[1]
    follow = f.follow_up
    if follow:
        now = utcnow()
        start, end = local_day_bounds(today_local(tz), tz)
        query["next_follow_up_at"] = {
            "overdue": {"$lt": now},
            "today": {"$gte": start, "$lt": end},
            "upcoming": {"$gte": now},
            "none": None,
        }.get(follow, {"$ne": None})
    return query


class LeadFilters(BaseModel):
    q: str | None = None
    status: str | None = None
    assigned_to: str | None = None
    source: str | None = None
    priority: str | None = None
    service: str | None = None
    follow_up: str | None = None  # overdue | today | upcoming | none
    created_from: str | None = None
    created_to: str | None = None


@router.get("")
async def list_leads(
    filters: LeadFilters = Depends(),
    principal: Principal = Depends(current_principal),
    sort: str = "-updated_at",
    page: int = 1,
    page_size: int = 25,
):
    query = await _list_query(principal, filters)
    status = filters.status
    # Tab counts use every filter except the status itself.
    counts = {}
    async for row in await Lead.get_pymongo_collection().aggregate(
        [{"$match": query}, {"$group": {"_id": "$status", "n": {"$sum": 1}}}]
    ):
        counts[row["_id"]] = row["n"]
    if status:
        query["status"] = status
    sort_field = sort if sort.lstrip("-") in ("updated_at", "created_at", "value", "name", "next_follow_up_at") else "-updated_at"
    skip, limit = page_params(page, page_size)
    total = await Lead.find(query).count()
    leads = await Lead.find(query).sort(sort_field).skip(skip).limit(limit).to_list()
    return {
        "items": await lead_rows(leads),
        "total": total, "page": page, "page_size": limit,
        "counts": {"all": sum(counts.values()), **counts},
    }


@router.get("/export")
async def export_leads(filters: LeadFilters = Depends(), principal: Principal = Depends(require("leads.export"))):
    query = await _list_query(principal, filters)
    if filters.status:
        query["status"] = filters.status
    leads = await Lead.find(query).sort("-created_at").limit(20000).to_list()
    people = await people_map(l.assigned_to for l in leads)
    labels = {k: s.label for k, s in (await stage_map()).items()}
    tz = await company_tz()
    await audit(principal, "lead.exported", "lead", "-", f"Exported {len(leads)} leads")

    def when(moment):
        return moment.astimezone(ZoneInfo(tz)).strftime("%Y-%m-%d %H:%M") if moment else ""

    return csv_response(
        f"leads-{today_local(tz)}.csv",
        ["Lead ID", "Name", "Company", "Phone", "Email", "Source", "Service", "Assigned to", "Priority",
         "Estimated value", "Status", "Next follow-up", "Notes", "Created", "Updated"],
        ([l.lead_code, l.name, l.company, l.phone, l.email, l.source, l.service,
          (people.get(str(l.assigned_to)) or {}).get("name"), l.priority, l.value, labels.get(l.status, l.status),
          when(l.next_follow_up_at), l.notes, when(l.created_at), when(l.updated_at)] for l in leads),
    )


@router.get("/duplicates")
async def duplicates(
    principal: Principal = Depends(current_principal),
    phone: str | None = None, email: str | None = None, name: str | None = None, company: str | None = None,
    exclude: str | None = None,
):
    lead_scope(principal)
    found = await find_duplicates(phone=phone, email=email, name=name, company=company,
                                  exclude=oid_or_none(exclude))
    people = await people_map(l.assigned_to for l in found)
    # Show enough to recognise the record, even when it belongs to someone else.
    return [{"id": str(l.id), "lead_code": l.lead_code, "name": l.name, "company": l.company, "status": l.status,
             "assignee": person(people, l.assigned_to)} for l in found]


# ---------- create, read, update ----------


@router.post("", status_code=201)
async def create_lead(body: LeadIn, principal: Principal = Depends(current_principal)):
    lead_scope(principal)
    data = _contact_fields(body.model_dump())
    stage = await valid_status(body.status)
    assigned = oid_or_none(body.assigned_to, "assignee") or principal.id
    if assigned != principal.id:
        if not principal.can("leads.assign"):
            raise forbidden("You can only create leads for yourself.")
        await active_employee(assigned, "assignee")

    if not body.force:
        dupes = await find_duplicates(phone=data.get("phone"), email=data.get("email"),
                                      name=data.get("name"), company=data.get("company"))
        if dupes:
            raise AppError(409, f"This looks like an existing lead: {dupes[0].name} ({dupes[0].lead_code}).",
                           "POSSIBLE_DUPLICATE")

    now = utcnow()
    lead = Lead(lead_code=await next_code("LD", 5), **data, status=stage.key, assigned_to=assigned,
                created_by=principal.id, **_status_change_fields(stage, now))
    await lead.insert()
    await log_activity(lead, principal.id, "created", f"Lead created as {stage.label}")
    if body.next_follow_up_at:
        due = to_utc(body.next_follow_up_at, await company_tz())
        await log_activity(lead, principal.id, "follow_up", "Follow up", due_at=due)
        await refresh_next_follow_up(lead.id)
    if assigned != principal.id:
        await notify([assigned], "lead_assigned", "New lead assigned to you", f"{lead.name} ({lead.lead_code})",
                     f"/leads?open={lead.id}")
    await audit(principal, "lead.created", "lead", lead.id, f"Created lead {lead.name} ({lead.lead_code})")
    return (await lead_rows([await Lead.get(lead.id)]))[0]


@router.get("/follow-ups")
async def follow_ups(
    principal: Principal = Depends(current_principal),
    when: str = "today",  # overdue | today | upcoming | all
    scope: str = "mine",
    include_done: bool = False,
):
    lead_query: dict = {"archived": False, **lead_scope(principal)}
    if scope == "mine":
        lead_query["assigned_to"] = principal.id
    leads = {str(l.id): l for l in await Lead.find(lead_query).to_list()}
    query: dict = {"type": "follow_up", "lead_id": {"$in": [l.id for l in leads.values()]}}
    if not include_done:
        query["done"] = False
    tz = await company_tz()
    start, end = local_day_bounds(today_local(tz), tz)
    now = utcnow()
    if when == "overdue":
        query["due_at"] = {"$lt": now}
    elif when == "today":
        query["due_at"] = {"$gte": start, "$lt": end}
    elif when == "upcoming":
        query["due_at"] = {"$gte": now}
    items = await LeadActivity.find(query).sort("due_at").limit(300).to_list()
    people = await people_map([l.assigned_to for l in leads.values()])
    return [dump(a, lead={"id": str(a.lead_id), "name": leads[str(a.lead_id)].name,
                          "company": leads[str(a.lead_id)].company, "status": leads[str(a.lead_id)].status,
                          "assignee": person(people, leads[str(a.lead_id)].assigned_to)})
            for a in items]


@router.get("/{lead_id}")
async def get_lead(lead_id: str, principal: Principal = Depends(current_principal)):
    lead = await get_visible_lead(principal, oid(lead_id))
    activities = await LeadActivity.find({"lead_id": lead.id}).sort("-created_at").to_list()
    people = await people_map([a.actor_id for a in activities])
    row = (await lead_rows([lead]))[0]
    row["activities"] = [dump(a, actor=person(people, a.actor_id)) for a in activities if a.type != "follow_up"]
    row["follow_ups"] = sorted(
        [dump(a, actor=person(people, a.actor_id)) for a in activities if a.type == "follow_up"],
        key=lambda f: (f["done"], f["due_at"] or ""),
    )
    client = await Client.get(lead.client_id) if lead.client_id else None
    row["client"] = {"id": str(client.id), "name": client.name, "client_code": client.client_code} if client else None
    row["duplicates"] = [
        {"id": str(d.id), "lead_code": d.lead_code, "name": d.name, "company": d.company}
        for d in await find_duplicates(phone=lead.phone, email=lead.email, name=lead.name,
                                       company=lead.company, exclude=lead.id)
    ]
    row["can_assign"] = principal.can("leads.assign")
    row["can_convert"] = (await stage_map()).get(lead.status) is not None and \
        (await stage_map())[lead.status].kind == "won" and lead.client_id is None
    return row


@router.patch("/{lead_id}")
async def update_lead(lead_id: str, body: LeadPatch, principal: Principal = Depends(current_principal)):
    lead = await get_visible_lead(principal, oid(lead_id))
    raw = body.model_dump(exclude_unset=True)
    data = _contact_fields({k: v for k, v in raw.items() if k in EDITABLE})
    now = utcnow()
    status_note = None
    if "status" in raw and raw["status"] != lead.status:
        stage = await valid_status(raw["status"])
        old = (await stage_map()).get(lead.status)
        data["status"] = stage.key
        data.update(_status_change_fields(stage, now))
        status_note = (old.label if old else lead.status, stage)

    before, after = changes(lead.model_dump(), data)
    if not after:
        return (await lead_rows([lead]))[0]
    await Lead.get_pymongo_collection().update_one({"_id": lead.id}, {"$set": {**data, "updated_at": now}})
    if status_note:
        old_label, stage = status_note
        await log_activity(lead, principal.id, "status_change", f"{old_label} → {stage.label}",
                           from_status=lead.status, to_status=stage.key)
        if lead.assigned_to and lead.assigned_to != principal.id:
            await notify([lead.assigned_to], "lead_status", f"{lead.name} moved to {stage.label}",
                         f"by {await name_of(principal.id)}", f"/leads?open={lead.id}")
    other = {k: v for k, v in after.items() if k not in ("status", "won_at")}
    if other:
        await log_activity(lead, principal.id, "edited", "Updated " + ", ".join(sorted(other)).replace("_", " "))
    await audit(principal, "lead.updated", "lead", lead.id, f"Updated lead {lead.name}", before=before, after=after)
    return (await lead_rows([await Lead.get(lead.id)]))[0]


@router.post("/{lead_id}/assign")
async def assign(lead_id: str, body: AssignIn, principal: Principal = Depends(require("leads.assign"))):
    lead = await get_visible_lead(principal, oid(lead_id))
    employee = await active_employee(oid(body.assigned_to, "assignee"), "assignee")
    if lead.assigned_to == employee.id:
        return (await lead_rows([lead]))[0]
    previous = await name_of(lead.assigned_to)
    await Lead.get_pymongo_collection().update_one(
        {"_id": lead.id}, {"$set": {"assigned_to": employee.id, "updated_at": utcnow()}}
    )
    await log_activity(lead, principal.id, "assignment", f"Assigned to {employee.full_name}")
    await notify([employee.id], "lead_assigned", "Lead assigned to you", f"{lead.name} ({lead.lead_code})",
                 f"/leads?open={lead.id}", skip=principal.id)
    await audit(principal, "lead.assigned", "lead", lead.id, f"Reassigned {lead.name}",
                before={"assigned_to": previous}, after={"assigned_to": employee.full_name})
    return (await lead_rows([await Lead.get(lead.id)]))[0]


@router.delete("/{lead_id}")
async def archive(lead_id: str, principal: Principal = Depends(require("leads.delete"))):
    """Leads are archived, never erased, so their history stays in the audit trail."""
    lead = await get_visible_lead(principal, oid(lead_id))
    await Lead.get_pymongo_collection().update_one({"_id": lead.id}, {"$set": {"archived": True, "updated_at": utcnow()}})
    await audit(principal, "lead.archived", "lead", lead.id, f"Archived lead {lead.name} ({lead.lead_code})")
    return {"ok": True}


# ---------- activities and follow-ups ----------


@router.post("/{lead_id}/activities", status_code=201)
async def add_activity(lead_id: str, body: ActivityIn, principal: Principal = Depends(current_principal)):
    lead = await get_visible_lead(principal, oid(lead_id))
    activity = await log_activity(lead, principal.id, body.type, clean(body.summary, 200),
                                  body=clean_text(body.body, 5000))
    await Lead.get_pymongo_collection().update_one({"_id": lead.id}, {"$set": {"updated_at": utcnow()}})
    return dump(activity)


@router.post("/{lead_id}/follow-ups", status_code=201)
async def add_follow_up(lead_id: str, body: FollowUpIn, principal: Principal = Depends(current_principal)):
    lead = await get_visible_lead(principal, oid(lead_id))
    due = to_utc(body.due_at, await company_tz())
    activity = await log_activity(lead, principal.id, "follow_up", clean(body.summary, 200),
                                  body=clean_text(body.body, 2000), due_at=due)
    await refresh_next_follow_up(lead.id)
    await Lead.get_pymongo_collection().update_one({"_id": lead.id}, {"$set": {"updated_at": utcnow()}})
    return dump(activity)


@router.patch("/follow-ups/{activity_id}")
async def set_follow_up(activity_id: str, body: FollowUpPatch, principal: Principal = Depends(current_principal)):
    activity = await LeadActivity.get(oid(activity_id))
    if not activity or activity.type != "follow_up":
        raise not_found("Follow-up")
    await get_visible_lead(principal, activity.lead_id)
    await LeadActivity.get_pymongo_collection().update_one({"_id": activity.id}, {"$set": {
        "done": body.done, "done_at": utcnow() if body.done else None, "updated_at": utcnow(),
    }})
    await refresh_next_follow_up(activity.lead_id)
    return {"ok": True}


# ---------- conversion ----------


@router.post("/{lead_id}/convert")
async def convert(lead_id: str, body: ConvertIn, principal: Principal = Depends(current_principal)):
    """Won lead → client. A lead can only ever produce one client: the client's related_lead_id is
    unique in the database, and the lead is claimed with a conditional update."""
    lead = await get_visible_lead(principal, oid(lead_id))
    stage = (await stage_map()).get(lead.status)
    if not stage or stage.kind != "won":
        raise bad_request("Mark the lead as won before converting it.")
    if lead.client_id:
        raise conflict("This lead has already been converted to a client.", "ALREADY_CONVERTED")
    can_manage_clients = principal.can("clients.manage")
    if not can_manage_clients and lead.assigned_to != principal.id:
        raise forbidden("Only the lead's owner or a client manager can convert it.")
    deal = Deal(lead_id=lead.id, title=lead.service or lead.name, value=lead.value, won_at=lead.won_at or utcnow())
    leads = Lead.get_pymongo_collection()

    if body.client_id:
        client = await Client.get(oid(body.client_id, "client"))
        if not client:
            raise not_found("Client")
        if not can_manage_clients and client.account_manager_id != principal.id:
            raise forbidden("You can only add deals to your own clients.")
        claimed = await leads.update_one({"_id": lead.id, "client_id": None},
                                         {"$set": {"client_id": client.id, "updated_at": utcnow()}})
        if claimed.modified_count != 1:
            raise conflict("This lead has already been converted to a client.", "ALREADY_CONVERTED")
        services = sorted(set(client.services) | ({lead.service} if lead.service else set()))
        await Client.get_pymongo_collection().update_one(
            {"_id": client.id},
            {"$push": {"deals": deal.model_dump(mode="python")},
             "$set": {"services": services, "updated_at": utcnow()}},
        )
        await ClientActivity(client_id=client.id, type="deal", actor_id=principal.id,
                             summary=f"Deal won from lead {lead.lead_code}: {deal.title}").insert()
    else:
        manager = oid_or_none(body.account_manager_id, "account manager") or lead.assigned_to or principal.id
        if manager != principal.id and not can_manage_clients and manager != lead.assigned_to:
            raise forbidden("Only a client manager can choose another account manager.")
        await active_employee(manager, "account manager")
        email = normalize_email(body.email) or lead.email
        if email and not valid_email(email):
            raise bad_request("Enter a valid email address.")
        client = Client(
            client_code=await next_code("CL"),
            name=clean(body.name, 120) or lead.company or lead.name,
            contact_person=clean(body.contact_person, 100) or lead.name,
            phone=clean(body.phone, 30) or lead.phone,
            email=email,
            address=clean(body.address, 300),
            website=clean(body.website, 200),
            account_manager_id=manager,
            services=[s for s in {*(clean(s, 100) for s in body.services), lead.service} if s],
            related_lead_id=lead.id,
            deals=[deal],
            created_by=principal.id,
        )
        try:
            await client.insert()
        except DuplicateKeyError:
            raise conflict("This lead has already been converted to a client.", "ALREADY_CONVERTED")
        claimed = await leads.update_one({"_id": lead.id, "client_id": None},
                                         {"$set": {"client_id": client.id, "updated_at": utcnow()}})
        if claimed.modified_count != 1:
            await client.delete()
            raise conflict("This lead has already been converted to a client.", "ALREADY_CONVERTED")
        await ClientActivity(client_id=client.id, type="created", actor_id=principal.id,
                             summary=f"Client created from lead {lead.lead_code}").insert()

    await log_activity(lead, principal.id, "converted", f"Converted to client {client.name} ({client.client_code})")
    await audit(principal, "lead.converted", "lead", lead.id,
                f"Converted {lead.name} to client {client.name} ({client.client_code})")
    return {"client_id": str(client.id), "client_code": client.client_code}


# ---------- CSV import ----------

COLUMN_ALIASES = {
    "name": ["name", "lead name", "full name", "contact name"],
    "company": ["company", "company name", "organisation", "organization"],
    "phone": ["phone", "phone number", "mobile", "contact number"],
    "email": ["email", "email address", "e-mail"],
    "source": ["source", "lead source"],
    "service": ["service", "interested service", "interest"],
    "priority": ["priority"],
    "value": ["value", "estimated value", "deal value", "estimated deal value", "amount"],
    "status": ["status", "lead status", "stage"],
    "notes": ["notes", "note", "remarks", "comments"],
    "assigned_to": ["assigned to", "assigned_to", "owner", "assignee", "sales executive"],
}


@router.post("/import")
async def import_leads(
    file: UploadFile = File(...),
    dry_run: bool = Form(True),
    principal: Principal = Depends(require("leads.import")),
):
    raw = await file.read(5 * 1024 * 1024 + 1)
    if len(raw) > 5 * 1024 * 1024:
        raise bad_request("The CSV is larger than 5 MB.")
    try:
        text = raw.decode("utf-8-sig")
    except UnicodeDecodeError:
        text = raw.decode("latin-1")
    reader = csv.DictReader(io.StringIO(text))
    if not reader.fieldnames:
        raise bad_request("The CSV has no header row.")
    header = {h.strip().lower(): h for h in reader.fieldnames if h}
    mapping = {field: next((header[a] for a in aliases if a in header), None) for field, aliases in COLUMN_ALIASES.items()}
    if not mapping["name"]:
        raise bad_request("The CSV needs a 'Name' column.")

    smap = await stage_map()
    by_label = {s.label.lower(): s.key for s in smap.values()} | {k: k for k in smap}
    users = {u.email: u.id for u in await User.find({"is_active": True}).to_list()}
    seen_phones, seen_emails = set(), set()
    results, to_create = [], []
    for line, row in enumerate(reader, start=2):
        if line > 5001:
            results.append({"line": line, "status": "error", "message": "Only the first 5000 rows are imported."})
            break
        values = {f: (row.get(col) or "").strip() if col else "" for f, col in mapping.items()}
        get = values.__getitem__
        try:
            data = _contact_fields({
                "name": get("name"), "company": get("company") or None, "phone": get("phone") or None,
                "email": get("email") or None, "source": get("source") or None, "service": get("service") or None,
                "notes": get("notes") or None,
                "priority": get("priority").lower() or "medium",
            })
            value = get("value").replace(",", "").replace("₹", "")
            data["value"] = float(value) if value else 0.0
            if data["value"] < 0:
                raise bad_request("Value cannot be negative.")
            status_text = get("status").lower()
            status = by_label.get(status_text, by_label.get(status_text.replace(" ", "_"))) if status_text else "new"
            if not status:
                raise bad_request(f"Unknown status '{get('status')}'.")
            assignee = principal.id
            if get("assigned_to"):
                found = users.get(get("assigned_to").lower())
                if not found:
                    raise bad_request(f"No active user with email {get('assigned_to')}.")
                if found != principal.id and not principal.can("leads.assign"):
                    raise bad_request("You can only import leads for yourself.")
                assignee = found
        except AppError as exc:
            results.append({"line": line, "status": "error", "message": exc.detail})
            continue
        except ValueError:
            results.append({"line": line, "status": "error", "message": "Value must be a number."})
            continue

        key = data.get("phone_key")
        if (key and key in seen_phones) or (data.get("email") and data["email"] in seen_emails):
            results.append({"line": line, "status": "duplicate", "message": "Repeated earlier in this file."})
            continue
        dupes = await find_duplicates(phone=data.get("phone"), email=data.get("email"),
                                      name=data.get("name"), company=data.get("company"))
        if dupes:
            results.append({"line": line, "status": "duplicate",
                            "message": f"Matches existing lead {dupes[0].name} ({dupes[0].lead_code})."})
            continue
        if key:
            seen_phones.add(key)
        if data.get("email"):
            seen_emails.add(data["email"])
        results.append({"line": line, "status": "ok", "message": data["name"]})
        to_create.append({**data, "status": status, "assigned_to": assignee})

    created = 0
    if not dry_run:
        now = utcnow()
        for data in to_create:
            stage = smap[data["status"]]
            lead = Lead(lead_code=await next_code("LD", 5), **data, created_by=principal.id,
                        **_status_change_fields(stage, now))
            await lead.insert()
            await log_activity(lead, principal.id, "created", f"Imported from CSV as {stage.label}")
            created += 1
        await audit(principal, "lead.imported", "lead", "-", f"Imported {created} leads from {file.filename}")
    summary = {s: sum(1 for r in results if r["status"] == s) for s in ("ok", "duplicate", "error")}
    return {"dry_run": dry_run, "created": created, "summary": summary, "rows": results[:1000],
            "columns": {k: v for k, v in mapping.items() if v}}
