"""Clock in / out and breaks.

Working hours are flexible: nothing here limits when or how long anyone works or rests. The rules
only keep the record valid (one open session, one open break, transitions in order), and all times
come from the server clock.

States:  off_duty --clock in--> working --start break--> on_break --end break--> working
         working --clock out--> off_duty

Each open session carries the employee's live `state` and a `version`. Every transition is a single
conditional update on (state, version), so double clicks, two open tabs or two devices can never
produce overlapping breaks or a clock-out in the middle of a break.
"""

from datetime import datetime

from beanie import PydanticObjectId
from pymongo.errors import DuplicateKeyError

from app.core.errors import bad_request, conflict, not_found
from app.core.utils import local_date, seconds_between, utcnow
from app.models import AttendanceSession, BreakRecord, Correction
from app.services.audit import audit
from app.services.company import company_settings, company_tz
from app.services.notify import notify
from app.services.people import name_of, users_with_permission

STATE_CHANGED = "Your attendance changed in another tab or device. The page has been refreshed."


def _sessions():
    return AttendanceSession.get_pymongo_collection()


def _breaks():
    return BreakRecord.get_pymongo_collection()


async def open_session(employee_id: PydanticObjectId) -> AttendanceSession | None:
    return await AttendanceSession.find_one({"employee_id": employee_id, "status": "open"})


async def breaks_for(session_ids: list[PydanticObjectId]) -> dict[str, list[BreakRecord]]:
    found: dict[str, list[BreakRecord]] = {str(i): [] for i in session_ids}
    if session_ids:
        rows = await BreakRecord.find({"session_id": {"$in": session_ids}}).sort("started_at").to_list()
        for b in rows:
            found[str(b.session_id)].append(b)
    return found


def compute_totals(session: AttendanceSession, breaks: list[BreakRecord], now: datetime) -> dict:
    """Durations in seconds. Live for an open session; None where a time is still unknown."""
    if session.status == "open":
        end = now
    elif session.clock_out_at:
        end = session.clock_out_at
    else:
        end = None  # ended without a clock-out; waiting for a manager

    break_seconds, current_break, unknown_break = 0, None, False
    for b in breaks:
        if b.ended_at:
            break_seconds += seconds_between(b.started_at, b.ended_at)
        elif b.status == "open" and session.status == "open":
            current_break = seconds_between(b.started_at, now)
            break_seconds += current_break
        else:
            unknown_break = True

    total = seconds_between(session.clock_in_at, end) if end else None
    return {
        "total_session_seconds": total,
        "total_break_seconds": break_seconds,
        "net_work_seconds": max(0, total - break_seconds) if total is not None else None,
        "break_count": len(breaks),
        "current_break_seconds": current_break,
        "has_unknown_break": unknown_break,
    }


def session_out(session: AttendanceSession, breaks: list[BreakRecord], now: datetime, **extra) -> dict:
    return {
        "id": str(session.id),
        "employee_id": str(session.employee_id),
        "work_date": session.work_date,
        "clock_in_at": session.clock_in_at,
        "clock_out_at": session.clock_out_at,
        "status": session.status,
        "state": session.state if session.status == "open" else "off_duty",
        "review_status": session.review_status,
        "review_reasons": session.review_reasons,
        "review_note": session.review_note,
        "proposed_clock_out_at": session.proposed_clock_out_at,
        "corrected": session.corrected,
        "corrections": [c.model_dump(mode="json") for c in session.corrections],
        "breaks": [
            {
                "id": str(b.id),
                "started_at": b.started_at,
                "ended_at": b.ended_at,
                "status": b.status,
                "duration_seconds": seconds_between(b.started_at, b.ended_at) if b.ended_at else None,
                "corrected": b.corrected,
            }
            for b in breaks
        ],
        **compute_totals(session, breaks, now),
        **extra,
    }


async def _transition(session: AttendanceSession, expected_state: str, set_fields: dict, inc: dict | None = None) -> bool:
    result = await _sessions().update_one(
        {"_id": session.id, "status": "open", "state": expected_state, "version": session.version},
        {"$set": {**set_fields, "updated_at": utcnow()}, "$inc": {"version": 1, **(inc or {})}},
    )
    return result.modified_count == 1


