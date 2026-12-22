"""Reports. Every endpoint returns JSON, or a CSV download with ?format=csv.

Attendance reports describe recorded activity and durations only. Working hours are flexible, so
nothing here labels anyone late, absent or short of hours.
"""

from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends, Query

from app.core.deps import Principal, current_principal, require
from app.core.errors import bad_request, forbidden
from app.core.utils import csv_response, hours, local_day_bounds, oid, today_local, utcnow
from app.models import AttendanceSession, Employee, Lead, LeaveRequest, LeaveType, Project, Task
from app.models.work import CLOSED_TASK_STATUSES
from app.services import attendance as svc
from app.services.audit import audit
from app.services.company import company_tz
from app.services.leads import stage_map
from app.services.people import people_map, person
from app.services.projects import progress_for

router = APIRouter(prefix="/api/reports", tags=["reports"])


def _range(date_from: str | None, date_to: str | None, today: str) -> tuple[str, str]:
    start = date_from or f"{today[:7]}-01"
    end = date_to or today
    if end < start:
        raise bad_request("The end date is before the start date.")
    return start, end


async def _department_filter(department_id: str | None) -> dict:
    if not department_id:
        return {}
    members = await Employee.find({"department_id": oid(department_id)}).to_list()
    return {"employee_id": {"$in": [m.id for m in members]}}


async def _sessions_with_totals(query: dict) -> list[dict]:
    sessions = await AttendanceSession.find(query).sort("clock_in_at").to_list()
    breaks = await svc.breaks_for([s.id for s in sessions])
    now = utcnow()
    return [svc.session_out(s, breaks[str(s.id)], now) for s in sessions]


def _fmt(moment, tz: str) -> str:
    return moment.astimezone(ZoneInfo(tz)).strftime("%Y-%m-%d %H:%M") if moment else ""


# ---------- attendance ----------


@router.get("/attendance/summary")
async def attendance_summary(
    principal: Principal = Depends(require("reports.attendance")),
    date_from: str | None = Query(default=None, alias="from"),
    date_to: str | None = Query(default=None, alias="to"),
    department_id: str | None = None,
    format: str = "json",
):
    tz = await company_tz()
    start, end = _range(date_from, date_to, today_local(tz))
    rows = await _sessions_with_totals({"work_date": {"$gte": start, "$lte": end}, **await _department_filter(department_id)})
    per: dict[str, dict] = {}
    for r in rows:
        p = per.setdefault(r["employee_id"], {"employee_id": r["employee_id"], "days": set(), "sessions": 0,
                                               "total_session_seconds": 0, "total_break_seconds": 0,
                                               "net_work_seconds": 0, "breaks": 0, "needs_review": 0,
                                               "corrected": 0, "in_progress": 0})
        p["days"].add(r["work_date"])
        p["sessions"] += 1
        p["total_session_seconds"] += r["total_session_seconds"] or 0
        p["total_break_seconds"] += r["total_break_seconds"] or 0
        p["net_work_seconds"] += r["net_work_seconds"] or 0
        p["breaks"] += r["break_count"]
        p["needs_review"] += r["review_status"] == "pending"
        p["corrected"] += r["corrected"]
        p["in_progress"] += r["status"] == "open"
    people = await people_map(oid(k) for k in per)
    items = sorted(
        [{**p, "days": len(p["days"]), "employee": people.get(k)} for k, p in per.items()],
        key=lambda p: (p["employee"] or {}).get("name", ""),
    )
    if format == "csv":
        await audit(principal, "report.exported", "report", "attendance_summary", f"Attendance summary {start} to {end}")
        return csv_response(f"attendance-summary-{start}-to-{end}.csv",
            ["Employee", "Code", "Days with activity", "Sessions", "Session hours", "Break hours", "Net working hours",
             "Breaks", "Needs review", "Corrected", "In progress"],
            ([(i["employee"] or {}).get("name"), (i["employee"] or {}).get("code"), i["days"], i["sessions"],
              hours(i["total_session_seconds"]), hours(i["total_break_seconds"]), hours(i["net_work_seconds"]),
              i["breaks"], i["needs_review"], i["corrected"], i["in_progress"]] for i in items))
    return {"from": start, "to": end, "items": items}


