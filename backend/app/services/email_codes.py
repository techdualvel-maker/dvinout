"""Emailed one-time codes for first-run setup and every sign-in.

start() emails a 6-digit code and returns a random challenge token for the browser to keep.
check() takes the token and the code the person typed. Codes expire after 10 minutes, a
challenge allows 5 tries, and a new code can be asked for once a minute, 5 times in all.
"""

import hashlib
import hmac
import html
import math
import secrets
from datetime import timedelta

from pymongo import ReturnDocument

from app.core.cache import hit_rate_limit
from app.core.config import get_settings
from app.core.errors import AppError
from app.core.security import sha256
from app.core.utils import mask_email, utcnow
from app.models import EmailCode
from app.services.mailer import EmailError, send_email

CODE_TTL = timedelta(minutes=10)
RESEND_AFTER = timedelta(seconds=60)
MAX_SENDS = 5
MAX_ATTEMPTS = 5

_WORDING = {
    "setup": ("confirm your email and finish setting up {app}", "Confirm your email"),
    "login": ("sign in to {app}", "Your sign-in code"),
}


def _new_code() -> str:
    return f"{secrets.randbelow(1_000_000):06d}"


def _code_hash(challenge: str, code: str) -> str:
    key = get_settings().jwt_secret.encode()
    return hmac.new(key, f"{challenge}:{code}".encode(), hashlib.sha256).hexdigest()


async def _send(email: str, code: str, purpose: str) -> None:
    app = get_settings().app_name
    action, heading = _WORDING[purpose]
    action = action.format(app=app)
    minutes = int(CODE_TTL.total_seconds() // 60)
    text = (
        f"Your {app} code is {code}\n\n"
        f"Enter it to {action}. It expires in {minutes} minutes.\n\n"
        "If this wasn't you, don't share the code with anyone. Someone may know your password, so change it."
    )
    page = f"""<div style="font-family:Arial,sans-serif;max-width:420px;margin:auto;padding:24px;color:#1c1a14">
<h2 style="margin:0 0 12px">{html.escape(heading)}</h2>
<p style="margin:0 0 16px">Enter this code to {html.escape(action)}:</p>
<p style="font-size:32px;font-weight:bold;letter-spacing:8px;margin:0 0 16px;color:#8a6d1d">{code}</p>
<p style="margin:0 0 16px;color:#6b665a">It expires in {minutes} minutes.</p>
<p style="margin:0;color:#6b665a;font-size:13px">If this wasn't you, don't share the code with anyone.
Someone may know your password, so change it.</p></div>"""
    try:
        await send_email(email, f"{code} is your {app} code", text, page)
    except EmailError:
        raise AppError(503, "We couldn't send the email with your code. Try again in a minute.", "EMAIL_FAILED")


def _public(challenge: str, email: str) -> dict:
    return {
        "otp_required": True,
        "challenge": challenge,
        "email": mask_email(email),
        "resend_in": int(RESEND_AFTER.total_seconds()),
    }


async def start(purpose: str, email: str, user_id=None) -> dict:
    # Caps the emails one address can be sent, whoever is asking.
    if await hit_rate_limit(f"otp-send:{email}", 10, 3600):
        raise AppError(429, "Too many codes sent to this email. Try again in an hour.", "RATE_LIMITED")
    challenge = secrets.token_urlsafe(32)
    code = _new_code()
    now = utcnow()
    record = EmailCode(
        purpose=purpose,
        email=email,
        user_id=user_id,
        challenge_hash=sha256(challenge),
        code_hash=_code_hash(challenge, code),
        expires_at=now + CODE_TTL,
        last_sent_at=now,
    )
    await record.insert()
    try:
        await _send(email, code, purpose)
    except AppError:
        await record.delete()
        raise
    return _public(challenge, email)


async def resend(challenge: str) -> dict:
    record = await EmailCode.find_one({"challenge_hash": sha256(challenge)})
    if not record or record.used_at:
        raise AppError(400, "This code request has ended. Start again.", "CODE_SESSION_ENDED")
    now = utcnow()
    wait = (record.last_sent_at + RESEND_AFTER - now).total_seconds()
    if wait > 0:
        raise AppError(429, f"Wait {math.ceil(wait)}s before asking for another code.", "RESEND_TOO_SOON")
    if record.sends >= MAX_SENDS:
        raise AppError(429, "Too many codes requested. Start again.", "TOO_MANY_CODES")
    if await hit_rate_limit(f"otp-send:{record.email}", 10, 3600):
        raise AppError(429, "Too many codes sent to this email. Try again in an hour.", "RATE_LIMITED")

    code = _new_code()
    # The new code replaces the old one, and the tries start over.
    record.code_hash = _code_hash(challenge, code)
    record.expires_at = now + CODE_TTL
    record.last_sent_at = now
    record.sends += 1
    record.attempts = 0
    record.updated_at = now
    await record.save()
    await _send(record.email, code, record.purpose)
    return _public(challenge, record.email)


async def check(challenge: str, code: str, purpose: str) -> dict:
    """Returns the stored record (as a dict) when the code is right. Raises otherwise.
    Each call uses up one try, so guessing stops after MAX_ATTEMPTS. Call mark_used() once
    the code has done its job."""
    collection = EmailCode.get_pymongo_collection()
    challenge_hash = sha256(challenge)
    # Claiming the try and reading the record in one step keeps parallel guesses within the limit.
    record = await collection.find_one_and_update(
        {"challenge_hash": challenge_hash, "purpose": purpose, "used_at": None, "attempts": {"$lt": MAX_ATTEMPTS}},
        {"$inc": {"attempts": 1}},
        return_document=ReturnDocument.AFTER,
    )
    if record is None:
        existing = await collection.find_one({"challenge_hash": challenge_hash, "purpose": purpose})
        if existing and not existing.get("used_at"):
            raise AppError(400, "Too many wrong codes. Ask for a new one.", "CODE_LOCKED")
        raise AppError(400, "This code request has ended. Start again.", "CODE_SESSION_ENDED")
    if record["expires_at"] < utcnow():
        raise AppError(400, "That code has expired. Ask for a new one.", "CODE_EXPIRED")
    typed = "".join(ch for ch in (code or "") if ch.isdigit())
    if not hmac.compare_digest(record["code_hash"], _code_hash(challenge, typed)):
        left = MAX_ATTEMPTS - record["attempts"]
        hint = f" {left} {'try' if left == 1 else 'tries'} left." if left else " Ask for a new one."
        raise AppError(400, f"That code is not correct.{hint}", "CODE_WRONG")
    return record


async def mark_used(record: dict) -> None:
    """Ends the challenge. Raises if another request already used the same code."""
    result = await EmailCode.get_pymongo_collection().update_one(
        {"_id": record["_id"], "used_at": None}, {"$set": {"used_at": utcnow(), "updated_at": utcnow()}}
    )
    if result.modified_count != 1:
        raise AppError(400, "This code request has ended. Start again.", "CODE_SESSION_ENDED")