async def clock_in(employee_id: PydanticObjectId) -> None:
    now = utcnow()
    session = AttendanceSession(
        employee_id=employee_id,
        work_date=local_date(now, await company_tz()),
        clock_in_at=now,
    )
    try:
        await session.insert()
    except DuplicateKeyError:
        raise conflict("You are already clocked in.", "ALREADY_CLOCKED_IN")


async def start_break(employee_id: PydanticObjectId) -> None:
    session = await open_session(employee_id)
    if not session:
        raise conflict("Clock in before starting a break.", "NOT_CLOCKED_IN")
    if session.state == "on_break":
        raise conflict("You are already on a break.", "ALREADY_ON_BREAK")
    now = utcnow()
    if not await _transition(session, "working", {"state": "on_break"}):
        raise conflict(STATE_CHANGED, "STATE_CHANGED")
    try:
        await BreakRecord(employee_id=employee_id, session_id=session.id, started_at=now).insert()
    except DuplicateKeyError:
        pass  # the open break already exists; the session state above is still correct


async def end_break(employee_id: PydanticObjectId) -> None:
    session = await open_session(employee_id)
    if not session:
        raise conflict("You are not clocked in.", "NOT_CLOCKED_IN")
    if session.state != "on_break":
        raise conflict("You are not on a break.", "NOT_ON_BREAK")
    now = utcnow()
    current = await BreakRecord.find_one({"session_id": session.id, "status": "open"})
    if current:
        result = await _breaks().update_one(
            {"_id": current.id, "status": "open"},
            {"$set": {
                "status": "closed",
                "ended_at": now,
                "duration_seconds": seconds_between(current.started_at, now),
                "updated_at": now,
            }},
        )
        if result.modified_count != 1:
            raise conflict(STATE_CHANGED, "STATE_CHANGED")
    if not await _transition(session, "on_break", {"state": "working"}):
        raise conflict(STATE_CHANGED, "STATE_CHANGED")


async def clock_out(employee_id: PydanticObjectId) -> None:
    session = await open_session(employee_id)
    if not session:
        raise conflict("You are not clocked in.", "NOT_CLOCKED_IN")
    if session.state == "on_break":
        raise conflict("You are on a break. End the break before clocking out.", "ON_BREAK")
    breaks = (await breaks_for([session.id]))[str(session.id)]
    now = utcnow()
    final = session.model_copy(update={"status": "closed", "clock_out_at": now})
    totals = compute_totals(final, breaks, now)
    # The version check guarantees no break started or ended after the breaks were read.
    ok = await _transition(session, "working", {
        "status": "closed",
        "state": "off_duty",
        "clock_out_at": now,
        "break_count": totals["break_count"],
        "total_session_seconds": totals["total_session_seconds"],
        "total_break_seconds": totals["total_break_seconds"],
        "net_work_seconds": totals["net_work_seconds"],
    })
    if not ok:
        raise conflict(STATE_CHANGED, "STATE_CHANGED")


async def _notify_reviewers(session: AttendanceSession, title: str, body: str) -> None:
    reviewers = await users_with_permission("attendance.correct")
    await notify(reviewers, "attendance_review", title, body, "/attendance/review", skip=session.employee_id)


async def report_missed_clock_out(
    actor, session_id: PydanticObjectId, left_at: datetime | None, note: str | None
) -> None:
    """The employee says they forgot to clock out. The clock-in is kept exactly as recorded, no
    clock-out is invented, and the session waits for a manager; the employee can clock in again."""
    session = await AttendanceSession.get(session_id)
    if not session or session.employee_id != actor.id:
        raise not_found("Attendance session")
    if session.status != "open":
        raise conflict("That session is already closed.", "STATE_CHANGED")
    now = utcnow()
    if left_at and not (session.clock_in_at < left_at <= now):
        raise bad_request("The time you left must be after you clocked in and not in the future.")

    reasons = list(dict.fromkeys([*session.review_reasons, "missed_clock_out"]))
    if session.state == "on_break":
        reasons.append("open_break")
    result = await _sessions().update_one(
        {"_id": session.id, "status": "open", "version": session.version},
        {"$set": {
            "status": "unresolved",
            "state": "off_duty",
            "review_status": "pending",
            "review_reasons": reasons,
            "review_note": note,
            "proposed_clock_out_at": left_at,
            "flagged_at": now,
            "updated_at": now,
        }, "$inc": {"version": 1}},
    )
    if result.modified_count != 1:
        raise conflict(STATE_CHANGED, "STATE_CHANGED")
    await _breaks().update_many(
        {"session_id": session.id, "status": "open"}, {"$set": {"status": "unresolved", "updated_at": now}}
    )
    name = await name_of(session.employee_id)
    await audit(actor, "attendance.missed_clock_out_reported", "attendance_session", session.id,
                f"{name} reported a missed clock-out for {session.work_date}", reason=note)
    await _notify_reviewers(session, f"{name} missed a clock-out",
                            f"Session from {session.work_date} needs a clock-out time.")


