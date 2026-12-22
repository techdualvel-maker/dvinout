from datetime import datetime, timezone
from typing import Annotated

from beanie import Document
from pydantic import AfterValidator, Field


def utcnow() -> datetime:
    return datetime.now(timezone.utc)


def _valid_date(value: str) -> str:
    # Raises for impossible dates such as 2026-02-30.
    datetime.strptime(value, "%Y-%m-%d")
    return value


# Calendar dates (joining date, due dates, leave days) are company-local and carry no time,
# so they are stored as ISO strings; these sort and compare correctly as plain strings.
DateStr = Annotated[str, Field(pattern=r"^\d{4}-\d{2}-\d{2}$"), AfterValidator(_valid_date)]


class BaseDoc(Document):
    created_at: datetime = Field(default_factory=utcnow)
    updated_at: datetime = Field(default_factory=utcnow)
