"""FastAPI entrypoint for Lifelint backend."""

from __future__ import annotations

import logging
import tomllib
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.config import get_settings
from app.db import init_all_dbs
from app.executor.saga import IrreversibleSettledError
from app.models import ErrorDetail, ErrorResponse
from app.routes.audit import router as audit_router
from app.routes.events import router as events_router
from app.routes.loom import router as loom_router
from app.routes.patches import router as patches_router
from app.routes.people import router as people_router
from app.routes.scan import SandboxEmptyError
from app.routes.scan import router as scan_router
from app.routes.settings import router as settings_router
from app.settings_store import SettingsValidationError

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)


def _load_api_version() -> str:
    pyproject_path = Path(__file__).resolve().parents[1] / "pyproject.toml"
    data = tomllib.loads(pyproject_path.read_text(encoding="utf-8"))
    project = data.get("project", {})
    version = project.get("version")
    if not isinstance(version, str) or not version.strip():
        raise RuntimeError("Missing [project].version in services/api/pyproject.toml")
    return version.strip()


API_VERSION = _load_api_version()


@asynccontextmanager
async def _lifespan(_: FastAPI) -> AsyncIterator[None]:
    """Verify migration checksums and apply pending migrations on startup."""
    cfg = get_settings()
    if cfg.workspace_db.exists() or cfg.lifelint_db.exists():
        init_all_dbs(cfg.workspace_db, cfg.lifelint_db)
    yield


def create_app() -> FastAPI:
    """Construct and configure the FastAPI application."""
    application = FastAPI(title="Lifelint API", version=API_VERSION, lifespan=_lifespan)
    application.add_middleware(
        CORSMiddleware,
        allow_origins=["http://localhost:3000", "http://127.0.0.1:3000"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @application.exception_handler(SandboxEmptyError)
    async def sandbox_empty_error_handler(_: Request, exc: SandboxEmptyError) -> JSONResponse:
        body = ErrorResponse(
            error=ErrorDetail(
                code="SANDBOX_EMPTY",
                message=exc.message,
            )
        )
        return JSONResponse(status_code=409, content=body.model_dump(by_alias=True))

    @application.exception_handler(IrreversibleSettledError)
    async def settled_error_handler(_: Request, __: IrreversibleSettledError) -> JSONResponse:
        body = ErrorResponse(
            error=ErrorDetail(
                code="SETTLE_ALREADY_SENT",
                message=(
                    "It was already sent. The settle window has closed and this message "
                    "can no longer be undone."
                ),
            )
        )
        return JSONResponse(status_code=409, content=body.model_dump(by_alias=True))

    @application.exception_handler(HTTPException)
    async def http_exception_handler(_: Request, exc: HTTPException) -> JSONResponse:
        body = ErrorResponse(
            error=ErrorDetail(
                code=f"HTTP_{exc.status_code}",
                message=str(exc.detail),
            )
        )
        return JSONResponse(status_code=exc.status_code, content=body.model_dump(by_alias=True))

    @application.exception_handler(SettingsValidationError)
    async def settings_validation_error_handler(
        _: Request, exc: SettingsValidationError
    ) -> JSONResponse:
        body = ErrorResponse(
            error=ErrorDetail(
                code="HTTP_422",
                message=exc.message,
                field_errors=exc.field_errors,
            )
        )
        return JSONResponse(status_code=422, content=body.model_dump(by_alias=True))

    @application.exception_handler(RequestValidationError)
    async def validation_exception_handler(_: Request, exc: RequestValidationError) -> JSONResponse:
        errors = exc.errors()
        first_msg = "Request contains invalid fields or values."
        if errors:
            raw_msg = errors[0].get("msg")
            if isinstance(raw_msg, str) and raw_msg.strip():
                first_msg = raw_msg.strip()
        body = ErrorResponse(
            error=ErrorDetail(
                code="HTTP_422",
                message=first_msg,
            )
        )
        return JSONResponse(status_code=422, content=body.model_dump(by_alias=True))

    @application.exception_handler(Exception)
    async def unhandled_exception_handler(_: Request, exc: Exception) -> JSONResponse:
        logging.getLogger(__name__).exception("Unhandled API exception: %s", type(exc).__name__)
        body = ErrorResponse(
            error=ErrorDetail(
                code="INTERNAL_ERROR",
                message="Something went wrong while processing your request. Nothing was changed.",
            )
        )
        return JSONResponse(status_code=500, content=body.model_dump(by_alias=True))

    @application.get("/health")
    def health() -> dict[str, bool]:
        return {"ok": True}

    application.include_router(scan_router)
    application.include_router(loom_router)
    application.include_router(people_router)
    application.include_router(patches_router)
    application.include_router(audit_router)
    application.include_router(events_router)
    application.include_router(settings_router)
    return application


app = create_app()
