from app.core.permissions import Role
from tests.conftest import PASSWORD, last_code, make_user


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
        "challenge": "x" * 40, "code": "123456",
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


async def test_login_needs_the_emailed_code(client):
    user = await make_user(client)
    res = await client.post("/api/auth/login", json={"identifier": user["email"], "password": PASSWORD})
    assert res.status_code == 200
    body = res.json()
    # the password alone gives no session
    assert body["otp_required"] is True and "access_token" not in body
    assert body["email"].endswith("@example.com") and "*" in body["email"]
    challenge = body["challenge"]
    wrong = "123456" if last_code(user["email"]) != "123456" else "654321"

    res = await client.post("/api/auth/login/verify", json={"challenge": challenge, "code": wrong})
    assert res.status_code == 400 and res.json()["code"] == "CODE_WRONG"

    # a new code cannot be asked for straight away
    res = await client.post("/api/auth/code/resend", json={"challenge": challenge})
    assert res.status_code == 429 and res.json()["code"] == "RESEND_TOO_SOON"

    res = await client.post("/api/auth/login/verify", json={"challenge": challenge, "code": last_code(user["email"])})
    assert res.status_code == 200, res.text
    assert res.json()["access_token"]

    # a code works once
    res = await client.post("/api/auth/login/verify", json={"challenge": challenge, "code": last_code(user["email"])})
    assert res.status_code == 400 and res.json()["code"] == "CODE_SESSION_ENDED"


async def test_wrong_codes_lock_the_challenge(client):
    user = await make_user(client)
    res = await client.post("/api/auth/login", json={"identifier": user["email"], "password": PASSWORD})
    challenge = res.json()["challenge"]
    right = last_code(user["email"])
    wrong = "123456" if right != "123456" else "654321"
    for _ in range(5):
        res = await client.post("/api/auth/login/verify", json={"challenge": challenge, "code": wrong})
        assert res.json()["code"] == "CODE_WRONG"
    # even the right code is refused once the tries are used up
    res = await client.post("/api/auth/login/verify", json={"challenge": challenge, "code": right})
    assert res.status_code == 400 and res.json()["code"] == "CODE_LOCKED"


async def test_setup_code_closed_once_users_exist(client):
    await make_user(client)
    res = await client.post("/api/auth/setup/code", json={"email": "x@example.com"})
    assert res.status_code == 403
