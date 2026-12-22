from datetime import date, timedelta
from zoneinfo import ZoneInfo

from fastapi import APIRouter, Depends

from app.core.deps import Principal, current_principal, require
from app.core.utils import dump, local_day_bounds, month_bounds, today_local, utcnow
from app.models import (
    AttendanceSession, Client, Employee, Holiday, Lead, LeadActivity, LeaveRequest, LeaveType, Notification, Project,
    ProjectMember, Task, User,
)
from app.models.work import CLOSED_TASK_STATUSES
from app.routers.attendance import current_payload
from app.services import attendance as attendance_svc
from app.services.company import company_tz
from app.services.leads import stage_map
from app.services.people import people_map, person
from app.services.projects import progress_for

router = APIRouter(prefix="/api/dashboard", tags=["dashboard"])

ACTIVE_PROJECT = ["planning", "in_progress", "on_hold"]


def available_dashboards(principal: Principal) -> list[str]:
    boards = ["me"]
    if principal.can("dashboard.overview"):
        boards.insert(0, "overview")
    if principal.can("attendance.view_all"):
        boards.append("hr")
    if principal.can("leads.view_all"):
        boards.append("sales")
    if principal.can("projects.view_all", "tasks.view_all"):
        boards.append("projects")
    return boards


async def _group_count(model, match: dict, field: str) -> dict[str, int]:
    counts = {}
    async for row in await model.get_pymongo_collection().aggregate(
        [{"$match": match}, {"$group": {"_id": f"${field}", "n": {"$sum": 1}}}]
    ):
        counts[str(row["_id"])] = row["n"]
    return counts


def _months_back(today: str, n: int) -> list[str]:
    year, month = int(today[:4]), int(today[5:7])
    out = []
    for _ in range(n):
        out.append(f"{year:04d}-{month:02d}")
        month -= 1
        if month == 0:
            year, month = year - 1, 12
    return list(reversed(out))


async def _attendance_states() -> dict:
    active_ids = [u.id for u in await User.find({"is_active": True}).to_list()]
    open_sessions = await AttendanceSession.find({"status": "open", "employee_id": {"$in": active_ids}}).to_list()
    people = await people_map(s.employee_id for s in open_sessions)
    working = [person(people, s.employee_id) | {"since": s.clock_in_at} for s in open_sessions if s.state == "working"]
    on_break = []
    breaks = await attendance_svc.breaks_for([s.id for s in open_sessions if s.state == "on_break"])
    for s in open_sessions:
        if s.state == "on_break":
            current = next((b for b in breaks[str(s.id)] if b.status == "open"), None)
            on_break.append(person(people, s.employee_id) | {"since": current.started_at if current else None})
    return {
        "working": sorted(working, key=lambda p: p["name"]),
        "on_break": sorted(on_break, key=lambda p: p["name"]),
        "off_duty_count": len(active_ids) - len(open_sessions),
        "active_employees": len(active_ids),
    }


@router.get("")
async def dashboards(principal: Principal = Depends(current_principal)):
    return {"available": available_dashboards(principal)}


