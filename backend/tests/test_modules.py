import asyncio
from datetime import date, timedelta

from app.core.permissions import Role
from tests.conftest import make_user, sign_in


async def test_lead_scope_duplicates_and_single_conversion(client):
    manager = await make_user(client, Role.SALES_MANAGER)
    rep = await make_user(client, Role.SALES_EXECUTIVE)
    other_rep = await make_user(client, Role.SALES_EXECUTIVE)
    plain = await make_user(client)

    res = await client.post("/api/leads", headers=manager["headers"], json={
        "name": "Ravi Kumar", "company": "Kumar Traders", "phone": "+91 99887 76655",
        "email": "ravi@kumar.in", "assigned_to": rep["id"], "value": 50000, "source": "Referral",
    })
    assert res.status_code == 201, res.text
    lead = res.json()
    assert lead["lead_code"].startswith("LD-") and lead["assignee"]["id"] == rep["id"]

    # the same phone typed differently is caught
    res = await client.post("/api/leads", headers=rep["headers"], json={"name": "Ravi K", "phone": "9988776655"})
    assert res.status_code == 409 and res.json()["code"] == "POSSIBLE_DUPLICATE"

    # sales executives see only their own leads; employees see none
    assert (await client.get(f"/api/leads/{lead['id']}", headers=other_rep["headers"])).status_code == 404
    assert (await client.get("/api/leads", headers=plain["headers"])).status_code == 403
    mine = (await client.get("/api/leads", headers=rep["headers"])).json()
    assert [l["id"] for l in mine["items"]] == [lead["id"]]

    # executives cannot reassign
    res = await client.post(f"/api/leads/{lead['id']}/assign", headers=rep["headers"], json={"assigned_to": other_rep["id"]})
    assert res.status_code == 403

    # conversion requires Won, then happens exactly once even when clicked repeatedly
    res = await client.post(f"/api/leads/{lead['id']}/convert", headers=rep["headers"], json={})
    assert res.status_code == 400
    res = await client.patch(f"/api/leads/{lead['id']}", headers=rep["headers"], json={"status": "won"})
    assert res.json()["status"] == "won" and res.json()["won_at"]
    results = await asyncio.gather(*[
        client.post(f"/api/leads/{lead['id']}/convert", headers=rep["headers"], json={}) for _ in range(5)
    ])
    assert [r.status_code for r in results].count(200) == 1
    clients = (await client.get("/api/clients", headers=manager["headers"], params={"q": "Kumar"})).json()
    assert clients["total"] == 1
    detail = (await client.get(f"/api/leads/{lead['id']}", headers=rep["headers"])).json()
    assert detail["client"] and any(a["type"] == "status_change" for a in detail["activities"])


async def test_lead_import_dry_run_then_commit(client):
    manager = await make_user(client, Role.SALES_MANAGER)
    csv_text = (
        "Name,Company,Phone,Email,Lead Source,Status,Estimated Value\n"
        "Meena Shah,Shah & Co,9123456780,meena@shah.co,Website,Contacted,\"12,000\"\n"
        "Meena again,,9123456780,,,,\n"
        ",No Name,,,,,\n"
        "Arjun Das,Das Infra,9000011111,arjun@das.in,Phone,Bogus,\n"
    )
    files = {"file": ("leads.csv", csv_text.encode(), "text/csv")}
    res = await client.post("/api/leads/import", headers=manager["headers"], files=files, data={"dry_run": "true"})
    assert res.status_code == 200, res.text
    body = res.json()
    assert body["summary"] == {"ok": 1, "duplicate": 1, "error": 2} and body["created"] == 0
    res = await client.post("/api/leads/import", headers=manager["headers"], files=files, data={"dry_run": "false"})
    assert res.json()["created"] == 1
    found = (await client.get("/api/leads", headers=manager["headers"], params={"q": "Meena Shah"})).json()
    assert found["items"][0]["value"] == 12000 and found["items"][0]["status"] == "contacted"