@router.get("/attendance/daily")
async def attendance_daily(
    principal: Principal = Depends(require("reports.attendance")),
    day: str | None = Query(default=None, alias="date"),
    department_id: str | None = None,
    format: str = "json",
):
    tz = await company_tz()
    day = day or today_local(tz)
    rows = await _sessions_with_totals({"work_date": day, **await _department_filter(department_id)})
    people = await people_map(oid(r["employee_id"]) for r in rows)
    for r in rows:
        r["employee"] = person(people, oid(r["employee_id"]))
    if format == "csv":
        return csv_response(f"attendance-{day}.csv", _session_header(), (_session_csv(r, tz) for r in rows))
    return {"date": day, "items": rows}


@router.get("/attendance/employee")
async def attendance_employee(
    employee_id: str,
    principal: Principal = Depends(current_principal),
    date_from: str | None = Query(default=None, alias="from"),
    date_to: str | None = Query(default=None, alias="to"),
    format: str = "json",
):
    """One person's activity per day. Employees may run this on themselves."""
    target = oid(employee_id)
    if target != principal.id and not principal.can("reports.attendance"):
        raise forbidden()
    tz = await company_tz()
    start, end = _range(date_from, date_to, today_local(tz))
    rows = await _sessions_with_totals({"employee_id": target, "work_date": {"$gte": start, "$lte": end}})
    days: dict[str, dict] = {}
    for r in rows:
        d = days.setdefault(r["work_date"], {"date": r["work_date"], "first_in": r["clock_in_at"], "last_out": None,
                                             "sessions": 0, "total_session_seconds": 0, "total_break_seconds": 0,
                                             "net_work_seconds": 0, "breaks": 0, "flags": set()})
        d["sessions"] += 1
        d["last_out"] = r["clock_out_at"] or d["last_out"]
        d["total_session_seconds"] += r["total_session_seconds"] or 0
        d["total_break_seconds"] += r["total_break_seconds"] or 0
        d["net_work_seconds"] += r["net_work_seconds"] or 0
        d["breaks"] += r["break_count"]
        if r["status"] == "open":
            d["flags"].add("in progress")
        if r["review_status"] == "pending":
            d["flags"].add("needs review")
        if r["corrected"]:
            d["flags"].add("corrected")
    items = [{**d, "flags": sorted(d["flags"])} for d in days.values()]
    employee = await Employee.get(target)
    if format == "csv":
        return csv_response(f"attendance-{employee.employee_code if employee else 'employee'}-{start}-to-{end}.csv",
            ["Date", "First clock-in", "Last clock-out", "Sessions", "Session hours", "Break hours",
             "Net working hours", "Breaks", "Notes"],
            ([i["date"], _fmt(i["first_in"], tz), _fmt(i["last_out"], tz), i["sessions"],
              hours(i["total_session_seconds"]), hours(i["total_break_seconds"]), hours(i["net_work_seconds"]),
              i["breaks"], ", ".join(i["flags"])] for i in items))
    return {
        "from": start, "to": end,
        "employee": {"id": str(employee.id), "name": employee.full_name, "code": employee.employee_code} if employee else None,
        "items": items,
        "totals": {k: sum(i[k] for i in items) for k in
                   ("sessions", "total_session_seconds", "total_break_seconds", "net_work_seconds", "breaks")},
    }


@router.get("/attendance/sessions")
async def attendance_sessions(
    principal: Principal = Depends(require("reports.attendance")),
    kind: str = "active",  # active | on_break | review | corrected
    date_from: str | None = Query(default=None, alias="from"),
    date_to: str | None = Query(default=None, alias="to"),
    format: str = "json",
):
    tz = await company_tz()
    query: dict = {
        "active": {"status": "open"},
        "on_break": {"status": "open", "state": "on_break"},
        "review": {"review_status": "pending"},
        "corrected": {"corrected": True},
    }.get(kind)
    if query is None:
        raise bad_request("Unknown report.")
    if kind == "corrected" or date_from or date_to:
        start, end = _range(date_from, date_to, today_local(tz))
        query["work_date"] = {"$gte": start, "$lte": end}
    rows = await _sessions_with_totals(query)
    people = await people_map(oid(r["employee_id"]) for r in rows)
    for r in rows:
        r["employee"] = person(people, oid(r["employee_id"]))
    if format == "csv":
        return csv_response(f"attendance-{kind}.csv", _session_header(), (_session_csv(r, tz) for r in rows))
    return {"kind": kind, "items": rows}


