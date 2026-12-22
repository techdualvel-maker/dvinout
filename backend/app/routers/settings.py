import re
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError, available_timezones

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field

from app.core.deps import Principal, current_principal, require, super_admin_only
from app.core.errors import bad_request, conflict, not_found
from app.core.permissions import ALL_PERMISSIONS, DEFAULT_ROLE_PERMISSIONS, PERMISSIONS, ROLE_LABELS, Role
from app.core.utils import clean, dump, local_day_bounds, oid, page_params, utcnow
from app.models import AuditLog, Lead, Option, PipelineStage, RolePermissions
from app.services.audit import audit, changes
from app.services.company import company_settings, company_tz, forget_company_settings, forget_permissions, permissions_for

router = APIRouter(prefix="/api", tags=["settings"])


class CompanyIn(BaseModel):
    company_name: str = Field(min_length=1, max_length=80)
    timezone: str
    currency: str = Field(default="INR", min_length=3, max_length=3)
    weekend_days: list[int] = Field(default_factory=list)
    review_open_session_hours: int = Field(ge=0, le=168)
    review_open_break_hours: int = Field(ge=0, le=72)


class RolePermissionsIn(BaseModel):
    permissions: list[str]


class StageIn(BaseModel):
    label: str = Field(min_length=1, max_length=40)
    color: str = Field(pattern=r"^#[0-9a-fA-F]{6}$")
    kind: str = Field(default="open", pattern="^(open|won|lost)$")
    active: bool = True


class OrderIn(BaseModel):
    ids: list[str]


class OptionIn(BaseModel):
    kind: str = Field(pattern="^(lead_source|service)$")
    label: str = Field(min_length=1, max_length=60)
    active: bool = True


# ---------- company ----------


@router.get("/settings/company")
async def get_company(principal: Principal = Depends(current_principal)):
    return dump(await company_settings())


@router.put("/settings/company")
async def update_company(body: CompanyIn, principal: Principal = Depends(require("settings.manage"))):
    try:
        ZoneInfo(body.timezone)
    except (ZoneInfoNotFoundError, ValueError):
        raise bad_request("Unknown timezone.")
    if any(d not in range(7) for d in body.weekend_days):
        raise bad_request("Weekend days must be 0 (Monday) to 6 (Sunday).")
    settings = await company_settings()
    data = {**body.model_dump(), "company_name": clean(body.company_name, 80),
            "currency": body.currency.upper(), "weekend_days": sorted(set(body.weekend_days))}
    before, after = changes(settings.model_dump(), data)
    for key, value in data.items():
        setattr(settings, key, value)
    settings.updated_at = utcnow()
    await settings.save()
    await forget_company_settings()
    if after:
        await audit(principal, "settings.updated", "settings", settings.id, "Updated company settings",
                    before=before, after=after)
    return dump(settings)


@router.get("/settings/timezones")
async def timezones(principal: Principal = Depends(current_principal)):
    return sorted(tz for tz in available_timezones() if "/" in tz and not tz.startswith(("Etc/", "SystemV/")))


# ---------- role permissions ----------


@router.get("/settings/roles")
async def get_roles(principal: Principal = Depends(current_principal)):
    roles = []
    for role in Role:
        roles.append({
            "role": str(role),
            "label": ROLE_LABELS[role],
            "permissions": sorted(await permissions_for(role)),
            "defaults": sorted(DEFAULT_ROLE_PERMISSIONS[role]),
            "editable": role != Role.SUPER_ADMIN,
        })
    catalog = [{"key": k, "group": g, "description": d} for k, (g, d) in PERMISSIONS.items()]
    return {"roles": roles, "catalog": catalog}


@router.put("/settings/roles/{role}")
async def set_role_permissions(role: Role, body: RolePermissionsIn, principal: Principal = Depends(super_admin_only)):
    if role == Role.SUPER_ADMIN:
        raise bad_request("Super Admin always has every permission.")
    unknown = set(body.permissions) - ALL_PERMISSIONS
    if unknown:
        raise bad_request(f"Unknown permission: {', '.join(sorted(unknown))}")
    before = sorted(await permissions_for(role))
    doc = await RolePermissions.find_one({"role": str(role)})
    if doc:
        doc.permissions, doc.updated_by, doc.updated_at = sorted(set(body.permissions)), principal.id, utcnow()
        await doc.save()
    else:
        await RolePermissions(role=role, permissions=sorted(set(body.permissions)), updated_by=principal.id).insert()
    await forget_permissions(role)
    after = sorted(set(body.permissions))
    await audit(principal, "role.permissions_updated", "role", str(role), f"Changed {ROLE_LABELS[role]} permissions",
                before={"permissions": before}, after={"permissions": after})
    return {"role": str(role), "permissions": after}


@router.post("/settings/roles/{role}/reset")
async def reset_role_permissions(role: Role, principal: Principal = Depends(super_admin_only)):
    await RolePermissions.find({"role": str(role)}).delete()
    await forget_permissions(role)
    await audit(principal, "role.permissions_reset", "role", str(role), f"Reset {ROLE_LABELS[role]} permissions to defaults")
    return {"role": str(role), "permissions": sorted(await permissions_for(role))}


# ---------- sales pipeline ----------


