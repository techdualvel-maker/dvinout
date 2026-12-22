import csv
import io
import re
from datetime import date, datetime, timedelta, timezone
from typing import Any, Iterable
from zoneinfo import ZoneInfo

from beanie import PydanticObjectId
from fastapi.responses import StreamingResponse

from app.core.errors import bad_request

EMAIL_RE = re.compile(r"^[^\s@]+@[^\s@]+\.[a-z]{2,}$", re.I)


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def oid(value: Any, what: str = "id") -> PydanticObjectId:
    try:
        return PydanticObjectId(str(value))
    except Exception:
        raise bad_request(f"Invalid {what}.")


def oid_or_none(value: Any, what: str = "id") -> PydanticObjectId | None:
    return None if value in (None, "") else oid(value, what)


def clean(value: str | None, max_len: int = 200) -> str | None:
    if value is None:
        return None
    value = re.sub(r"\s+", " ", str(value)).strip()[:max_len]
    return value or None


def clean_text(value: str | None, max_len: int = 5000) -> str | None:
    """Like clean() but keeps line breaks, for notes and descriptions."""
    if value is None:
        return None
    value = str(value).strip()[:max_len]
    return value or None


def normalize_email(value: str | None) -> str | None:
    value = (value or "").strip().lower()
    return value or None


def normalize_phone(value: str | None) -> str | None:
    raw = re.sub(r"[\s()\-.]", "", value or "")
    return raw if re.fullmatch(r"\+?\d{7,15}", raw) else None


def phone_key(value: str | None) -> str | None:
    digits = re.sub(r"\D", "", value or "")
    return digits[-10:] if len(digits) >= 7 else None


def valid_email(value: str | None) -> bool:
    return bool(value and EMAIL_RE.match(value))


def mask_email(email: str) -> str:
    """dualvel.official@gmail.com -> du*************@gmail.com, to show where a code went."""
    local, _, domain = email.partition("@")
    keep = 2 if len(local) > 3 else 1
    return f"{local[:keep]}{'*' * max(len(local) - keep, 1)}@{domain}"


# ---------- time ----------


def zone(tz_name: str) -> ZoneInfo:
    return ZoneInfo(tz_name)


def local_date(moment: datetime, tz_name: str) -> str:
    return moment.astimezone(zone(tz_name)).date().isoformat()


def today_local(tz_name: str) -> str:
    return local_date(utcnow(), tz_name)


def to_utc(moment: datetime, tz_name: str) -> datetime:
    """Times typed into the web app carry no zone; they are wall-clock times in the company zone."""
    if moment.tzinfo is None:
        moment = moment.replace(tzinfo=zone(tz_name))
    return moment.astimezone(timezone.utc)


def local_day_bounds(day: str, tz_name: str) -> tuple[datetime, datetime]:
    start = datetime.combine(date.fromisoformat(day), datetime.min.time(), tzinfo=zone(tz_name))
    return start.astimezone(timezone.utc), (start + timedelta(days=1)).astimezone(timezone.utc)


def seconds_between(start: datetime, end: datetime) -> int:
    return max(0, int((end - start).total_seconds()))


def iter_dates(start: str, end: str) -> Iterable[date]:
    day, last = date.fromisoformat(start), date.fromisoformat(end)
    while day <= last:
        yield day
        day += timedelta(days=1)


def month_bounds(month: str) -> tuple[str, str]:
    year, mon = (int(p) for p in month.split("-"))
    first = date(year, mon, 1)
    last = (date(year + (mon == 12), mon % 12 + 1, 1) - timedelta(days=1))
    return first.isoformat(), last.isoformat()


# ---------- output ----------


def dump(doc: Any, **extra: Any) -> dict:
    """A document as JSON-ready data with `id` as a string."""
    data = doc.model_dump(mode="json", exclude={"revision_id"})
    data["id"] = str(doc.id)
    data.update(extra)
    return data


def page_params(page: int, page_size: int) -> tuple[int, int]:
    page = max(page, 1)
    page_size = min(max(page_size, 1), 200)
    return (page - 1) * page_size, page_size


def csv_response(filename: str, header: list[str], rows: Iterable[list[Any]]) -> StreamingResponse:
    buffer = io.StringIO()
    writer = csv.writer(buffer)
    writer.writerow(header)
    for row in rows:
        writer.writerow(["" if v is None else v for v in row])
    # A byte-order mark so Excel opens UTF-8 (names, ₹) correctly.
    data = "﻿" + buffer.getvalue()
    return StreamingResponse(
        iter([data]),
        media_type="text/csv; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


def hours(seconds: int | None) -> float | None:
    return None if seconds is None else round(seconds / 3600, 2)


def regex_contains(text: str) -> dict:
    return {"$regex": re.escape(text), "$options": "i"}


def regex_exact(text: str) -> dict:
    return {"$regex": f"^{re.escape(text)}$", "$options": "i"}
