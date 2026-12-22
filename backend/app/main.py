import asyncio
import logging
from contextlib import asynccontextmanager, suppress

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware

from app.core.cache import close_redis, connect_redis, redis_enabled
from app.core.config import get_settings
from app.core.db import close_db, connect_db, database
from app.core.errors import install_error_handlers
from app.jobs import job_loop
from app.routers import ROUTERS
from app.services.seed import ensure_defaults

logging.basicConfig(level=logging.INFO, format="%(asctime)s %(levelname)s %(name)s: %(message)s")


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = get_settings()
    settings.check()
    await connect_db()
    await connect_redis()
    await ensure_defaults()
    jobs = asyncio.create_task(job_loop()) if settings.run_jobs else None
    yield
    if jobs:
        jobs.cancel()
        with suppress(asyncio.CancelledError):
            await jobs
    await close_redis()
    await close_db()


def create_app() -> FastAPI:
    settings = get_settings()
    app = FastAPI(
        title=f"{settings.app_name} API",
        lifespan=lifespan,
        docs_url=None if settings.is_production else "/api/docs",
        redoc_url=None,
        openapi_url=None if settings.is_production else "/api/openapi.json",
    )
    install_error_handlers(app)
    if settings.cors_origin_list:
        app.add_middleware(
            CORSMiddleware,
            allow_origins=settings.cors_origin_list,
            allow_credentials=True,
            allow_methods=["*"],
            allow_headers=["*"],
        )

    @app.middleware("http")
    async def security_headers(request: Request, call_next):
        response = await call_next(request)
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        if request.url.path.startswith("/api/") and "cache-control" not in response.headers:
            response.headers["Cache-Control"] = "no-store"
        return response

    @app.get("/api/health", tags=["health"])
    async def health():
        await database().command("ping")
        return {"status": "ok", "redis": redis_enabled()}

    for router in ROUTERS:
        app.include_router(router)
    return app


app = create_app()
