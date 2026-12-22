from datetime import date

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field

from app.core.deps import Principal, current_principal, require
from app.core.errors import bad_request, conflict, forbidden, not_found
from app.core.utils import clean, clean_text, dump, iter_dates, month_bounds, oid, page_params, today_local, utcnow
from app.models import Employee, Holiday, LeaveRequest, LeaveType
from app.models.base import DateStr
from app.services.audit import audit, changes
from app.services.company import company_settings, company_tz
from app.services.notify import notify
from app.services.people import name_of, people_map, person, users_with_permission

router = APIRouter(prefix="/api/leave", tags=["leave"])

ACTIVE_STATUSES = ["pending", "approved"]


class LeaveTypeIn(BaseModel):
    name: str = Field(min_length=2, max_length=60)
    code: str = Field(min_length=1, max_length=10)
    color: str = Field(default="#2563eb", pattern=r"^#[0-9a-fA-F]{6}$")
    annual_allowance: float | None = Field(default=None, ge=0, le=366)
    is_paid: bool = True
    allow_half_day: bool = True
    active: bool = True


class HolidayIn(BaseModel):
    date: DateStr
    name: str = Field(min_length=2, max_length=80)
    is_optional: bool = False


class LeaveRequestIn(BaseModel):
    leave_type_id: str
    start_date: DateStr
    end_date: DateStr
    half_day: bool = False
    reason: str = Field(min_length=3, max_length=1000)


class DecisionIn(BaseModel):
    decision: str = Field(pattern="^(approve|reject)$")
    comment: str | None = Field(default=None, max_length=500)


# ---------- helpers ----------


async def count_leave_days(start: str, end: str, half_day: bool) -> float:
    """Working days in the range: weekends and (non-optional) holidays are not counted."""
    settings = await company_settings()
    holidays = {h.date for h in await Holiday.find(
        {"date": {"$gte": start, "$lte": end}, "is_optional": False}
    ).to_list()}
    days = sum(
        1 for d in iter_dates(start, end)
        if d.weekday() not in settings.weekend_days and d.isoformat() not in holidays
    )
    return 0.5 if half_day and days == 1 else float(days)


async def balances(employee_id, year: int) -> list[dict]:
    start, end = f"{year}-01-01", f"{year}-12-31"
    requests = await LeaveRequest.find({
        "employee_id": employee_id, "status": {"$in": ACTIVE_STATUSES},
        "start_date": {"$gte": start, "$lte": end},
    }).to_list()
    rows = []
    for t in await LeaveType.find({"active": True}).sort("order").to_list():
        used = sum(r.days for r in requests if r.leave_type_id == t.id and r.status == "approved")
        pending = sum(r.days for r in requests if r.leave_type_id == t.id and r.status == "pending")
        rows.append({
            "leave_type": dump(t),
            "allowance": t.annual_allowance,
            "used": used,
            "pending": pending,
            "available": None if t.annual_allowance is None else round(t.annual_allowance - used - pending, 2),
        })
    return rows


async def can_decide(principal: Principal, request: LeaveRequest) -> bool:
    if request.employee_id == principal.id:
        return False
    if principal.can("leave.approve"):
        return True
    employee = await Employee.get(request.employee_id)
    return bool(employee and employee.reporting_manager_id == principal.id)


async def request_rows(requests: list[LeaveRequest], principal: Principal) -> list[dict]:
    types = {str(t.id): dump(t) for t in await LeaveType.find_all().to_list()}
    people = await people_map([r.employee_id for r in requests] + [r.decided_by for r in requests])
    rows = []
    for r in requests:
        rows.append(dump(
            r,
            employee=person(people, r.employee_id),
            leave_type=types.get(str(r.leave_type_id)),
            decided_by_person=person(people, r.decided_by),
            can_decide=r.status == "pending" and await can_decide(principal, r),
            can_cancel=_can_cancel(principal, r, today_local(await company_tz())),
        ))
    return rows


