from dataclasses import dataclass, field

from beanie import PydanticObjectId
from fastapi import Depends, Request

from app.core.errors import AppError, forbidden
from app.core.permissions import Role
from app.core.security import decode_token
from app.models import User
from app.services.company import permissions_for


@dataclass
class Principal:
    """The signed-in user. Their id is also their employee id."""

    user: User
    permissions: set[str] = field(default_factory=set)

    @property
    def id(self) -> PydanticObjectId:
        return self.user.id

    @property
    def role(self) -> Role:
        return self.user.role

    @property
    def is_super_admin(self) -> bool:
        return self.user.role == Role.SUPER_ADMIN

    def can(self, *perms: str) -> bool:
        """True when the user holds any of the given permissions."""
        return any(p in self.permissions for p in perms)

    def require(self, *perms: str) -> None:
        if not self.can(*perms):
            raise forbidden()


def _bearer(request: Request) -> str | None:
    header = request.headers.get("authorization", "")
    scheme, _, token = header.partition(" ")
    return token if scheme.lower() == "bearer" and token else None


async def current_principal(request: Request) -> Principal:
    token = _bearer(request)
    payload = decode_token(token, "access") if token else None
    if not payload:
        raise AppError(401, "Your session has expired. Sign in again.", "UNAUTHENTICATED")
    try:
        user = await User.get(PydanticObjectId(payload["sub"]))
    except Exception:
        user = None
    if not user or not user.is_active or user.token_version != payload.get("ver"):
        raise AppError(401, "Your session has expired. Sign in again.", "UNAUTHENTICATED")
    # Accounts handed over by an admin must choose their own password before anything else.
    if user.must_change_password and not request.url.path.startswith("/api/auth/"):
        raise AppError(403, "Set a new password first.", "PASSWORD_CHANGE_REQUIRED")
    return Principal(user=user, permissions=await permissions_for(user.role))


def require(*perms: str):
    """Dependency: the user must hold at least one of these permissions."""

    async def check(principal: Principal = Depends(current_principal)) -> Principal:
        principal.require(*perms)
        return principal

    return check


def super_admin_only(principal: Principal = Depends(current_principal)) -> Principal:
    if not principal.is_super_admin:
        raise forbidden("Only a Super Admin can do that.")
    return principal
