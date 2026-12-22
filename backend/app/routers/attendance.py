from datetime import datetime

from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field

from app.core.deps import Principal, current_principal, require
from app.core.errors import forbidden, not_found
from app.core.utils import clean_text, oid, oid_or_none, page_params, to_utc, today_local, utcnow
from app.models import AttendanceSession, AuditLog, BreakRecord, Employee, User
from app.services import attendance as svc
from app.services.company import company_tz
from app.services.people import people_map, person

router = APIRouter(prefix="/api/attendance", tags=["attendance"])


class MissedClockOutIn(BaseModel):
    left_at: datetime | None = None
    note: str | None = Field(default=None, max_length=500)


class BreakEdit(BaseModel):
    id: str | None = None
    started_at: datetime | None = None
    ended_at: datetime | None = None


class ResolveIn(BaseModel):
    reason: str = Field(min_length=3, max_length=500)
    clock_in_at: datetime | None = None
    clock_out_at: datetime | None = None
    breaks: list[BreakEdit] = Field(default_factory=list)


async def current_payload(employee_id) -> dict:
    """Everything the clock widget needs. The web app computes live timers from server_time."""
    now = utcnow()
    tz = await company_tz()
    today = today_local(tz)
    open_session = await svc.open_session(employee_id)
    todays = await AttendanceSession.find({
        "employee_id": employee_id,
        "$or": [{"work_date": today}, {"status": "open"}],
    }).sort("clock_in_at").to_list()
    attention = await AttendanceSession.find({
        "employee_id": employee_id, "review_status": "pending",
    }).sort("-clock_in_at").limit(10).to_list()

    ids = list({s.id for s in [*todays, *attention]})
    breaks = await svc.breaks_for(ids)
    today_rows = [svc.session_out(s, breaks[str(s.id)], now) for s in todays]
    return {
        "server_time": now,
        "timezone": tz,
        "today": today,
        "state": open_session.state if open_session else "off_duty",
        "session": next((r for r in today_rows if r["status"] == "open"), None),
        "today_totals": {
            "sessions": len(today_rows),
            "total_session_seconds": sum(r["total_session_seconds"] or 0 for r in today_rows),
            "total_break_seconds": sum(r["total_break_seconds"] or 0 for r in today_rows),
            "net_work_seconds": sum(r["net_work_seconds"] or 0 for r in today_rows),
            "break_count": sum(r["break_count"] for r in today_rows),
        },
        "today_sessions": today_rows,
        "needs_attention": [svc.session_out(s, breaks[str(s.id)], now) for s in attention],
    }


@router.get("/current")
async def current(principal: Principal = Depends(current_principal)):
    return await current_payload(principal.id)


@router.post("/clock-in")
async def clock_in(principal: Principal = Depends(current_principal)):
    await svc.clock_in(principal.id)
    return await current_payload(principal.id)


@router.post("/clock-out")
async def clock_out(principal: Principal = Depends(current_principal)):
    await svc.clock_out(principal.id)
    return await current_payload(principal.id)


@router.post("/breaks/start")
async def start_break(principal: Principal = Depends(current_principal)):
    await svc.start_break(principal.id)
    return await current_payload(principal.id)


@router.post("/breaks/end")
async def end_break(principal: Principal = Depends(current_principal)):
    await svc.end_break(principal.id)
    return await current_payload(principal.id)


@router.post("/sessions/{session_id}/report-missed")
async def report_missed(session_id: str, body: MissedClockOutIn, principal: Principal = Depends(current_principal)):
    left_at = to_utc(body.left_at, await company_tz()) if body.left_at else None
    await svc.report_missed_clock_out(principal, oid(session_id), left_at, clean_text(body.note, 500))
    return await current_payload(principal.id)


@router.get("")
async def list_sessions(
    principal: Principal = Depends(current_principal),
    employee_id: str | None = None,
    department_id: str | None = None,
    date_from: str | None = Query(default=None, alias="from"),
    date_to: str | None = Query(default=None, alias="to"),
    status: str | None = None,
    review: str | None = None,
    corrected: bool | None = None,
    page: int = 1,
    page_size: int = 50,
):
    query: dict = {}
    if principal.can("attendance.view_all"):
        if employee_id:
            query["employee_id"] = oid(employee_id)
        elif department_id:
            members = await Employee.find({"department_id": oid(department_id)}).to_list()
            query["employee_id"] = {"$in": [m.id for m in members]}
    else:
        if employee_id and oid(employee_id) != principal.id:
            raise forbidden("You can only view your own attendance.")
        query["employee_id"] = principal.id
    if date_from or date_to:
        query["work_date"] = {**({"$gte": date_from} if date_from else {}), **({"$lte": date_to} if date_to else {})}
    if status in ("open", "closed", "unresolved"):
        query["status"] = status
    if review in ("pending", "resolved"):
        query["review_status"] = review
    if corrected is not None:
        query["corrected"] = corrected

    skip, limit = page_params(page, page_size)
    total = await AttendanceSession.find(query).count()
    sessions = await AttendanceSession.find(query).sort("-clock_in_at").skip(skip).limit(limit).to_list()
    breaks = await svc.breaks_for([s.id for s in sessions])
    people = await people_map(s.employee_id for s in sessions)
    now = utcnow()
    return {
        "items": [
            svc.session_out(s, breaks[str(s.id)], now, employee=person(people, s.employee_id))
            for s in sessions
        ],
        "total": total, "page": page, "page_size": limit,
    }