def _can_cancel(principal: Principal, r: LeaveRequest, today: str) -> bool:
    if r.status == "pending":
        return r.employee_id == principal.id or principal.can("leave.approve")
    if r.status == "approved":
        return principal.can("leave.approve") or (r.employee_id == principal.id and r.start_date > today)
    return False


# ---------- leave types ----------


@router.get("/types")
async def list_types(principal: Principal = Depends(current_principal), include_inactive: bool = False):
    query = {} if include_inactive else {"active": True}
    return [dump(t) for t in await LeaveType.find(query).sort("order").to_list()]


@router.post("/types", status_code=201)
async def create_type(body: LeaveTypeIn, principal: Principal = Depends(require("leave.configure"))):
    code = body.code.strip().upper()
    if await LeaveType.find_one({"code": code}):
        raise conflict("A leave type with that code exists.")
    t = LeaveType(**body.model_dump(exclude={"code"}), code=code, order=await LeaveType.count())
    t.name = clean(t.name, 60)
    await t.insert()
    await audit(principal, "leave_type.created", "leave_type", t.id, f"Created leave type {t.name}")
    return dump(t)


@router.patch("/types/{type_id}")
async def update_type(type_id: str, body: LeaveTypeIn, principal: Principal = Depends(require("leave.configure"))):
    t = await LeaveType.get(oid(type_id))
    if not t:
        raise not_found("Leave type")
    code = body.code.strip().upper()
    if await LeaveType.find_one({"code": code, "_id": {"$ne": t.id}}):
        raise conflict("A leave type with that code exists.")
    data = {**body.model_dump(exclude={"code"}), "code": code}
    before, after = changes(t.model_dump(), data)
    for k, v in data.items():
        setattr(t, k, v)
    t.updated_at = utcnow()
    await t.save()
    if after:
        await audit(principal, "leave_type.updated", "leave_type", t.id, f"Updated leave type {t.name}",
                    before=before, after=after)
    return dump(t)


# ---------- holidays ----------


@router.get("/holidays")
async def list_holidays(principal: Principal = Depends(current_principal), year: int | None = None):
    query = {"date": {"$gte": f"{year}-01-01", "$lte": f"{year}-12-31"}} if year else {}
    return [dump(h) for h in await Holiday.find(query).sort("date").to_list()]


@router.post("/holidays", status_code=201)
async def create_holiday(body: HolidayIn, principal: Principal = Depends(require("leave.configure"))):
    if await Holiday.find_one({"date": body.date}):
        raise conflict("There is already a holiday on that date.")
    h = Holiday(date=body.date, name=clean(body.name, 80), is_optional=body.is_optional)
    await h.insert()
    await audit(principal, "holiday.created", "holiday", h.id, f"Added holiday {h.name} on {h.date}")
    return dump(h)


@router.patch("/holidays/{holiday_id}")
async def update_holiday(holiday_id: str, body: HolidayIn, principal: Principal = Depends(require("leave.configure"))):
    h = await Holiday.get(oid(holiday_id))
    if not h:
        raise not_found("Holiday")
    if await Holiday.find_one({"date": body.date, "_id": {"$ne": h.id}}):
        raise conflict("There is already a holiday on that date.")
    before = {"date": h.date, "name": h.name}
    h.date, h.name, h.is_optional = body.date, clean(body.name, 80), body.is_optional
    h.updated_at = utcnow()
    await h.save()
    await audit(principal, "holiday.updated", "holiday", h.id, f"Updated holiday {h.name}",
                before=before, after={"date": h.date, "name": h.name})
    return dump(h)


@router.delete("/holidays/{holiday_id}")
async def delete_holiday(holiday_id: str, principal: Principal = Depends(require("leave.configure"))):
    h = await Holiday.get(oid(holiday_id))
    if not h:
        raise not_found("Holiday")
    await h.delete()
    await audit(principal, "holiday.deleted", "holiday", h.id, f"Removed holiday {h.name} on {h.date}")
    return {"ok": True}


# ---------- balances and requests ----------


