import os

os.environ.setdefault("ENVIRONMENT", "test")
os.environ.setdefault("RUN_JOBS", "false")
os.environ.setdefault("MONGODB_DB", "dualvel_test")

import httpx
import pytest

from app.core.config import get_settings
from app.core.db import close_db, connect_db
from app.core.permissions import Role
from app.main import app
from app.services.employees import create_employee_account
from app.services.seed import ensure_defaults

PASSWORD = "Sup3r-Secret-Pass!"


@pytest.fixture(scope="session", autouse=True)
async def db():
    name = get_settings().mongodb_db
    assert name.endswith("_test"), "tests must never run against a real database"
    database = await connect_db(name)
    await database.client.drop_database(name)
    database = await connect_db(name)
    await ensure_defaults()
    yield database
    await close_db()


@pytest.fixture(scope="session")
async def client(db):
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://test") as c:
        yield c


_counter = {"n": 0}


async def make_user(client: httpx.AsyncClient, role: Role = Role.EMPLOYEE, name: str | None = None) -> dict:
    """Creates an account and returns auth headers plus ids."""
    _counter["n"] += 1
    n = _counter["n"]
    employee, user, _ = await create_employee_account(
        full_name=name or f"Person {n}",
        email=f"person{n}@example.com",
        phone=f"98765{n:05d}",
        role=role,
        password=PASSWORD,
        must_change_password=False,
    )
    res = await client.post("/api/auth/login", json={"identifier": user.email, "password": PASSWORD})
    assert res.status_code == 200, res.text
    token = res.json()["access_token"]
    return {"id": str(user.id), "headers": {"Authorization": f"Bearer {token}"}, "email": user.email}
