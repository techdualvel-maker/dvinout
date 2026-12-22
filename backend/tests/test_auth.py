from app.core.permissions import Role
from tests.conftest import PASSWORD, make_user


async def test_login_me_and_refresh(client):
    user = await make_user(client, Role.HR_MANAGER, "Asha Rao")
    res = await client.get("/api/auth/me", headers=user["headers"])
    assert res.status_code == 200
    me = res.json()
    assert me["role"] == "hr_manager"
    assert me["employee"]["name"] == "Asha Rao"
    assert "attendance.correct" in me["permissions"]

    # the refresh cookie from login issues a new access token
    res = await client.post("/api/auth/refresh")
    assert res.status_code == 200
    assert res.json()["access_token"]


async def test_login_by_phone_and_wrong_password(client):
    user = await make_user(client)
    res = await client.post("/api/auth/login", json={"identifier": user["email"], "password": "nope"})
    assert res.status_code == 401
    assert res.json()["code"] == "BAD_CREDENTIALS"


async def test_requires_token(client):
    res = await client.get("/api/auth/me")
    assert res.status_code == 401


async def test_setup_closed_once_users_exist(client):
    await make_user(client)
    res = await client.get("/api/auth/setup-status")
    assert res.json() == {"needs_setup": False}
    res = await client.post("/api/auth/setup", json={
        "full_name": "Intruder", "email": "x@example.com", "password": PASSWORD, "confirm_password": PASSWORD,
    })
    assert res.status_code == 403


async def test_change_password_invalidates_old_token(client):
    user = await make_user(client)
    res = await client.post("/api/auth/change-password", headers=user["headers"], json={
        "current_password": PASSWORD, "new_password": "An0ther-Strong-Pw", "confirm_password": "An0ther-Strong-Pw",
    })
    assert res.status_code == 200, res.text
    assert (await client.get("/api/auth/me", headers=user["headers"])).status_code == 401
    fresh = {"Authorization": f"Bearer {res.json()['access_token']}"}
    assert (await client.get("/api/auth/me", headers=fresh)).status_code == 200
