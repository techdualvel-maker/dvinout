import hashlib
import hmac
import re
import secrets
from datetime import datetime, timedelta, timezone

import jwt
from argon2 import PasswordHasher
from argon2.exceptions import InvalidHashError, VerificationError

from app.core.config import get_settings

_hasher = PasswordHasher()


def hash_password(password: str) -> str:
    return _hasher.hash(password)


def verify_password(password: str, stored: str) -> bool:
    if stored.startswith("scrypt$"):
        return _verify_legacy_scrypt(password, stored)
    try:
        return _hasher.verify(stored, password)
    except (VerificationError, InvalidHashError):
        return False


def _verify_legacy_scrypt(password: str, stored: str) -> bool:
    """Hashes imported from the original Node app (crypto.scryptSync with its default cost).
    They are replaced with Argon2 the first time the user signs in."""
    _, salt, expected = stored.split("$", 2)
    candidate = hashlib.scrypt(password.encode(), salt=salt.encode(), n=16384, r=8, p=1, dklen=64)
    return hmac.compare_digest(candidate.hex(), expected)


def needs_rehash(stored: str) -> bool:
    try:
        return _hasher.check_needs_rehash(stored)
    except InvalidHashError:
        return True


def password_problem(password: str, *, name: str = "", email: str = "") -> str | None:
    """The same rules the web app shows next to the password field."""
    missing = []
    if len(password) < 10:
        missing.append("at least 10 characters")
    if not re.search(r"[a-z]", password):
        missing.append("a lowercase letter")
    if not re.search(r"[A-Z]", password):
        missing.append("an uppercase letter")
    if not re.search(r"\d", password):
        missing.append("a number")
    if not re.search(r"[^A-Za-z0-9]", password):
        missing.append("a symbol")
    if missing:
        return f"Password needs {', '.join(missing)}."
    lower = password.lower()
    local = email.split("@")[0].lower()
    if (len(local) > 3 and local in lower) or (len(name) > 3 and name.lower() in lower):
        return "Password must not contain your name or email."
    if re.fullmatch(r"(.)\1+", password) or re.search(r"password|12345678|qwerty", lower):
        return "Password is too easy to guess."
    return None


def generate_password() -> str:
    pools = ["ABCDEFGHJKLMNPQRSTUVWXYZ", "abcdefghijkmnopqrstuvwxyz", "23456789", "!@#$%&*"]
    chars = [secrets.choice(pools[0]) for _ in range(2)] + [secrets.choice(pools[1]) for _ in range(5)]
    chars += [secrets.choice(pools[2]) for _ in range(3)] + [secrets.choice(pools[3])]
    secrets.SystemRandom().shuffle(chars)
    return "".join(chars)


# ---------- tokens ----------
# Access tokens are short-lived and held in the browser's memory. Refresh tokens live in an
# httpOnly cookie and are tracked server-side so logout and deactivation revoke them.


def create_access_token(user_id: str, role: str, token_version: int) -> str:
    s = get_settings()
    now = datetime.now(timezone.utc)
    payload = {
        "sub": user_id,
        "role": role,
        "ver": token_version,
        "type": "access",
        "iat": now,
        "exp": now + timedelta(minutes=s.access_token_minutes),
    }
    return jwt.encode(payload, s.jwt_secret, algorithm=s.jwt_algorithm)


def create_refresh_token(user_id: str, jti: str) -> tuple[str, datetime]:
    s = get_settings()
    now = datetime.now(timezone.utc)
    expires = now + timedelta(days=s.refresh_token_days)
    payload = {"sub": user_id, "jti": jti, "type": "refresh", "iat": now, "exp": expires}
    return jwt.encode(payload, s.jwt_secret, algorithm=s.jwt_algorithm), expires


def decode_token(token: str, expected_type: str) -> dict | None:
    s = get_settings()
    try:
        payload = jwt.decode(token, s.jwt_secret, algorithms=[s.jwt_algorithm])
    except jwt.PyJWTError:
        return None
    return payload if payload.get("type") == expected_type else None


def new_jti() -> str:
    return secrets.token_urlsafe(24)


def sha256(value: str) -> str:
    return hashlib.sha256(value.encode()).hexdigest()