@router.get("/me")
async def my_dashboard(principal: Principal = Depends(current_principal)):
    tz = await company_tz()
    today = today_local(tz)
    week = (date.fromisoformat(today) + timedelta(days=7)).isoformat()
    me = principal.id

    open_tasks = await Task.find({"assignee_id": me, "status": {"$nin": CLOSED_TASK_STATUSES}}).to_list()
    open_tasks.sort(key=lambda t: (t.due_date is None, t.due_date or "", t.priority != "urgent"))
    project_ids = {m.project_id for m in await ProjectMember.find({"employee_id": me}).to_list()}
    projects = await Project.find({"$or": [{"_id": {"$in": list(project_ids)}}, {"manager_id": me}],
                                   "status": {"$in": ACTIVE_PROJECT}}).sort("deadline").to_list()
    progress = await progress_for([p.id for p in projects])
    task_projects = {str(p.id): p.name for p in await Project.find(
        {"_id": {"$in": [t.project_id for t in open_tasks if t.project_id]}}).to_list()}

    deadlines = [
        {"kind": "task", "id": str(t.id), "title": t.title, "date": t.due_date, "overdue": t.due_date < today}
        for t in open_tasks if t.due_date and t.due_date <= week
    ] + [
        {"kind": "project", "id": str(p.id), "title": p.name, "date": p.deadline, "overdue": p.deadline < today}
        for p in projects if p.deadline and p.deadline <= week
    ]
    deadlines.sort(key=lambda d: d["date"])

    leads = None
    if principal.can("leads.view_own", "leads.view_all"):
        counts = await _group_count(Lead, {"assigned_to": me, "archived": False}, "status")
        my_lead_ids = [l.id for l in await Lead.find({"assigned_to": me, "archived": False}).to_list()]
        start, end = local_day_bounds(today, tz)
        due = await LeadActivity.find({"type": "follow_up", "done": False, "lead_id": {"$in": my_lead_ids},
                                       "due_at": {"$lt": end}}).sort("due_at").limit(10).to_list()
        lead_names = {str(l.id): l.name for l in await Lead.find({"_id": {"$in": [d.lead_id for d in due]}}).to_list()}
        smap = await stage_map()
        leads = {
            "total": sum(counts.values()),
            "by_status": [{"key": k, "label": s.label, "color": s.color, "count": counts.get(k, 0)}
                          for k, s in smap.items() if s.active],
            "follow_ups": [dump(d, lead_name=lead_names.get(str(d.lead_id)), overdue=d.due_at < start) for d in due],
        }

    leave_types = {str(t.id): t for t in await LeaveType.find_all().to_list()}
    leave = await LeaveRequest.find({"employee_id": me}).sort("-created_at").limit(5).to_list()
    notifications = await Notification.find({"user_id": me, "read_at": None}).sort("-created_at").limit(5).to_list()

    return {
        "available": available_dashboards(principal),
        "attendance": await current_payload(me),
        "tasks": {
            "open": len(open_tasks),
            "overdue": sum(1 for t in open_tasks if t.due_date and t.due_date < today),
            "due_today": sum(1 for t in open_tasks if t.due_date == today),
            "in_review": sum(1 for t in open_tasks if t.status == "in_review"),
            "items": [dump(t, project_name=task_projects.get(str(t.project_id)),
                           overdue=bool(t.due_date and t.due_date < today)) for t in open_tasks[:8]],
        },
        "deadlines": deadlines[:10],
        "projects": [dump(p, **progress[str(p.id)], is_manager=p.manager_id == me) for p in projects[:6]],
        "leads": leads,
        "leave": [dump(r, leave_type=leave_types[str(r.leave_type_id)].name if str(r.leave_type_id) in leave_types else None)
                  for r in leave],
        "notifications": [dump(n) for n in notifications],
    }


