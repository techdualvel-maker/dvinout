from app.core.cache import cache_delete, cache_get, cache_set
from app.core.config import get_settings
from app.models import CompanySettings, RolePermissions
from app.core.permissions import ALL_PERMISSIONS, DEFAULT_ROLE_PERMISSIONS, Role

_SETTINGS_KEY = "company_settings"


async def company_settings() -> CompanySettings:
    doc = await CompanySettings.find_one()
    if doc is None:
        doc = CompanySettings(timezone=get_settings().default_timezone)
        await doc.insert()
    return doc


async def company_tz() -> str:
    cached = await cache_get(_SETTINGS_KEY)
    if cached:
        return cached["timezone"]
    doc = await company_settings()
    await cache_set(_SETTINGS_KEY, {"timezone": doc.timezone}, 60)
    return doc.timezone


async def forget_company_settings() -> None:
    await cache_delete(_SETTINGS_KEY)


async def permissions_for(role: Role) -> set[str]:
    if role == Role.SUPER_ADMIN:
        return set(ALL_PERMISSIONS)
    key = f"perms:{role}"
    cached = await cache_get(key)
    if cached is not None:
        return set(cached)
    doc = await RolePermissions.find_one({"role": str(role)})
    perms = set(doc.permissions) & ALL_PERMISSIONS if doc else set(DEFAULT_ROLE_PERMISSIONS[role])
    await cache_set(key, sorted(perms), 30)
    return perms


async def forget_permissions(role: Role) -> None:
    await cache_delete(f"perms:{role}")
