from functools import lru_cache

from pydantic_settings import BaseSettings, SettingsConfigDict

DEV_SECRET = "dev-only-secret-change-me-in-production-0000000000"


class Settings(BaseSettings):
    """Process configuration. Values come from the environment or backend/.env."""

    model_config = SettingsConfigDict(env_file=".env", env_file_encoding="utf-8", extra="ignore")

    app_name: str = "DualVel"
    environment: str = "development"  # development | production | test

    mongodb_url: str = "mongodb://localhost:27017"
    mongodb_db: str = "dualvel"
    # Optional. Without it, rate limits and caches live in each process's memory,
    # which is fine for one local process but not for several production workers.
    redis_url: str | None = None

    jwt_secret: str = DEV_SECRET
    jwt_algorithm: str = "HS256"
    access_token_minutes: int = 15
    refresh_token_days: int = 14
    cookie_secure: bool = False
    # Comma separated. Only needed when the web app is served from another origin.
    cors_origins: str = ""

    # Used when the company settings document is first created; editable in the app afterwards.
    default_timezone: str = "Asia/Kolkata"

    upload_dir: str = "uploads"
    max_upload_mb: int = 10

    # Background checks: missed clock-outs, deadline and follow-up reminders.
    run_jobs: bool = True
    job_interval_seconds: int = 300

    @property
    def is_production(self) -> bool:
        return self.environment == "production"

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    def check(self) -> None:
        if self.is_production and (self.jwt_secret == DEV_SECRET or len(self.jwt_secret) < 32):
            raise RuntimeError("Set JWT_SECRET to a random value of at least 32 characters in production.")


@lru_cache
def get_settings() -> Settings:
    return Settings()