@router.get("/overview")
async def overview(principal: Principal = Depends(require("dashboard.overview"))):
    tz = await company_tz()
    today = today_local(tz)
    smap = await stage_map()
    won_keys = [k for k, s in smap.items() if s.kind == "won"]
    lead_counts = await _group_count(Lead, {"archived": False}, "status")
    won_value = 0.0
    async for row in await Lead.get_pymongo_collection().aggregate([
        {"$match": {"archived": False, "status": {"$in": won_keys}}},
        {"$group": {"_id": None, "v": {"$sum": "$value"}}},
    ]):
        won_value = row["v"]
    months = _months_back(today, 6)
    first_day = local_day_bounds(f"{months[0]}-01", tz)[0]
    monthly = {m: {"month": m, "won": 0, "value": 0.0, "new": 0} for m in months}
    async for l in Lead.find({"archived": False, "created_at": {"$gte": first_day}}):
        m = l.created_at.astimezone(ZoneInfo(tz)).strftime("%Y-%m")
        if m in monthly:
            monthly[m]["new"] += 1
    async for l in Lead.find({"archived": False, "won_at": {"$gte": first_day}}):
        m = l.won_at.astimezone(ZoneInfo(tz)).strftime("%Y-%m")
        if m in monthly:
            monthly[m]["won"] += 1
            monthly[m]["value"] += l.value

    task_counts = await _group_count(Task, {}, "status")
    states = await _attendance_states()
    return {
        "employees": {"total": await Employee.count(), "active": states["active_employees"]},
        "attendance": {
            "working": len(states["working"]), "on_break": len(states["on_break"]),
            "off_duty": states["off_duty_count"],
            "working_people": states["working"], "on_break_people": states["on_break"],
            "needs_review": await AttendanceSession.find({"review_status": "pending"}).count(),
        },
        "leads": {
            "total": sum(lead_counts.values()),
            "won": sum(lead_counts.get(k, 0) for k in won_keys),
            "won_value": won_value,
            "by_status": [{"key": k, "label": s.label, "color": s.color, "count": lead_counts.get(k, 0)}
                          for k, s in smap.items() if s.active or lead_counts.get(k)],
            "monthly": list(monthly.values()),
        },
        "clients": {"active": await Client.find({"status": "active"}).count(), "total": await Client.count()},
        "projects": {"active": await Project.find({"status": {"$in": ["planning", "in_progress"]}}).count(),
                     "on_hold": await Project.find({"status": "on_hold"}).count()},
        "tasks": {
            "open": sum(n for s, n in task_counts.items() if s not in CLOSED_TASK_STATUSES),
            "overdue": await Task.find({"due_date": {"$lt": today, "$ne": None},
                                        "status": {"$nin": CLOSED_TASK_STATUSES}}).count(),
            "by_status": task_counts,
        },
        "leave": {"pending": await LeaveRequest.find({"status": "pending"}).count()},
    }


@router.get("/hr")
async def hr_dashboard(principal: Principal = Depends(require("attendance.view_all"))):
    tz = await company_tz()
    today = today_local(tz)
    states = await _attendance_states()

    days = [(date.fromisoformat(today) - timedelta(days=i)).isoformat() for i in range(6, -1, -1)]
    sessions = await AttendanceSession.find({"work_date": {"$gte": days[0], "$lte": today}}).to_list()
    open_breaks = await attendance_svc.breaks_for([s.id for s in sessions if s.status == "open"])
    now = utcnow()
    daily = {d: {"date": d, "people": set(), "net_seconds": 0, "break_seconds": 0} for d in days}
    for s in sessions:
        if s.status == "open":
            totals = attendance_svc.compute_totals(s, open_breaks[str(s.id)], now)
            net, brk = totals["net_work_seconds"] or 0, totals["total_break_seconds"] or 0
        else:
            net, brk = s.net_work_seconds or 0, s.total_break_seconds or 0
        day = daily.get(s.work_date)
        if day:
            day["people"].add(str(s.employee_id))
            day["net_seconds"] += net
            day["break_seconds"] += brk
    trend = [{**d, "people": len(d["people"])} for d in daily.values()]

    review = await AttendanceSession.find({"review_status": "pending"}).sort("clock_in_at").limit(10).to_list()
    review_people = await people_map(s.employee_id for s in review)
    pending_leave = await LeaveRequest.find({"status": "pending"}).sort("start_date").limit(10).to_list()
    start, end = month_bounds(today[:7])
    month_leave = await LeaveRequest.find({"status": "approved", "start_date": {"$lte": end},
                                           "end_date": {"$gte": start}}).sort("start_date").to_list()
    leave_people = await people_map([r.employee_id for r in pending_leave + month_leave])
    types = {str(t.id): {"name": t.name, "color": t.color} for t in await LeaveType.find_all().to_list()}
    on_leave_today = [r for r in month_leave if r.start_date <= today <= r.end_date]
    holidays = await Holiday.find({"date": {"$gte": today}}).sort("date").limit(5).to_list()
    by_dept = await _group_count(Employee, {}, "department_id")

    def leave_row(r):
        return dump(r, employee=person(leave_people, r.employee_id), leave_type=types.get(str(r.leave_type_id)))

    return {
        "today": {"present": trend[-1]["people"], "net_seconds": trend[-1]["net_seconds"],
                  "break_seconds": trend[-1]["break_seconds"], "on_leave": len(on_leave_today)},
        "states": states,
        "trend": trend,
        "review": [{"id": str(s.id), "employee": person(review_people, s.employee_id), "work_date": s.work_date,
                    "clock_in_at": s.clock_in_at, "status": s.status, "review_reasons": s.review_reasons} for s in review],
        "review_total": await AttendanceSession.find({"review_status": "pending"}).count(),
        "pending_leave": [leave_row(r) for r in pending_leave],
        "month_leave": [leave_row(r) for r in month_leave],
        "on_leave_today": [leave_row(r) for r in on_leave_today],
        "holidays": [dump(h) for h in holidays],
        "employees": {"total": await Employee.count(), "active": states["active_employees"],
                      "departments": len([k for k in by_dept if k != "None"])},
    }


