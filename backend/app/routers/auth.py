from datetime import timedelta
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, Depends, Request, Response
from pydantic import BaseModel, Field

from app.core.cache import hit_rate_limit, reset_rate_limit
from app.core.config import get_settings
from app.core.deps import Principal, current_principal
from app.core.errors import AppError, bad_request
from app.core.permissions import Role
from app.core.security import (
    create_access_token, create_refresh_token, decode_token, hash_password, needs_rehash, new_jti,
    password_problem, sha256, verify_password,
)
from app.core.utils import normalize_email, normalize_phone, utcnow, valid_email
from app.models import Employee, RefreshSession, User
from app.services import email_codes
from app.services.audit import audit
from app.services.company import company_settings, forget_company_settings
from app.services.employees import create_employee_account, me_payload

router = APIRouter(prefix="/api/auth", tags=["auth"])

REFRESH_COOKIE = "dv_refresh"
# Two tabs may refresh at the same moment with the same cookie. The second one, arriving just
# after the first rotated the token, still gets an access token instead of being signed out.
ROTATION_GRACE = timedelta(seconds=60)


class LoginIn(BaseModel):
    identifier: str = Field(min_length=3, max_length=120)
    password: str = Field(min_length=1, max_length=200)


class CodeIn(BaseModel):
    challenge: str = Field(min_length=20, max_length=100)
    code: str = Field(min_length=1, max_length=20)


class ChallengeIn(BaseModel):
    challenge: str = Field(min_length=20, max_length=100)


class SetupCodeIn(BaseModel):
    email: str = Field(max_length=120)


class SetupIn(BaseModel):
    full_name: str = Field(min_length=2, max_length=80)
    email: str
    phone: str | None = None
    password: str
    confirm_password: str
    company_name: str | None = Field(default=None, max_length=80)
    timezone: str | None = None
    # from POST /setup/code and the email it sent
    challenge: str = Field(min_length=20, max_length=100)
    code: str = Field(min_length=1, max_length=20)


class ChangePasswordIn(BaseModel):
    current_password: str
    new_password: str
    confirm_password: str


def _client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for")
    return forwarded.split(",")[0].strip() if forwarded else (request.client.host if request.client else "?")


async def _issue_tokens(user: User, request: Request, response: Response) -> dict:
    jti = new_jti()
    refresh, expires = create_refresh_token(str(user.id), jti)
    await RefreshSession(
        user_id=user.id,
        jti_hash=sha256(jti),
        expires_at=expires,
        user_agent=(request.headers.get("user-agent") or "")[:200],
        ip=_client_ip(request),
    ).insert()
    s = get_settings()
    response.set_cookie(
        REFRESH_COOKIE,
        refresh,
        max_age=s.refresh_token_days * 86400,
        httponly=True,
        secure=s.cookie_secure,
        samesite="strict",
        path="/api/auth",
    )
    return {"access_token": create_access_token(str(user.id), str(user.role), user.token_version)}


def _clear_cookie(response: Response) -> None:
    response.delete_cookie(REFRESH_COOKIE, path="/api/auth")


async def _find_user(identifier: str) -> User | None:
    email = normalize_email(identifier)
    user = await User.find_one({"email": email})
    if user:
        return user
    phone = normalize_phone(identifier)
    if not phone:
        return None
    user = await User.find_one({"phone": phone})
    if user:
        return user
    digits = "".join(ch for ch in phone if ch.isdigit())
    if len(digits) < 9:
        return None
    # "9876543210" should find "+919876543210", but only when it is unambiguous.
    matches = await User.find({"phone": {"$regex": f"{digits[-10:]}$"}}).to_list()
    return matches[0] if len(matches) == 1 else None


@router.get("/setup-status")
async def setup_status():
    return {"needs_setup": await User.count() == 0}


def _setup_closed() -> AppError:
    return AppError(403, "Setup is already complete. Ask your admin for an account.", "SETUP_CLOSED")


@router.post("/setup/code")
async def setup_code(body: SetupCodeIn, request: Request):
    """Emails a code that proves the first Super Admin owns their email."""
    if await User.count() > 0:
        raise _setup_closed()
    if await hit_rate_limit(f"setup-code-ip:{_client_ip(request)}", 10, 900):
        raise AppError(429, "Too many codes requested. Wait a few minutes and try again.", "RATE_LIMITED")
    email = normalize_email(body.email)
    if not valid_email(email):
        raise bad_request("Enter a valid work email.")
    return await email_codes.start("setup", email)


@router.post("/setup", status_code=201)
async def first_run_setup(body: SetupIn, request: Request, response: Response):
    """Creates the first Super Admin. Works only while there are no users at all."""
    if await User.count() > 0:
        raise _setup_closed()
    if body.password != body.confirm_password:
        raise bad_request("Passwords do not match.")
    problem = password_problem(body.password, name=body.full_name, email=normalize_email(body.email) or "")
    if problem:
        raise bad_request(problem)
    if body.timezone:
        try:
            ZoneInfo(body.timezone)
        except (ZoneInfoNotFoundError, ValueError):
            raise bad_request("Unknown timezone.")
    # Everything else is checked first, so a typo elsewhere does not use up the code.
    record = await email_codes.check(body.challenge, body.code, "setup")
    if record["email"] != normalize_email(body.email):
        raise bad_request("The code was sent to a different email. Send a new code to this one.", "CODE_EMAIL_MISMATCH")
    await email_codes.mark_used(record)
    _, user, _ = await create_employee_account(
        full_name=body.full_name,
        email=body.email,
        phone=body.phone,
        role=Role.SUPER_ADMIN,
        password=body.password,
        must_change_password=False,
    )
    settings = await company_settings()
    if body.company_name:
        settings.company_name = body.company_name.strip()
    if body.timezone:
        settings.timezone = body.timezone
    await settings.save()
    await forget_company_settings()
    user.last_login_at = utcnow()
    await user.save()
    return await _issue_tokens(user, request, response)