async def test_leave_overlap_approval_and_balance(client):
    hr = await make_user(client, Role.HR_MANAGER)
    emp = await make_user(client)
    types = (await client.get("/api/leave/types", headers=emp["headers"])).json()
    casual = next(t for t in types if t["code"] == "CL")
    res = await client.patch(f"/api/leave/types/{casual['id']}", headers=hr["headers"], json={
        "name": casual["name"], "code": "CL", "color": casual["color"], "annual_allowance": 3,
        "is_paid": True, "allow_half_day": True, "active": True,
    })
    assert res.status_code == 200, res.text

    monday = date.today() + timedelta(days=(7 - date.today().weekday()) + 7)  # a Monday two weeks out
    body = {"leave_type_id": casual["id"], "start_date": monday.isoformat(),
            "end_date": (monday + timedelta(days=1)).isoformat(), "reason": "Family function"}
    res = await client.post("/api/leave/requests", headers=emp["headers"], json=body)
    assert res.status_code == 201, res.text
    assert res.json()["days"] == 2
    request_id = res.json()["id"]

    res = await client.post("/api/leave/requests", headers=emp["headers"], json={**body, "start_date": body["end_date"]})
    assert res.status_code == 409 and res.json()["code"] == "LEAVE_OVERLAP"

    later = monday + timedelta(days=7)
    res = await client.post("/api/leave/requests", headers=emp["headers"], json={
        **body, "start_date": later.isoformat(), "end_date": (later + timedelta(days=2)).isoformat()})
    assert res.status_code == 400 and res.json()["code"] == "INSUFFICIENT_BALANCE"

    # a weekend-only request needs no leave
    saturday = monday - timedelta(days=2)
    res = await client.post("/api/leave/requests", headers=emp["headers"], json={
        **body, "start_date": saturday.isoformat(), "end_date": (saturday + timedelta(days=1)).isoformat()})
    assert res.status_code == 400

    assert (await client.post(f"/api/leave/requests/{request_id}/decision", headers=emp["headers"],
                              json={"decision": "approve"})).status_code == 403
    res = await client.post(f"/api/leave/requests/{request_id}/decision", headers=hr["headers"],
                            json={"decision": "approve", "comment": "Enjoy"})
    assert res.status_code == 200 and res.json()["status"] == "approved"
    # leave counts against the year it is taken in, which is next year when the test runs in late December
    balance = (await client.get("/api/leave/balance", headers=emp["headers"],
                                params={"year": monday.year})).json()
    cl = next(b for b in balance["items"] if b["leave_type"]["code"] == "CL")
    assert cl["used"] == 2 and cl["available"] == 1
    notes = (await client.get("/api/notifications", headers=emp["headers"])).json()
    assert any(n["kind"] == "leave_approved" for n in notes["items"])


async def test_tasks_permissions_review_and_progress(client):
    pm = await make_user(client, Role.PROJECT_MANAGER)
    dev = await make_user(client)
    outsider = await make_user(client)

    res = await client.post("/api/projects", headers=pm["headers"], json={"name": "Website revamp", "member_ids": [dev["id"]]})
    assert res.status_code == 201, res.text
    project = res.json()
    assert (await client.post("/api/projects", headers=dev["headers"], json={"name": "Nope"})).status_code == 403

    ids = []
    for title in ("Design", "Build", "Launch"):
        res = await client.post("/api/tasks", headers=pm["headers"], json={
            "title": title, "project_id": project["id"], "assignee_id": dev["id"], "due_date": "2020-01-01"})
        assert res.status_code == 201, res.text
        ids.append(res.json()["id"])

    # an employee cannot hand work to someone else, but can make a task for themselves
    assert (await client.post("/api/tasks", headers=dev["headers"], json={"title": "Do this", "assignee_id": outsider["id"]})).status_code == 403
    assert (await client.post("/api/tasks", headers=dev["headers"], json={"title": "Personal todo"})).status_code == 201
    assert (await client.get(f"/api/tasks/{ids[0]}", headers=outsider["headers"])).status_code == 404

    # the assignee moves work along but cannot mark it completed
    res = await client.patch(f"/api/tasks/{ids[0]}", headers=dev["headers"], json={"status": "completed"})
    assert res.status_code == 403
    res = await client.patch(f"/api/tasks/{ids[0]}", headers=dev["headers"], json={"due_date": "2030-01-01"})
    assert res.status_code == 403
    assert (await client.patch(f"/api/tasks/{ids[0]}", headers=dev["headers"], json={"status": "in_review"})).status_code == 200
    res = await client.post(f"/api/tasks/{ids[0]}/review", headers=pm["headers"], json={"decision": "approve"})
    assert res.json()["status"] == "completed" and res.json()["reviewer"]["id"] == pm["id"]
    await client.patch(f"/api/tasks/{ids[2]}", headers=pm["headers"], json={"status": "cancelled"})

    detail = (await client.get(f"/api/projects/{project['id']}", headers=dev["headers"])).json()
    assert detail["task_total"] == 2 and detail["task_completed"] == 1 and detail["progress"] == 50
    overdue = (await client.get("/api/tasks", headers=dev["headers"], params={"due": "overdue"})).json()
    assert [t["title"] for t in overdue["items"]] == ["Build"]

    files = {"file": ("notes.txt", b"hello", "text/plain")}
    res = await client.post(f"/api/tasks/{ids[1]}/attachments", headers=dev["headers"], files=files)
    assert res.status_code == 201, res.text
    res = await client.get(f"/api/tasks/{ids[1]}/attachments/{res.json()['id']}", headers=pm["headers"])
    assert res.status_code == 200 and res.content == b"hello"
    bad = {"file": ("evil.html", b"<script>", "text/html")}
    assert (await client.post(f"/api/tasks/{ids[1]}/attachments", headers=dev["headers"], files=bad)).status_code == 400