@router.get("/sales")
async def sales_dashboard(principal: Principal = Depends(require("leads.view_all"))):
    tz = await company_tz()
    today = today_local(tz)
    smap = await stage_map()
    won_keys = {k for k, s in smap.items() if s.kind == "won"}
    lost_keys = {k for k, s in smap.items() if s.kind == "lost"}
    leads = await Lead.find({"archived": False}).to_list()
    month_start = local_day_bounds(f"{today[:7]}-01", tz)[0]
    day_start, day_end = local_day_bounds(today, tz)
    counts: dict[str, int] = {}
    for l in leads:
        counts[l.status] = counts.get(l.status, 0) + 1
    won = sum(counts.get(k, 0) for k in won_keys)
    lost = sum(counts.get(k, 0) for k in lost_keys)

    team: dict[str, dict] = {}
    for l in leads:
        key = str(l.assigned_to)
        row = team.setdefault(key, {"id": key, "total": 0, "open": 0, "won": 0, "lost": 0, "won_value": 0.0, "pipeline_value": 0.0})
        row["total"] += 1
        if l.status in won_keys:
            row["won"] += 1
            row["won_value"] += l.value
        elif l.status in lost_keys:
            row["lost"] += 1
        else:
            row["open"] += 1
            row["pipeline_value"] += l.value
    people = await people_map(l.assigned_to for l in leads)
    team_rows = []
    for key, row in team.items():
        closed = row["won"] + row["lost"]
        team_rows.append({**row, "person": people.get(key) or {"id": key, "name": "Unassigned"},
                          "conversion": round(row["won"] * 100 / closed) if closed else None})
    team_rows.sort(key=lambda r: (-r["won_value"], -r["total"]))

    sources: dict[str, int] = {}
    for l in leads:
        sources[l.source or "Unknown"] = sources.get(l.source or "Unknown", 0) + 1

    months = _months_back(today, 6)
    monthly = {m: {"month": m, "new": 0, "won": 0, "value": 0.0} for m in months}
    zone = ZoneInfo(tz)
    for l in leads:
        created = l.created_at.astimezone(zone).strftime("%Y-%m")
        if created in monthly:
            monthly[created]["new"] += 1
        if l.won_at:
            won_month = l.won_at.astimezone(zone).strftime("%Y-%m")
            if won_month in monthly:
                monthly[won_month]["won"] += 1
                monthly[won_month]["value"] += l.value

    lead_ids = [l.id for l in leads]
    follow_due = await LeadActivity.find({"type": "follow_up", "done": False, "lead_id": {"$in": lead_ids},
                                          "due_at": {"$lt": day_end}}).sort("due_at").limit(15).to_list()
    by_id = {str(l.id): l for l in leads}
    fu_people = await people_map(by_id[str(f.lead_id)].assigned_to for f in follow_due)

    return {
        "total": len(leads),
        "new_this_month": sum(1 for l in leads if l.created_at >= month_start),
        "qualified": counts.get("qualified", 0),
        "won": won, "lost": lost,
        "won_value": sum(l.value for l in leads if l.status in won_keys),
        "pipeline_value": sum(l.value for l in leads if l.status not in won_keys | lost_keys),
        "conversion_rate": round(won * 100 / (won + lost)) if won + lost else None,
        "win_rate_all": round(won * 100 / len(leads)) if leads else None,
        "by_status": [{"key": k, "label": s.label, "color": s.color, "count": counts.get(k, 0)}
                      for k, s in smap.items() if s.active or counts.get(k)],
        "by_source": sorted([{"source": k, "count": v} for k, v in sources.items()], key=lambda r: -r["count"]),
        "monthly": list(monthly.values()),
        "team": team_rows,
        "follow_ups_due": [dump(f, lead_name=by_id[str(f.lead_id)].name, overdue=f.due_at < day_start,
                                assignee=person(fu_people, by_id[str(f.lead_id)].assigned_to)) for f in follow_due],
        "follow_ups_due_count": await LeadActivity.find({"type": "follow_up", "done": False, "lead_id": {"$in": lead_ids},
                                                         "due_at": {"$lt": day_end}}).count(),
    }