async def flag_stale_sessions() -> int:
    """Background check. Flags (never closes) sessions and breaks left open unusually long."""
    cfg = await company_settings()
    now = utcnow()
    flagged = 0

    async def flag(session_id: PydanticObjectId, reason: str, message: str) -> None:
        nonlocal flagged
        session = await AttendanceSession.find_one(
            {"_id": session_id, "status": "open", "review_reasons": {"$ne": reason}}
        )
        if not session:
            return
        await _sessions().update_one(
            {"_id": session.id},
            {"$set": {"review_status": "pending", "flagged_at": now, "updated_at": now},
             "$addToSet": {"review_reasons": reason}},
        )
        flagged += 1
        await notify([session.employee_id], "attendance_review", "Check your attendance", message, "/attendance")
        name = await name_of(session.employee_id)
        await _notify_reviewers(session, f"{name}'s attendance needs review", message)
        await audit(None, "attendance.flagged", "attendance_session", session.id, f"Flagged: {reason}")

    if cfg.review_open_session_hours > 0:
        cutoff = now.timestamp() - cfg.review_open_session_hours * 3600
        async for s in AttendanceSession.find({"status": "open", "review_reasons": {"$ne": "long_open_session"}}):
            if s.clock_in_at.timestamp() < cutoff:
                await flag(s.id, "long_open_session",
                           f"Clocked in for over {cfg.review_open_session_hours} hours. Forgot to clock out?")

    if cfg.review_open_break_hours > 0:
        cutoff = now.timestamp() - cfg.review_open_break_hours * 3600
        async for b in BreakRecord.find({"status": "open"}):
            if b.started_at.timestamp() < cutoff:
                await flag(b.session_id, "long_open_break",
                           f"On a break for over {cfg.review_open_break_hours} hours. Forgot to end it?")
    return flagged


def _snapshot(session: AttendanceSession, breaks: list[BreakRecord]) -> dict:
    return {
        "clock_in_at": session.clock_in_at,
        "clock_out_at": session.clock_out_at,
        "status": session.status,
        "breaks": [{"id": str(b.id), "started_at": b.started_at, "ended_at": b.ended_at} for b in breaks],
    }