@router.post("/login")
async def login(body: LoginIn, request: Request, response: Response):
    ip = _client_ip(request)
    key = f"login:{ip}:{body.identifier.strip().lower()}"
    if await hit_rate_limit(key, 10, 900) or await hit_rate_limit(f"login-ip:{ip}", 60, 900):
        raise AppError(429, "Too many sign-in attempts. Wait a few minutes and try again.", "RATE_LIMITED")

    user = await _find_user(body.identifier)
    if not user or not verify_password(body.password, user.password_hash):
        raise AppError(401, "Wrong email/phone or password.", "BAD_CREDENTIALS")
    if not user.is_active:
        raise AppError(403, "This account has been deactivated. Contact your admin.", "ACCOUNT_INACTIVE")

    await reset_rate_limit(key)
    if needs_rehash(user.password_hash):
        user.password_hash = hash_password(body.password)
        await user.save()
    # The password is right; the session starts once the emailed code is entered (/login/verify).
    return await email_codes.start("login", user.email, user.id)


@router.post("/login/verify")
async def verify_login(body: CodeIn, request: Request, response: Response):
    if await hit_rate_limit(f"otp-verify-ip:{_client_ip(request)}", 60, 900):
        raise AppError(429, "Too many attempts. Wait a few minutes and try again.", "RATE_LIMITED")
    record = await email_codes.check(body.challenge, body.code, "login")
    user = await User.get(record["user_id"])
    if not user or not user.is_active:
        raise AppError(403, "This account has been deactivated. Contact your admin.", "ACCOUNT_INACTIVE")
    await email_codes.mark_used(record)
    user.last_login_at = utcnow()
    await user.save()
    return await _issue_tokens(user, request, response)


@router.post("/code/resend")
async def resend_code(body: ChallengeIn, request: Request):
    """Emails a new code for a sign-in or setup that is waiting for one."""
    if await hit_rate_limit(f"otp-resend-ip:{_client_ip(request)}", 20, 900):
        raise AppError(429, "Too many codes requested. Wait a few minutes and try again.", "RATE_LIMITED")
    return await email_codes.resend(body.challenge)


@router.post("/refresh")
async def refresh(request: Request, response: Response):
    token = request.cookies.get(REFRESH_COOKIE)
    payload = decode_token(token, "refresh") if token else None
    expired = AppError(401, "Your session has expired. Sign in again.", "UNAUTHENTICATED")
    if not payload:
        _clear_cookie(response)
        raise expired
    session = await RefreshSession.find_one({"jti_hash": sha256(payload["jti"])})
    user = await User.get(session.user_id) if session else None
    if not session or not user or not user.is_active:
        _clear_cookie(response)
        raise expired

    now = utcnow()
    if session.revoked_at:
        if session.rotated and session.revoked_at > now - ROTATION_GRACE:
            return {"access_token": create_access_token(str(user.id), str(user.role), user.token_version)}
        raise expired

    # Rotate: the old refresh token stops working and a new one is set.
    session.revoked_at = now
    session.rotated = True
    await session.save()
    return await _issue_tokens(user, request, response)


@router.post("/logout")
async def logout(request: Request, response: Response):
    token = request.cookies.get(REFRESH_COOKIE)
    payload = decode_token(token, "refresh") if token else None
    if payload:
        session = await RefreshSession.find_one({"jti_hash": sha256(payload["jti"])})
        if session and not session.revoked_at:
            session.revoked_at = utcnow()
            await session.save()
    _clear_cookie(response)
    return {"ok": True}


@router.get("/me")
async def me(principal: Principal = Depends(current_principal)):
    return await me_payload(principal.user)


@router.post("/change-password")
async def change_password(
    body: ChangePasswordIn, request: Request, response: Response, principal: Principal = Depends(current_principal)
):
    user = principal.user
    if not verify_password(body.current_password, user.password_hash):
        raise bad_request("Current password is wrong.")
    employee = await Employee.get(user.id)
    problem = password_problem(body.new_password, name=employee.full_name if employee else "", email=user.email)
    if problem:
        raise bad_request(problem)
    if body.new_password == body.current_password:
        raise bad_request("Choose a different password.")
    if body.new_password != body.confirm_password:
        raise bad_request("Passwords do not match.")

    user.password_hash = hash_password(body.new_password)
    user.must_change_password = False
    user.token_version += 1
    await user.save()
    # Every other signed-in device has to sign in again with the new password.
    await RefreshSession.find({"user_id": user.id, "revoked_at": None}).update({"$set": {"revoked_at": utcnow()}})
    await audit(principal, "user.password_changed", "user", user.id, "Changed their password")
    return await _issue_tokens(user, request, response)
