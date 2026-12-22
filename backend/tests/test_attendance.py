import asyncio
from datetime import timedelta

from beanie import PydanticObjectId

from app.core.permissions import Role
from app.core.utils import utcnow
from app.models import AttendanceSession, BreakRecord, CompanySettings
from app.services.attendance import flag_stale_sessions
from tests.conftest import make_user


async def post(client, user, path, **kw):
    return await client.post(f"/api/attendance{path}", headers=user["headers"], **kw)


async def test_full_day_flow(client):
    emp = await make_user(client)
    res = await client.get("/api/attendance/current", headers=emp["headers"])
    assert res.json()["state"] == "off_duty"

    res = await post(client, emp, "/clock-in")
    assert res.status_code == 200, res.text
    assert res.json()["state"] == "working"
    assert res.json()["session"]["clock_in_at"]

    # no second session, no matter how often the button is pressed
    res = await post(client, emp, "/clock-in")
    assert res.status_code == 409 and res.json()["code"] == "ALREADY_CLOCKED_IN"

    # two breaks in one session
    for _ in range(2):
        res = await post(client, emp, "/breaks/start")
        assert res.json()["state"] == "on_break"
        assert (await post(client, emp, "/breaks/start")).json()["code"] == "ALREADY_ON_BREAK"
        # cannot clock out mid-break
        res = await post(client, emp, "/clock-out")
        assert res.status_code == 409 and res.json()["code"] == "ON_BREAK"
        res = await post(client, emp, "/breaks/end")
        assert res.json()["state"] == "working"

    assert (await post(client, emp, "/breaks/end")).json()["code"] == "NOT_ON_BREAK"

    res = await post(client, emp, "/clock-out")
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["state"] == "off_duty"
    finished = body["today_sessions"][-1]
    assert finished["status"] == "closed"
    assert finished["break_count"] == 2
    assert finished["net_work_seconds"] == finished["total_session_seconds"] - finished["total_break_seconds"]

    # and clocking in again later the same day is allowed
    assert (await post(client, emp, "/clock-in")).json()["state"] == "working"
    assert (await post(client, emp, "/clock-out")).status_code == 200


async def test_concurrent_clock_in_creates_one_session(client):
    emp = await make_user(client)
    results = await asyncio.gather(*[post(client, emp, "/clock-in") for _ in range(8)])
    assert [r.status_code for r in results].count(200) == 1
    open_sessions = AttendanceSession.find({"employee_id": PydanticObjectId(emp["id"]), "status": "open"})
    assert await open_sessions.count() == 1


async def test_concurrent_break_start_creates_one_break(client):
    emp = await make_user(client)
    await post(client, emp, "/clock-in")
    results = await asyncio.gather(*[post(client, emp, "/breaks/start") for _ in range(8)])
    assert [r.status_code for r in results].count(200) == 1
    session = (await client.get("/api/attendance/current", headers=emp["headers"])).json()["session"]
    assert len(session["breaks"]) == 1


async def test_missed_clock_out_and_manager_resolution(client):
    emp = await make_user(client)
    hr = await make_user(client, Role.HR_MANAGER)
    await post(client, emp, "/clock-in")
    await post(client, emp, "/breaks/start")
    current = (await client.get("/api/attendance/current", headers=emp["headers"])).json()
    session_id = current["session"]["id"]

    # pretend the session began 20 hours ago
    sid = PydanticObjectId(session_id)
    long_ago = utcnow() - timedelta(hours=20)
    await AttendanceSession.get_pymongo_collection().update_one({"_id": sid}, {"$set": {"clock_in_at": long_ago}})
    await BreakRecord.get_pymongo_collection().update_one(
        {"session_id": sid}, {"$set": {"started_at": long_ago + timedelta(hours=4)}}
    )
    assert await flag_stale_sessions() >= 1
    flagged = await AttendanceSession.get(sid)
    assert flagged.review_status == "pending" and flagged.status == "open"  # flagged, not closed

    res = await post(client, emp, f"/sessions/{session_id}/report-missed", json={"note": "Forgot, left at 6"})
    assert res.status_code == 200, res.text
    assert res.json()["state"] == "off_duty"
    reported = await AttendanceSession.get(sid)
    assert reported.status == "unresolved" and reported.clock_out_at is None
    assert reported.clock_in_at.replace(microsecond=0) == long_ago.replace(microsecond=0)

    # the employee can start a new day
    assert (await post(client, emp, "/clock-in")).json()["state"] == "working"

    # employees cannot correct records
    res = await client.post(f"/api/attendance/sessions/{session_id}/resolve", headers=emp["headers"],
                            json={"reason": "trying"})
    assert res.status_code == 403

    # the manager must supply the missing times
    res = await client.post(f"/api/attendance/sessions/{session_id}/resolve", headers=hr["headers"],
                            json={"reason": "Confirmed with employee"})
    assert res.status_code == 400

    brk = (await BreakRecord.find({"session_id": sid}).to_list())[0]
    end_break = (brk.started_at + timedelta(minutes=30)).isoformat()
    clock_out = (long_ago + timedelta(hours=9)).isoformat()
    res = await client.post(f"/api/attendance/sessions/{session_id}/resolve", headers=hr["headers"], json={
        "reason": "Confirmed with employee",
        "clock_out_at": clock_out,
        "breaks": [{"id": str(brk.id), "ended_at": end_break}],
    })
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["status"] == "closed" and body["review_status"] == "resolved" and body["corrected"]
    assert body["total_session_seconds"] == 9 * 3600
    assert body["total_break_seconds"] == 30 * 60
    assert body["net_work_seconds"] == 9 * 3600 - 30 * 60
    assert any(h["action"] == "attendance.corrected" for h in body["history"])


async def test_employee_sees_only_own_history(client):
    a = await make_user(client)
    b = await make_user(client)
    await post(client, a, "/clock-in")
    res = await client.get(f"/api/attendance?employee_id={a['id']}", headers=b["headers"])
    assert res.status_code == 403
    res = await client.get("/api/attendance", headers=b["headers"])
    assert all(row["employee_id"] == b["id"] for row in res.json()["items"])
    assert (await client.get("/api/attendance/live", headers=b["headers"])).status_code == 403


async def test_no_fixed_hours_are_enforced(client):
    """Flagging can be switched off entirely, and nothing ever blocks clocking in at any hour."""
    settings = await CompanySettings.find_one()
    settings.review_open_session_hours = 0
    settings.review_open_break_hours = 0
    await settings.save()
    try:
        emp = await make_user(client)
        await post(client, emp, "/clock-in")
        await AttendanceSession.get_pymongo_collection().update_many(
            {"status": "open"}, {"$set": {"clock_in_at": utcnow() - timedelta(hours=40)}}
        )
        assert await flag_stale_sessions() == 0
    finally:
        settings.review_open_session_hours = 16
        settings.review_open_break_hours = 4
        await settings.save()