async def resolve_session(
    actor,
    session_id: PydanticObjectId,
    *,
    reason: str,
    clock_in_at: datetime | None = None,
    clock_out_at: datetime | None = None,
    break_edits: list[dict] | None = None,
) -> None:
    """A manager corrects a session and/or marks it reviewed. Nothing is deleted; the original
    values, the new values, who changed them, when and why all go to the audit log."""
    session = await AttendanceSession.get(session_id)
    if not session:
        raise not_found("Attendance session")
    breaks = (await breaks_for([session.id]))[str(session.id)]
    before = _snapshot(session, breaks)
    now = utcnow()

    new_in = clock_in_at or session.clock_in_at
    new_out = clock_out_at or session.clock_out_at
    if session.status == "unresolved" and not new_out:
        raise bad_request("Enter the clock-out time to resolve this session.")
    if new_out and not (new_in < new_out <= now):
        raise bad_request("Clock-out must be after clock-in and not in the future.")
    if new_in > now:
        raise bad_request("Clock-in cannot be in the future.")
    closing = new_out is not None

    # Apply break edits in memory, then validate the whole timeline at once.
    by_id = {str(b.id): b for b in breaks}
    timeline: list[dict] = [
        {"id": str(b.id), "started_at": b.started_at, "ended_at": b.ended_at, "status": b.status, "changed": False}
        for b in breaks
    ]
    entries = {t["id"]: t for t in timeline}
    for edit in break_edits or []:
        if edit.get("id"):
            entry = entries.get(edit["id"])
            if not entry:
                raise bad_request("Unknown break.")
            if edit.get("started_at"):
                entry["started_at"], entry["changed"] = edit["started_at"], True
            if edit.get("ended_at"):
                entry["ended_at"], entry["changed"] = edit["ended_at"], True
        else:
            if not edit.get("started_at") or not edit.get("ended_at"):
                raise bad_request("A missing break needs both a start and an end time.")
            timeline.append({"id": None, "started_at": edit["started_at"], "ended_at": edit["ended_at"],
                             "status": "closed", "changed": True})
    timeline.sort(key=lambda t: t["started_at"])

    limit = new_out or now
    previous_end = new_in
    for i, t in enumerate(timeline):
        last = i == len(timeline) - 1
        if t["ended_at"] is None:
            if closing:
                raise bad_request("Every break needs an end time before the session can be closed.")
            if not last or t["status"] == "unresolved":
                raise bad_request("Only the most recent break may still be in progress.")
        if t["started_at"] < previous_end:
            raise bad_request("Breaks must fall inside the session and must not overlap.")
        if t["ended_at"] is not None and not (t["started_at"] < t["ended_at"] <= limit):
            raise bad_request("Each break must end after it starts and within the session.")
        previous_end = t["ended_at"] or t["started_at"]

    has_open_break = any(t["ended_at"] is None for t in timeline)
    changed = (
        new_in != session.clock_in_at
        or new_out != session.clock_out_at
        or any(t["changed"] for t in timeline)
    )

    tz = await company_tz()
    update: dict = {
        "review_status": "resolved" if session.review_status != "none" else "none",
        "updated_at": now,
    }
    if changed:
        update.update({
            "clock_in_at": new_in,
            "work_date": local_date(new_in, tz),
            "clock_out_at": new_out,
            "corrected": True,
        })
        if closing:
            update.update({"status": "closed", "state": "off_duty"})
        else:
            update["state"] = "on_break" if has_open_break else "working"

    actor_name = await name_of(actor.id)
    query = {"_id": session.id, "version": session.version}
    ops: dict = {"$set": update, "$inc": {"version": 1}}
    if changed:
        after_preview = {
            "clock_in_at": new_in, "clock_out_at": new_out,
            "breaks": [{"id": t["id"], "started_at": t["started_at"], "ended_at": t["ended_at"]} for t in timeline],
        }
        ops["$push"] = {"corrections": Correction(
            by=actor.id, by_name=actor_name, reason=reason, changes={"before": before, "after": after_preview}
        ).model_dump(mode="python")}
    result = await _sessions().update_one(query, ops)
    if result.modified_count != 1:
        raise conflict("This session changed while you were editing it. Reload and try again.", "STATE_CHANGED")

    for t in timeline:
        if not t["changed"]:
            continue
        fields = {
            "started_at": t["started_at"],
            "ended_at": t["ended_at"],
            "status": "closed" if t["ended_at"] else "open",
            "duration_seconds": seconds_between(t["started_at"], t["ended_at"]) if t["ended_at"] else None,
            "corrected": True,
            "updated_at": now,
        }
        if t["id"]:
            await _breaks().update_one({"_id": by_id[t["id"]].id}, {"$set": fields})
        else:
            await BreakRecord(employee_id=session.employee_id, session_id=session.id, **fields).insert()

    # Store final totals for closed sessions so reports never have to guess.
    session = await AttendanceSession.get(session.id)
    breaks = (await breaks_for([session.id]))[str(session.id)]
    if session.status == "closed":
        totals = compute_totals(session, breaks, now)
        await _sessions().update_one({"_id": session.id}, {"$set": {
            "break_count": totals["break_count"],
            "total_session_seconds": totals["total_session_seconds"],
            "total_break_seconds": totals["total_break_seconds"],
            "net_work_seconds": totals["net_work_seconds"],
        }})

    employee_name = await name_of(session.employee_id)
    if changed:
        await audit(actor, "attendance.corrected", "attendance_session", session.id,
                    f"Corrected {employee_name}'s attendance for {session.work_date}",
                    before=before, after=_snapshot(session, breaks), reason=reason)
        await notify([session.employee_id], "attendance_corrected", "Your attendance was corrected",
                     f"{actor_name} corrected your session on {session.work_date}: {reason}", "/attendance",
                     skip=actor.id)
    else:
        await audit(actor, "attendance.reviewed", "attendance_session", session.id,
                    f"Reviewed {employee_name}'s attendance for {session.work_date} (no change)", reason=reason)