@router.get("/balance")
async def leave_balance(
    principal: Principal = Depends(current_principal), employee_id: str | None = None, year: int | None = None
):
    target = oid(employee_id) if employee_id else principal.id
    if target != principal.id and not principal.can("leave.view_all", "leave.approve"):
        raise forbidden()
    year = year or int(today_local(await company_tz())[:4])
    return {"year": year, "items": await balances(target, year)}


@router.get("/preview")
async def preview_days(
    start_date: str, end_date: str, half_day: bool = False, principal: Principal = Depends(current_principal)
):
    try:
        date.fromisoformat(start_date), date.fromisoformat(end_date)
    except ValueError:
        raise bad_request("Pick valid dates.")
    if end_date < start_date:
        raise bad_request("The end date is before the start date.")
    return {"days": await count_leave_days(start_date, end_date, half_day and start_date == end_date)}


@router.get("/requests")
async def list_requests(
    principal: Principal = Depends(current_principal),
    scope: str = "mine",  # mine | team | all
    status: str | None = None,
    employee_id: str | None = None,
    date_from: str | None = Query(default=None, alias="from"),
    date_to: str | None = Query(default=None, alias="to"),
    page: int = 1,
    page_size: int = 50,
):
    query: dict = {}
    if scope == "all":
        principal.require("leave.view_all", "leave.approve")
        if employee_id:
            query["employee_id"] = oid(employee_id)
    elif scope == "team":
        reports = await Employee.find({"reporting_manager_id": principal.id}).to_list()
        query["employee_id"] = {"$in": [r.id for r in reports]}
    else:
        query["employee_id"] = principal.id
    if status:
        query["status"] = status
    if date_from:
        query["end_date"] = {"$gte": date_from}
    if date_to:
        query["start_date"] = {"$lte": date_to}
    skip, limit = page_params(page, page_size)
    total = await LeaveRequest.find(query).count()
    sort = "start_date" if status == "pending" else "-start_date"
    requests = await LeaveRequest.find(query).sort(sort).skip(skip).limit(limit).to_list()
    return {"items": await request_rows(requests, principal), "total": total, "page": page, "page_size": limit}


@router.post("/requests", status_code=201)
async def create_request(body: LeaveRequestIn, principal: Principal = Depends(current_principal)):
    leave_type = await LeaveType.get(oid(body.leave_type_id, "leave type"))
    if not leave_type or not leave_type.active:
        raise bad_request("Pick a leave type.")
    if body.end_date < body.start_date:
        raise bad_request("The end date is before the start date.")
    half_day = body.half_day and body.start_date == body.end_date
    if body.half_day and not half_day:
        raise bad_request("A half day can only be taken on a single date.")
    if half_day and not leave_type.allow_half_day:
        raise bad_request(f"{leave_type.name} cannot be taken as a half day.")
    days = await count_leave_days(body.start_date, body.end_date, half_day)
    if days == 0:
        raise bad_request("Those dates fall on weekends or holidays, so no leave is needed.")

    overlap = await LeaveRequest.find_one({
        "employee_id": principal.id, "status": {"$in": ACTIVE_STATUSES},
        "start_date": {"$lte": body.end_date}, "end_date": {"$gte": body.start_date},
    })
    if overlap:
        raise conflict(f"You already have a {overlap.status} request covering "
                       f"{overlap.start_date} to {overlap.end_date}.", "LEAVE_OVERLAP")

    if leave_type.annual_allowance is not None:
        year = int(body.start_date[:4])
        balance = next(b for b in await balances(principal.id, year) if b["leave_type"]["id"] == str(leave_type.id))
        if days > balance["available"]:
            raise bad_request(f"Only {balance['available']:g} day(s) of {leave_type.name} left for {year} "
                              f"(including pending requests).", "INSUFFICIENT_BALANCE")

    request = LeaveRequest(
        employee_id=principal.id, leave_type_id=leave_type.id, start_date=body.start_date,
        end_date=body.end_date, half_day=half_day, days=days, reason=clean_text(body.reason, 1000),
    )
    await request.insert()
    name = await name_of(principal.id)
    employee = await Employee.get(principal.id)
    approvers = [employee.reporting_manager_id] if employee and employee.reporting_manager_id else \
        await users_with_permission("leave.approve")
    await notify(approvers, "leave_requested", f"{name} requested {leave_type.name}",
                 f"{days:g} day(s): {body.start_date} to {body.end_date}", "/leave/approvals", skip=principal.id)
    await audit(principal, "leave.requested", "leave_request", request.id,
                f"{name} requested {days:g} day(s) of {leave_type.name}")
    return (await request_rows([request], principal))[0]


