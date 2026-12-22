"""Reminders sent by the background checks. Each is sent once (dedupe keys), however often the checks run."""

from datetime import date, timedelta

from app.core.utils import today_local, utcnow
from app.models import Lead, LeadActivity, Task
from app.models.work import CLOSED_TASK_STATUSES
from app.services.company import company_tz
from app.services.notify import notify


async def task_deadline_reminders() -> int:
    today = today_local(await company_tz())
    tomorrow = (date.fromisoformat(today) + timedelta(days=1)).isoformat()
    sent = 0
    async for t in Task.find({"status": {"$nin": CLOSED_TASK_STATUSES}, "due_date": {"$ne": None, "$lte": tomorrow}}):
        link = f"/tasks/{t.id}"
        if t.due_date < today:
            sent += await notify([t.assignee_id, t.assigned_by], "task_overdue", f"Overdue: {t.title}",
                                 f"was due {t.due_date}", link, dedupe_key=f"task-overdue:{t.id}:{t.due_date}")
        else:
            when = "today" if t.due_date == today else "tomorrow"
            sent += await notify([t.assignee_id], "task_due", f"Due {when}: {t.title}", None, link,
                                 dedupe_key=f"task-due:{t.id}:{t.due_date}")
    return sent


async def follow_up_reminders() -> int:
    """Reminds the lead's owner shortly before each follow-up is due."""
    soon = utcnow() + timedelta(minutes=15)
    sent = 0
    async for activity in LeadActivity.find({"type": "follow_up", "done": False, "reminded": False, "due_at": {"$lte": soon}}):
        lead = await Lead.get(activity.lead_id)
        if lead and not lead.archived:
            sent += await notify([lead.assigned_to], "follow_up", f"Follow-up: {activity.summary}",
                                 f"{lead.name}" + (f" · {lead.company}" if lead.company else ""),
                                 f"/leads?open={lead.id}", dedupe_key=f"follow-up:{activity.id}")
        await LeadActivity.get_pymongo_collection().update_one({"_id": activity.id}, {"$set": {"reminded": True}})
    return sent