@router.get("/live")
async def live_board(principal: Principal = Depends(require("attendance.view_all"))):
    """Every active employee and what they are doing right now."""
    users = await User.find({"is_active": True}).to_list()
    ids = [u.id for u in users]
    employees = {str(e.id): e for e in await Employee.find({"_id": {"$in": ids}}).to_list()}
    open_sessions = await AttendanceSession.find({"status": "open", "employee_id": {"$in": ids}}).to_list()
    breaks = await svc.breaks_for([s.id for s in open_sessions])
    by_employee = {str(s.employee_id): s for s in open_sessions}
    now = utcnow()
    rows = []
    for u in users:
        e = employees.get(str(u.id))
        if not e:
            continue
        s = by_employee.get(str(u.id))
        session = svc.session_out(s, breaks[str(s.id)], now) if s else None
        current_break = next((b for b in (session or {}).get("breaks", []) if b["status"] == "open"), None)
        rows.append({
            "employee": {"id": str(e.id), "name": e.full_name, "code": e.employee_code,
                         "designation": e.designation, "photo_url": e.photo_url},
            "state": session["state"] if session else "off_duty",
            "since": (current_break or {}).get("started_at") or (session or {}).get("clock_in_at"),
            "session": session,
        })
    order = {"on_break": 0, "working": 1, "off_duty": 2}
    rows.sort(key=lambda r: (order[r["state"]], r["employee"]["name"].lower()))
    return {
        "server_time": now,
        "counts": {k: sum(1 for r in rows if r["state"] == k) for k in order},
        "items": rows,
    }


@router.get("/review")
async def review_queue(principal: Principal = Depends(require("attendance.view_all", "attendance.correct"))):
    sessions = await AttendanceSession.find({"review_status": "pending"}).sort("clock_in_at").to_list()
    breaks = await svc.breaks_for([s.id for s in sessions])
    people = await people_map(s.employee_id for s in sessions)
    now = utcnow()
    return {"items": [svc.session_out(s, breaks[str(s.id)], now, employee=person(people, s.employee_id))
                      for s in sessions]}


@router.get("/sessions/{session_id}")
async def session_detail(session_id: str, principal: Principal = Depends(current_principal)):
    session = await AttendanceSession.get(oid(session_id))
    if not session:
        raise not_found("Attendance session")
    if session.employee_id != principal.id and not principal.can("attendance.view_all"):
        raise not_found("Attendance session")
    breaks = (await svc.breaks_for([session.id]))[str(session.id)]
    people = await people_map([session.employee_id])
    history = await AuditLog.find(
        {"entity_type": "attendance_session", "entity_id": str(session.id)}
    ).sort("-created_at").to_list()
    return svc.session_out(
        session, breaks, utcnow(),
        employee=person(people, session.employee_id),
        history=[{"id": str(h.id), "action": h.action, "summary": h.summary, "actor_name": h.actor_name,
                  "reason": h.reason, "before": h.before, "after": h.after, "created_at": h.created_at}
                 for h in history],
    )


@router.post("/sessions/{session_id}/resolve")
async def resolve(session_id: str, body: ResolveIn, principal: Principal = Depends(require("attendance.correct"))):
    tz = await company_tz()
    edits = []
    for b in body.breaks:
        oid_or_none(b.id, "break")  # validates the id format
        edits.append({
            "id": b.id,
            "started_at": to_utc(b.started_at, tz) if b.started_at else None,
            "ended_at": to_utc(b.ended_at, tz) if b.ended_at else None,
        })
    await svc.resolve_session(
        principal,
        oid(session_id),
        reason=body.reason.strip(),
        clock_in_at=to_utc(body.clock_in_at, tz) if body.clock_in_at else None,
        clock_out_at=to_utc(body.clock_out_at, tz) if body.clock_out_at else None,
        break_edits=edits,
    )
    return await session_detail(session_id, principal)


@router.get("/employees/{employee_id}/breaks")
async def employee_breaks(
    employee_id: str,
    principal: Principal = Depends(current_principal),
    date_from: str | None = Query(default=None, alias="from"),
    date_to: str | None = Query(default=None, alias="to"),
):
    """Break history for one employee, newest first."""
    target = oid(employee_id)
    if target != principal.id and not principal.can("attendance.view_all"):
        raise forbidden("You can only view your own breaks.")
    session_query: dict = {"employee_id": target}
    if date_from or date_to:
        session_query["work_date"] = {**({"$gte": date_from} if date_from else {}),
                                      **({"$lte": date_to} if date_to else {})}
    sessions = await AttendanceSession.find(session_query).sort("-clock_in_at").limit(200).to_list()
    by_session = {str(s.id): s for s in sessions}
    rows = await BreakRecord.find({"session_id": {"$in": [s.id for s in sessions]}}).sort("-started_at").to_list()
    return {"items": [{
        "id": str(b.id), "session_id": str(b.session_id), "work_date": by_session[str(b.session_id)].work_date,
        "started_at": b.started_at, "ended_at": b.ended_at, "status": b.status,
        "duration_seconds": b.duration_seconds, "corrected": b.corrected,
    } for b in rows]}