def _session_header() -> list[str]:
    return ["Employee", "Code", "Date", "Clock-in", "Clock-out", "Session hours", "Break hours",
            "Net working hours", "Breaks", "Status", "Review", "Corrected"]


def _session_csv(r: dict, tz: str) -> list:
    e = r.get("employee") or {}
    return [e.get("name"), e.get("code"), r["work_date"], _fmt(r["clock_in_at"], tz), _fmt(r["clock_out_at"], tz),
            hours(r["total_session_seconds"]), hours(r["total_break_seconds"]), hours(r["net_work_seconds"]),
            r["break_count"], r["status"], r["review_status"], "yes" if r["corrected"] else ""]


# ---------- leave ----------


@router.get("/leave")
async def leave_report(
    principal: Principal = Depends(require("reports.leave")),
    date_from: str | None = Query(default=None, alias="from"),
    date_to: str | None = Query(default=None, alias="to"),
    status: str | None = None,
    leave_type_id: str | None = None,
    format: str = "json",
):
    tz = await company_tz()
    today = today_local(tz)
    start, end = _range(date_from or f"{today[:4]}-01-01", date_to or f"{today[:4]}-12-31", today)
    query: dict = {"start_date": {"$lte": end}, "end_date": {"$gte": start}}
    if status:
        query["status"] = status
    if leave_type_id:
        query["leave_type_id"] = oid(leave_type_id)
    requests = await LeaveRequest.find(query).sort("start_date").to_list()
    types = {str(t.id): t for t in await LeaveType.find_all().to_list()}
    people = await people_map(r.employee_id for r in requests)
    summary: dict[str, dict] = {}
    for r in requests:
        row = summary.setdefault(str(r.employee_id), {"employee": person(people, r.employee_id), "by_type": {},
                                                      "approved_days": 0, "pending_days": 0})
        if r.status == "approved":
            row["approved_days"] += r.days
            name = types[str(r.leave_type_id)].name if str(r.leave_type_id) in types else "?"
            row["by_type"][name] = row["by_type"].get(name, 0) + r.days
        elif r.status == "pending":
            row["pending_days"] += r.days
    if format == "csv":
        return csv_response(f"leave-{start}-to-{end}.csv",
            ["Employee", "Code", "Leave type", "From", "To", "Days", "Status", "Reason", "Decision comment"],
            ([(person(people, r.employee_id) or {}).get("name"), (person(people, r.employee_id) or {}).get("code"),
              types[str(r.leave_type_id)].name if str(r.leave_type_id) in types else "", r.start_date, r.end_date,
              r.days, r.status, r.reason, r.decision_comment] for r in requests))
    return {
        "from": start, "to": end,
        "summary": sorted(summary.values(), key=lambda s: (s["employee"] or {}).get("name", "")),
        "items": [{"id": str(r.id), "employee": person(people, r.employee_id), "start_date": r.start_date,
                   "end_date": r.end_date, "days": r.days, "status": r.status,
                   "leave_type": types[str(r.leave_type_id)].name if str(r.leave_type_id) in types else None}
                  for r in requests],
    }


# ---------- sales ----------


