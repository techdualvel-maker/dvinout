"""Imports the original DualVel CRM (Node + SQLite) into this system.

Brings over departments, user accounts (people keep their passwords), leads, notes, stage history and
follow-ups. Safe to run more than once: anything already imported is skipped.

    python -m app.cli import-legacy ../legacy/data.db
"""

import sqlite3
from datetime import datetime

from beanie import PydanticObjectId

from app.core.db import database, next_code
from app.core.permissions import Role
from app.core.utils import local_date, normalize_email, normalize_phone, phone_key, to_utc
from app.models import Department, Employee, Lead, LeadActivity, User
from app.services.company import company_tz

STAGES = {
    "new_lead": "new", "rnr": "contacted", "follow_up": "contacted", "prospect": "interested",
    "hot_prospect": "negotiation", "converted": "won", "junk": "lost",
}
EVENT_TYPES = {"created": "created", "stage": "status_change", "note": "note", "assigned": "assignment",
               "edited": "edited", "followup": "note"}


def _when(value: str | None, tz: str) -> datetime | None:
    # The old app stored the computer's local time as text.
    if not value:
        return None
    return to_utc(datetime.fromisoformat(value.replace(" ", "T")), tz)


async def _seen(key: str) -> PydanticObjectId | None:
    row = await database()["legacy_imports"].find_one({"_id": key})
    return row["target"] if row else None


async def _remember(key: str, target: PydanticObjectId) -> None:
    await database()["legacy_imports"].update_one({"_id": key}, {"$set": {"target": target}}, upsert=True)


async def run(path: str) -> None:
    tz = await company_tz()
    db = sqlite3.connect(f"file:{path}?mode=ro", uri=True)
    db.row_factory = sqlite3.Row
    tables = {r[0] for r in db.execute("SELECT name FROM sqlite_master WHERE type='table'")}

    departments: dict[int, PydanticObjectId] = {}
    for row in db.execute("SELECT * FROM departments") if "departments" in tables else []:
        existing = await Department.find_one({"name_key": row["name"].lower()})
        if not existing:
            existing = Department(name=row["name"], name_key=row["name"].lower())
            await existing.insert()
        departments[row["id"]] = existing.id

    users: dict[int, PydanticObjectId] = {}
    imported_users = 0
    for row in db.execute("SELECT * FROM users ORDER BY id"):
        key = f"user:{row['id']}"
        target = await _seen(key)
        email = normalize_email(row["email"])
        if not target:
            existing = await User.find_one({"email": email})
            if existing:
                target = existing.id
            else:
                salt, digest = row["password_hash"].split(":")
                new_id = PydanticObjectId()
                await User(
                    id=new_id, email=email, phone=normalize_phone(row["phone"]),
                    password_hash=f"scrypt${salt}${digest}",
                    role=Role.SUPER_ADMIN if row["role"] == "admin" else Role.SALES_EXECUTIVE,
                    is_active=bool(row["active"]), must_change_password=bool(row["must_change_password"]),
                ).insert()
                created = _when(row["created_at"], tz)
                await Employee(
                    id=new_id, employee_code=await next_code("EMP"), full_name=row["name"], work_email=email,
                    phone=normalize_phone(row["phone"]),
                    department_id=departments.get(row["department_id"]) if "department_id" in row.keys() else None,
                    joining_date=local_date(created, tz) if created else None,
                ).insert()
                target = new_id
                imported_users += 1
            await _remember(key, target)
        users[row["id"]] = target

    sales = {r["lead_id"]: r for r in db.execute("SELECT * FROM sales")} if "sales" in tables else {}
    imported_leads = 0
    for row in db.execute("SELECT * FROM leads ORDER BY id"):
        key = f"lead:{row['id']}"
        if await _seen(key):
            continue
        status = STAGES.get(row["stage"], "new")
        sale = sales.get(row["id"])
        lead = Lead(
            lead_code=await next_code("LD", 5), name=row["name"], company=row["company"] or None,
            phone=row["phone"] or None, phone_key=phone_key(row["phone"]), email=normalize_email(row["email"]),
            source=row["source"] or None, assigned_to=users.get(row["owner_id"]), value=row["value"] or 0,
            status=status, notes=row["notes"] or None, created_by=users.get(row["created_by"]),
            won_at=_when(sale["closed_on"] + " 00:00:00", tz) if sale else None,
            created_at=_when(row["created_at"], tz), updated_at=_when(row["updated_at"], tz),
        )
        await lead.insert()
        for event in db.execute("SELECT * FROM lead_events WHERE lead_id = ? ORDER BY id", (row["id"],)):
            await LeadActivity(
                lead_id=lead.id, type=EVENT_TYPES.get(event["type"], "note"), summary=(event["detail"] or event["type"])[:200],
                actor_id=users.get(event["user_id"]), created_at=_when(event["created_at"], tz),
            ).insert()
        for fu in db.execute("SELECT * FROM followups WHERE lead_id = ?", (row["id"],)) if "followups" in tables else []:
            await LeadActivity(
                lead_id=lead.id, type="follow_up", summary=fu["title"][:200], actor_id=users.get(fu["user_id"]),
                due_at=_when(fu["start_at"], tz), done=bool(fu["done"]), reminded=True,
                created_at=_when(fu["created_at"], tz),
            ).insert()
        open_fu = await LeadActivity.find({"lead_id": lead.id, "type": "follow_up", "done": False}).sort("due_at").first_or_none()
        if open_fu:
            await Lead.get_pymongo_collection().update_one({"_id": lead.id}, {"$set": {"next_follow_up_at": open_fu.due_at}})
        await _remember(key, lead.id)
        imported_leads += 1

    print(f"Imported {imported_users} user(s) and {imported_leads} lead(s) from {path}.")
    print("Old 'admin' accounts became Super Admins and 'sales' accounts Sales Executives; adjust roles in the app.")
