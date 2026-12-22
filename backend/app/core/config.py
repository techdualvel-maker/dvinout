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

    # Outgoing email for sign-in codes. Gmail: host smtp.gmail.com, port 587, the Gmail address
    # as username and a Google App Password (not the account password). Port 465 uses SSL.
    # Without a host, development prints the email to the console instead of sending it.
    smtp_host: str | None = None
    smtp_port: int = 587
    smtp_username: str | None = None
    smtp_password: str | None = None
    mail_from: str | None = None  # defaults to smtp_username

    @property
    def email_enabled(self) -> bool:
        return bool(self.smtp_host)

    @property
    def is_production(self) -> bool:
        return self.environment == "production"

    @property
    def cors_origin_list(self) -> list[str]:
        return [o.strip() for o in self.cors_origins.split(",") if o.strip()]

    def check(self) -> None:
        if self.is_production and (self.jwt_secret == DEV_SECRET or len(self.jwt_secret) < 32):
            raise RuntimeError("Set JWT_SECRET to a random value of at least 32 characters in production.")
        if self.is_production and not (self.smtp_host and self.smtp_username and self.smtp_password):
            raise RuntimeError(
                "Set SMTP_HOST, SMTP_USERNAME and SMTP_PASSWORD in production: every sign-in needs an emailed code."
            )


@lru_cache
def get_settings() -> Settings:
    return Settings()