@router.get("/sales")
async def sales_report(
    principal: Principal = Depends(require("reports.sales")),
    date_from: str | None = Query(default=None, alias="from"),
    date_to: str | None = Query(default=None, alias="to"),
    format: str = "json",
):
    tz = await company_tz()
    start, end = _range(date_from, date_to, today_local(tz))
    created = {"$gte": local_day_bounds(start, tz)[0], "$lt": local_day_bounds(end, tz)[1]}
    smap = await stage_map()
    won_keys = {k for k, s in smap.items() if s.kind == "won"}
    lost_keys = {k for k, s in smap.items() if s.kind == "lost"}
    leads = await Lead.find({"archived": False, "created_at": created}).to_list()
    won_in_range = await Lead.find({"archived": False, "won_at": created}).to_list()
    people = await people_map([l.assigned_to for l in leads + won_in_range])

    team: dict[str, dict] = {}
    for l in leads:
        row = team.setdefault(str(l.assigned_to), {"person": person(people, l.assigned_to) or {"name": "Unassigned"},
                                                   "created": 0, "won": 0, "lost": 0, "open": 0, "won_value": 0.0})
        row["created"] += 1
        if l.status in won_keys:
            row["won"] += 1
            row["won_value"] += l.value
        elif l.status in lost_keys:
            row["lost"] += 1
        else:
            row["open"] += 1
    for row in team.values():
        closed = row["won"] + row["lost"]
        row["conversion"] = round(row["won"] * 100 / closed) if closed else None
    by_status = {k: 0 for k in smap}
    by_source: dict[str, int] = {}
    for l in leads:
        by_status[l.status] = by_status.get(l.status, 0) + 1
        by_source[l.source or "Unknown"] = by_source.get(l.source or "Unknown", 0) + 1
    team_rows = sorted(team.values(), key=lambda r: -r["won_value"])
    if format == "csv":
        return csv_response(f"sales-{start}-to-{end}.csv",
            ["Sales person", "Leads created", "Open", "Won", "Lost", "Conversion %", "Won value"],
            ([r["person"]["name"], r["created"], r["open"], r["won"], r["lost"], r["conversion"], r["won_value"]]
             for r in team_rows))
    won = sum(1 for l in leads if l.status in won_keys)
    lost = sum(1 for l in leads if l.status in lost_keys)
    return {
        "from": start, "to": end,
        "created": len(leads), "won": won, "lost": lost,
        "conversion_rate": round(won * 100 / (won + lost)) if won + lost else None,
        "won_in_range": len(won_in_range), "won_value_in_range": sum(l.value for l in won_in_range),
        "by_status": [{"key": k, "label": smap[k].label, "color": smap[k].color, "count": n}
                      for k, n in by_status.items() if k in smap],
        "by_source": sorted([{"source": k, "count": v} for k, v in by_source.items()], key=lambda r: -r["count"]),
        "team": team_rows,
    }


# ---------- projects ----------


@router.get("/projects")
async def projects_report(principal: Principal = Depends(require("reports.projects")), format: str = "json"):
    tz = await company_tz()
    today = today_local(tz)
    projects = await Project.find_all().sort("-updated_at").to_list()
    progress = await progress_for([p.id for p in projects])
    tasks = await Task.find_all().to_list()
    people = await people_map([p.manager_id for p in projects] + [t.assignee_id for t in tasks])
    overdue_by_project: dict[str, int] = {}
    per_person: dict[str, dict] = {}
    for t in tasks:
        is_open = t.status not in CLOSED_TASK_STATUSES
        late = bool(is_open and t.due_date and t.due_date < today)
        if late and t.project_id:
            overdue_by_project[str(t.project_id)] = overdue_by_project.get(str(t.project_id), 0) + 1
        row = per_person.setdefault(str(t.assignee_id), {"person": person(people, t.assignee_id) or {"name": "Unassigned"},
                                                         "open": 0, "completed": 0, "overdue": 0, "in_review": 0})
        row["open"] += is_open
        row["completed"] += t.status == "completed"
        row["overdue"] += late
        row["in_review"] += t.status == "in_review"
    project_rows = [{
        "id": str(p.id), "project_code": p.project_code, "name": p.name, "status": p.status, "deadline": p.deadline,
        "manager": person(people, p.manager_id), **progress[str(p.id)],
        "overdue_tasks": overdue_by_project.get(str(p.id), 0),
        "overdue": bool(p.deadline and p.deadline < today and p.status not in ("completed", "cancelled")),
    } for p in projects]
    if format == "csv":
        return csv_response(f"projects-{today}.csv",
            ["Project", "Code", "Status", "Manager", "Deadline", "Tasks", "Completed", "Progress %", "Overdue tasks"],
            ([r["name"], r["project_code"], r["status"], (r["manager"] or {}).get("name"), r["deadline"],
              r["task_total"], r["task_completed"], r["progress"], r["overdue_tasks"]] for r in project_rows))
    return {"projects": project_rows,
            "people": sorted(per_person.values(), key=lambda r: -r["open"])}
