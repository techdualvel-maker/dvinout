from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.responses import JSONResponse


class AppError(HTTPException):
    """An error the user can act on. `code` lets the web app react to specific cases."""

    def __init__(self, status_code: int, message: str, code: str | None = None):
        super().__init__(status_code=status_code, detail=message)
        self.code = code


def bad_request(message: str, code: str | None = None) -> AppError:
    return AppError(400, message, code)


def not_found(what: str = "Record") -> AppError:
    return AppError(404, f"{what} not found.", "NOT_FOUND")


def forbidden(message: str = "You do not have permission to do that.") -> AppError:
    return AppError(403, message, "FORBIDDEN")


def conflict(message: str, code: str | None = None) -> AppError:
    return AppError(409, message, code or "CONFLICT")


def _field_name(loc: tuple) -> str:
    parts = [str(p) for p in loc if p not in ("body", "query", "path")]
    return ".".join(parts) or "request"


def install_error_handlers(app: FastAPI) -> None:
    @app.exception_handler(AppError)
    async def app_error(_: Request, exc: AppError):
        return JSONResponse({"detail": exc.detail, "code": exc.code}, status_code=exc.status_code)

    @app.exception_handler(RequestValidationError)
    async def validation_error(_: Request, exc: RequestValidationError):
        errors = [
            {"field": _field_name(tuple(e.get("loc", ()))), "message": e.get("msg", "Invalid value")}
            for e in exc.errors()
        ]
        first = errors[0] if errors else {"field": "request", "message": "Invalid request"}
        message = first["message"].removeprefix("Value error, ")
        return JSONResponse(
            {"detail": f"{first['field']}: {message}", "code": "VALIDATION", "errors": errors},
            status_code=422,
        )