@router.post("/requests/{request_id}/decision")
async def decide(request_id: str, body: DecisionIn, principal: Principal = Depends(current_principal)):
    request = await LeaveRequest.get(oid(request_id))
    if not request:
        raise not_found("Leave request")
    if not await can_decide(principal, request):
        raise forbidden("You cannot decide on this request.")
    status = "approved" if body.decision == "approve" else "rejected"
    result = await LeaveRequest.get_pymongo_collection().update_one(
        {"_id": request.id, "status": "pending"},
        {"$set": {"status": status, "decided_by": principal.id, "decided_at": utcnow(),
                  "decision_comment": clean_text(body.comment, 500), "updated_at": utcnow()}},
    )
    if result.modified_count != 1:
        raise conflict("This request has already been decided or cancelled.")
    request = await LeaveRequest.get(request.id)
    leave_type = await LeaveType.get(request.leave_type_id)
    approver = await name_of(principal.id)
    await notify([request.employee_id], f"leave_{status}", f"Leave {status}",
                 f"{approver} {status} your {leave_type.name if leave_type else 'leave'} "
                 f"({request.start_date} to {request.end_date})"
                 + (f": {request.decision_comment}" if request.decision_comment else ""), "/leave")
    await audit(principal, f"leave.{status}", "leave_request", request.id,
                f"{approver} {status} {await name_of(request.employee_id)}'s leave", reason=request.decision_comment)
    return (await request_rows([request], principal))[0]


@router.post("/requests/{request_id}/cancel")
async def cancel(request_id: str, principal: Principal = Depends(current_principal)):
    request = await LeaveRequest.get(oid(request_id))
    if not request or (request.employee_id != principal.id and not principal.can("leave.view_all", "leave.approve")):
        raise not_found("Leave request")
    if not _can_cancel(principal, request, today_local(await company_tz())):
        raise bad_request("This request can no longer be cancelled.")
    result = await LeaveRequest.get_pymongo_collection().update_one(
        {"_id": request.id, "status": request.status},
        {"$set": {"status": "cancelled", "cancelled_by": principal.id, "cancelled_at": utcnow(), "updated_at": utcnow()}},
    )
    if result.modified_count != 1:
        raise conflict("This request changed. Reload and try again.")
    if request.employee_id != principal.id:
        await notify([request.employee_id], "leave_cancelled", "Leave cancelled",
                     f"{await name_of(principal.id)} cancelled your leave ({request.start_date} to {request.end_date})", "/leave")
    await audit(principal, "leave.cancelled", "leave_request", request.id,
                f"Cancelled {await name_of(request.employee_id)}'s leave ({request.start_date} to {request.end_date})")
    return {"ok": True}


@router.get("/calendar")
async def calendar(month: str, principal: Principal = Depends(current_principal), mine: bool = False):
    try:
        start, end = month_bounds(month)
    except ValueError:
        raise bad_request("Pick a month as YYYY-MM.")
    query: dict = {"status": {"$in": ACTIVE_STATUSES}, "start_date": {"$lte": end}, "end_date": {"$gte": start}}
    if mine or not principal.can("leave.view_all", "leave.approve"):
        query["employee_id"] = principal.id
    requests = await LeaveRequest.find(query).sort("start_date").to_list()
    holidays = await Holiday.find({"date": {"$gte": start, "$lte": end}}).sort("date").to_list()
    return {
        "month": month, "start": start, "end": end,
        "weekend_days": (await company_settings()).weekend_days,
        "requests": await request_rows(requests, principal),
        "holidays": [dump(h) for h in holidays],
    }