async def test_employee_admin_rules(client):
    admin = await make_user(client, Role.ADMIN)
    hr = await make_user(client, Role.HR_MANAGER)
    res = await client.post("/api/employees", headers=hr["headers"], json={
        "full_name": "New Joiner", "work_email": "joiner@example.com", "role": "admin"})
    assert res.status_code == 403  # only a Super Admin grants Admin
    res = await client.post("/api/employees", headers=hr["headers"], json={
        "full_name": "New Joiner", "work_email": "joiner@example.com", "phone": "9000000001", "role": "employee"})
    assert res.status_code == 201, res.text
    created = res.json()
    access = await sign_in(client, "9000000001", created["login"]["password"], "joiner@example.com")
    token = {"Authorization": f"Bearer {access}"}
    # a handed-over password must be changed before anything else
    res = await client.get("/api/attendance/current", headers=token)
    assert res.status_code == 403 and res.json()["code"] == "PASSWORD_CHANGE_REQUIRED"

    employee_id = created["employee"]["id"]
    res = await client.patch(f"/api/employees/{employee_id}/status", headers=hr["headers"], json={"is_active": False})
    assert res.status_code == 200
    assert (await client.get("/api/auth/me", headers=token)).status_code == 401
    assert (await client.patch(f"/api/employees/{admin['id']}/status", headers=hr["headers"],
                               json={"is_active": False})).status_code == 403


async def test_dashboards_and_reports_respond(client):
    boss = await make_user(client, Role.SUPER_ADMIN)
    for path in ("/api/dashboard/me", "/api/dashboard/overview", "/api/dashboard/hr", "/api/dashboard/sales",
                 "/api/dashboard/projects", "/api/reports/attendance/summary", "/api/reports/attendance/daily",
                 "/api/reports/attendance/sessions?kind=review", "/api/reports/leave", "/api/reports/sales",
                 "/api/reports/projects", f"/api/reports/attendance/employee?employee_id={boss['id']}",
                 "/api/settings/roles", "/api/audit", "/api/employees", "/api/directory", "/api/attendance/live"):
        res = await client.get(path, headers=boss["headers"])
        assert res.status_code == 200, f"{path}: {res.text}"
    res = await client.get("/api/reports/attendance/summary?format=csv", headers=boss["headers"])
    assert res.headers["content-type"].startswith("text/csv")
    emp = await make_user(client)
    assert (await client.get("/api/dashboard/overview", headers=emp["headers"])).status_code == 403
    assert (await client.get("/api/reports/sales", headers=emp["headers"])).status_code == 403
    assert (await client.get("/api/dashboard", headers=emp["headers"])).json() == {"available": ["me"]}
