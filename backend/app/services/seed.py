"""Default reference data, created once on an empty database and editable in the app afterwards."""

from app.models import LeaveType, Option, PipelineStage
from app.services.company import company_settings

DEFAULT_STAGES = [
    # key, label, colour, kind — colours follow the original DualVel stage palette
    ("new", "New", "#2563eb", "open"),
    ("contacted", "Contacted", "#64748b", "open"),
    ("interested", "Interested", "#ca8a04", "open"),
    ("qualified", "Qualified", "#7c3aed", "open"),
    ("proposal_sent", "Proposal Sent", "#0891b2", "open"),
    ("negotiation", "Negotiation", "#ea580c", "open"),
    ("won", "Won", "#16a34a", "won"),
    ("lost", "Lost", "#dc2626", "lost"),
]

DEFAULT_SOURCES = ["Website", "Referral", "WhatsApp", "Phone", "Social Media", "Email", "Manual Entry", "Other"]

# No allowance is assumed: HR sets each type's yearly days (or leaves it untracked) in Settings.
DEFAULT_LEAVE_TYPES = [
    ("Casual Leave", "CL", "#2563eb"),
    ("Sick Leave", "SL", "#dc2626"),
    ("Earned Leave", "EL", "#16a34a"),
    ("Unpaid Leave", "UL", "#64748b"),
]


async def ensure_defaults() -> None:
    await company_settings()
    if await PipelineStage.count() == 0:
        for order, (key, label, color, kind) in enumerate(DEFAULT_STAGES):
            await PipelineStage(key=key, label=label, color=color, order=order, kind=kind).insert()
    if await Option.find({"kind": "lead_source"}).count() == 0:
        for order, label in enumerate(DEFAULT_SOURCES):
            await Option(kind="lead_source", label=label, label_key=label.lower(), order=order).insert()
    if await LeaveType.count() == 0:
        for order, (name, code, color) in enumerate(DEFAULT_LEAVE_TYPES):
            await LeaveType(name=name, code=code, color=color, order=order,
                            is_paid=code != "UL").insert()