@router.get("/settings/pipeline")
async def get_pipeline(principal: Principal = Depends(current_principal)):
    counts = {}
    async for row in await Lead.get_pymongo_collection().aggregate(
        [{"$match": {"archived": False}}, {"$group": {"_id": "$status", "n": {"$sum": 1}}}]
    ):
        counts[row["_id"]] = row["n"]
    return [dump(s, lead_count=counts.get(s.key, 0)) for s in await PipelineStage.find_all().sort("order").to_list()]


@router.post("/settings/pipeline", status_code=201)
async def add_stage(body: StageIn, principal: Principal = Depends(require("settings.manage"))):
    label = clean(body.label, 40)
    key = re.sub(r"[^a-z0-9]+", "_", label.lower()).strip("_") or "stage"
    base, n = key, 2
    while await PipelineStage.find_one({"key": key}):
        key, n = f"{base}_{n}", n + 1
    stage = PipelineStage(key=key, label=label, color=body.color, kind=body.kind, active=body.active,
                          order=await PipelineStage.count())
    await stage.insert()
    await audit(principal, "pipeline.stage_added", "pipeline", stage.id, f"Added lead status {label}")
    return dump(stage)


@router.patch("/settings/pipeline/{stage_id}")
async def update_stage(stage_id: str, body: StageIn, principal: Principal = Depends(require("settings.manage"))):
    stage = await PipelineStage.get(oid(stage_id))
    if not stage:
        raise not_found("Status")
    if not body.active and await Lead.find({"status": stage.key, "archived": False}).count():
        raise bad_request("Move the leads in this status somewhere else before retiring it.")
    data = {"label": clean(body.label, 40), "color": body.color, "kind": body.kind, "active": body.active}
    before, after = changes(stage.model_dump(), data)
    for k, v in data.items():
        setattr(stage, k, v)
    stage.updated_at = utcnow()
    await stage.save()
    if after:
        await audit(principal, "pipeline.stage_updated", "pipeline", stage.id, f"Updated lead status {stage.label}",
                    before=before, after=after)
    return dump(stage)


@router.put("/settings/pipeline-order")
async def reorder_stages(body: OrderIn, principal: Principal = Depends(require("settings.manage"))):
    stages = {str(s.id): s for s in await PipelineStage.find_all().to_list()}
    if set(body.ids) != set(stages):
        raise bad_request("Send every status exactly once.")
    for order, stage_id in enumerate(body.ids):
        await PipelineStage.get_pymongo_collection().update_one({"_id": stages[stage_id].id}, {"$set": {"order": order}})
    await audit(principal, "pipeline.reordered", "pipeline", "-", "Reordered lead statuses")
    return {"ok": True}


# ---------- pick-list options ----------


@router.get("/settings/options")
async def list_options(principal: Principal = Depends(current_principal), kind: str | None = None):
    query = {"kind": kind} if kind else {}
    return [dump(o) for o in await Option.find(query).sort("order").to_list()]


@router.post("/settings/options", status_code=201)
async def add_option(body: OptionIn, principal: Principal = Depends(require("settings.manage"))):
    label = clean(body.label, 60)
    if await Option.find_one({"kind": body.kind, "label_key": label.lower()}):
        raise conflict("That option already exists.")
    option = Option(kind=body.kind, label=label, label_key=label.lower(), active=body.active,
                    order=await Option.find({"kind": body.kind}).count())
    await option.insert()
    await audit(principal, "option.added", "option", option.id, f"Added {body.kind.replace('_', ' ')} {label}")
    return dump(option)


@router.patch("/settings/options/{option_id}")
async def update_option(option_id: str, body: OptionIn, principal: Principal = Depends(require("settings.manage"))):
    option = await Option.get(oid(option_id))
    if not option:
        raise not_found("Option")
    label = clean(body.label, 60)
    if await Option.find_one({"kind": option.kind, "label_key": label.lower(), "_id": {"$ne": option.id}}):
        raise conflict("That option already exists.")
    before = {"label": option.label, "active": option.active}
    option.label, option.label_key, option.active = label, label.lower(), body.active
    option.updated_at = utcnow()
    await option.save()
    await audit(principal, "option.updated", "option", option.id, f"Updated option {label}",
                before=before, after={"label": label, "active": body.active})
    return dump(option)


# ---------- audit log ----------


@router.get("/audit")
async def audit_log(
    principal: Principal = Depends(require("audit.view")),
    entity_type: str | None = None,
    entity_id: str | None = None,
    actor_id: str | None = None,
    action: str | None = None,
    date_from: str | None = Query(default=None, alias="from"),
    date_to: str | None = Query(default=None, alias="to"),
    page: int = 1,
    page_size: int = 50,
):
    query: dict = {}
    if entity_type:
        query["entity_type"] = entity_type
    if entity_id:
        query["entity_id"] = entity_id
    if actor_id:
        query["actor_id"] = oid(actor_id)
    if action:
        query["action"] = {"$regex": f"^{re.escape(action)}"}
    tz = await company_tz()
    if date_from:
        query.setdefault("created_at", {})["$gte"] = local_day_bounds(date_from, tz)[0]
    if date_to:
        query.setdefault("created_at", {})["$lt"] = local_day_bounds(date_to, tz)[1]
    skip, limit = page_params(page, page_size)
    total = await AuditLog.find(query).count()
    items = await AuditLog.find(query).sort("-created_at").skip(skip).limit(limit).to_list()
    entity_types = await AuditLog.get_pymongo_collection().distinct("entity_type")
    return {"items": [dump(a) for a in items], "total": total, "page": page, "page_size": limit,
            "entity_types": sorted(entity_types)}