@router.get("/projects")
async def projects_dashboard(principal: Principal = Depends(require("projects.view_all", "tasks.view_all"))):
    tz = await company_tz()
    today = today_local(tz)
    soon = (date.fromisoformat(today) + timedelta(days=14)).isoformat()
    project_counts = await _group_count(Project, {}, "status")
    open_tasks = await Task.find({"status": {"$nin": CLOSED_TASK_STATUSES}}).to_list()
    review = [t for t in open_tasks if t.status == "in_review"]
    upcoming = await Project.find({"status": {"$in": ACTIVE_PROJECT}, "deadline": {"$ne": None, "$lte": soon}}).sort("deadline").limit(10).to_list()
    progress = await progress_for([p.id for p in upcoming])
    people = await people_map([t.assignee_id for t in open_tasks] + [p.manager_id for p in upcoming])

    assignments: dict[str, dict] = {}
    for t in open_tasks:
        key = str(t.assignee_id)
        row = assignments.setdefault(key, {"person": people.get(key) or {"id": key, "name": "Unassigned"},
                                           "open": 0, "in_progress": 0, "in_review": 0, "blocked": 0, "overdue": 0})
        row["open"] += 1
        if t.status in ("in_progress", "in_review", "blocked"):
            row[t.status] += 1
        if t.due_date and t.due_date < today:
            row["overdue"] += 1

    return {
        "projects": {
            "active": project_counts.get("in_progress", 0) + project_counts.get("planning", 0),
            "in_progress": project_counts.get("in_progress", 0),
            "planning": project_counts.get("planning", 0),
            "on_hold": project_counts.get("on_hold", 0),
            "completed": project_counts.get("completed", 0),
            "overdue": await Project.find({"status": {"$in": ACTIVE_PROJECT}, "deadline": {"$lt": today, "$ne": None}}).count(),
        },
        "tasks": {
            "open": len(open_tasks),
            "overdue": sum(1 for t in open_tasks if t.due_date and t.due_date < today),
            "in_review": len(review),
            "blocked": sum(1 for t in open_tasks if t.status == "blocked"),
            "by_status": await _group_count(Task, {}, "status"),
        },
        "awaiting_review": [dump(t, assignee=person(people, t.assignee_id)) for t in review[:10]],
        "assignments": sorted(assignments.values(), key=lambda r: -r["open"]),
        "upcoming_deadlines": [dump(p, **progress[str(p.id)], manager=person(people, p.manager_id),
                                    overdue=p.deadline < today) for p in upcoming],
    }
