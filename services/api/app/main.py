"""FastAPI entrypoint for Lifelint backend."""

from __future__ import annotations

import logging
import time
import tomllib
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import FastAPI, HTTPException, Request
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.types import ASGIApp, Message, Receive, Scope, Send

from app.clock import get_scenario_clock, get_system_clock
from app.config import get_settings
from app.db import init_all_dbs
from app.deps import get_mcp_gateway
from app.errors import GENERIC_INTERNAL_MESSAGE, ApiAppError, code_for_http_status
from app.executor.finalizer import BackgroundSendFinalizer
from app.executor.hooks import validate_test_hooks_startup
from app.executor.leases import ExecutorBusyError
from app.executor.recovery import recover_incomplete_work
from app.executor.saga import (
    IrreversibleSettledError,
    NeedsAttentionLockError,
    SendInProgressError,
    SendUncertainError,
)
from app.ids import is_valid_request_id, new_ulid
from app.logging_config import (
    configure_logging,
    get_request_id,
    redact_text,
    reset_request_id,
    set_request_id,
)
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

logger = logging.getLogger(__name__)


def _load_api_version() -> str:
    pyproject_path = Path(__file__).resolve().parents[1] / "pyproject.toml"
    data = tomllib.loads(pyproject_path.read_text(encoding="utf-8"))
    project = data.get("project", {})
    version = project.get("version")
    if not isinstance(version, str) or not version.strip():
        raise RuntimeError("Missing [project].version in services/api/pyproject.toml")
    return version.strip()


API_VERSION = _load_api_version()


def _resolve_request_id(request: Request) -> str:
    state_id = getattr(request.state, "request_id", None)
    if isinstance(state_id, str) and state_id:
        return state_id
    ctx_id = get_request_id()
    if ctx_id:
        return ctx_id
    header_val = request.headers.get("x-request-id")
    if header_val and is_valid_request_id(header_val):
        return header_val
    return new_ulid(clock=get_system_clock())


def _error_response(
    *,
    request: Request,
    status_code: int,
    code: str,
    message: str,
    field_errors: dict[str, str] | None = None,
) -> JSONResponse:
    req_id = _resolve_request_id(request)
    body = ErrorResponse(
        error=ErrorDetail(
            code=code,
            message=message,
            request_id=req_id,
            field_errors=field_errors,
        )
    )
    return JSONResponse(
        status_code=status_code,
        content=body.model_dump(by_alias=True),
        headers={"X-Request-ID": req_id},
    )


class RequestContextMiddleware:
    """ASGI middleware: bind X-Request-ID (ULID/UUID), echo header, and emit access logs."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] != "http":
            await self.app(scope, receive, send)
            return

        incoming_id: str | None = None
        for raw_key, raw_val in scope.get("headers", ()):
            if raw_key.lower() == b"x-request-id":
                decoded = raw_val.decode("latin-1", errors="ignore")
                if is_valid_request_id(decoded):
                    incoming_id = decoded
                break

        req_id = incoming_id or new_ulid(clock=get_system_clock())
        state: dict[str, Any] = scope.setdefault("state", {})
        state["request_id"] = req_id

        token = set_request_id(req_id)
        started = time.perf_counter()
        status_code = 500
        path = str(scope.get("path") or "/")
        method = str(scope.get("method") or "GET")

        async def send_with_request_id(message: Message) -> None:
            nonlocal status_code
            if message["type"] == "http.response.start":
                status_code = int(message["status"])
                raw_headers = list(message.get("headers", []))
                filtered = [(k, v) for k, v in raw_headers if k.lower() != b"x-request-id"]
                filtered.append((b"x-request-id", req_id.encode("ascii")))
                message = {**message, "headers": filtered}
            await send(message)

        try:
            await self.app(scope, receive, send_with_request_id)
        finally:
            duration_ms = round((time.perf_counter() - started) * 1000.0, 2)
            logger.info(
                "HTTP request completed",
                extra={
                    "event": "http.request",
                    "request_id": req_id,
                    "route": path,
                    "status": status_code,
                    "duration_ms": duration_ms,
                    "context": {"method": method},
                },
            )
            reset_request_id(token)


@asynccontextmanager
async def _lifespan(_: FastAPI) -> AsyncIterator[None]:
    """Validate hooks, migrate DBs, recover incomplete work, and run send finalizer."""
    cfg = get_settings()
    configure_logging(level=cfg.log_level, log_format=cfg.log_format)
    validate_test_hooks_startup(cfg.app_mode)

    sys_clock = get_system_clock()
    scen_clock = get_scenario_clock(cfg)
    if cfg.workspace_db.exists() or cfg.lifelint_db.exists():
        init_all_dbs(cfg.workspace_db, cfg.lifelint_db)
        gateway = get_mcp_gateway(cfg, system_clock=sys_clock, scenario_clock=scen_clock)
        await recover_incomplete_work(
            cfg.workspace_db,
            cfg.lifelint_db,
            gateway=gateway,
            system_clock=sys_clock,
            scenario_clock=scen_clock,
            app_mode=cfg.app_mode,
            skip_if_busy=True,
        )

    finalizer: BackgroundSendFinalizer | None = None
    if cfg.background_finalizer_enabled:
        finalizer = BackgroundSendFinalizer(
            workspace_db=cfg.workspace_db,
            lifelint_db=cfg.lifelint_db,
            poll_interval_seconds=cfg.settle_poll_interval_seconds,
            late_tolerance_seconds=cfg.send_late_tolerance_seconds,
            app_mode=cfg.app_mode,
        )
        finalizer.start()
    try:
        yield
    finally:
        if finalizer is not None:
            await finalizer.stop()


def create_app() -> FastAPI:
    """Construct and configure the FastAPI application."""
    cfg = get_settings()
    configure_logging(level=cfg.log_level, log_format=cfg.log_format)
    validate_test_hooks_startup(cfg.app_mode)

    application = FastAPI(title="Lifelint API", version=API_VERSION, lifespan=_lifespan)
    application.add_middleware(
        CORSMiddleware,
        allow_origins=["http://localhost:3000", "http://127.0.0.1:3000"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
        expose_headers=["X-Request-ID"],
    )
    application.add_middleware(RequestContextMiddleware)

    @application.exception_handler(ApiAppError)
    async def api_app_error_handler(request: Request, exc: ApiAppError) -> JSONResponse:
        return _error_response(
            request=request,
            status_code=exc.status_code,
            code=exc.code,
            message=exc.message,
            field_errors=exc.field_errors,
        )

    @application.exception_handler(SandboxEmptyError)
    async def sandbox_empty_error_handler(request: Request, exc: SandboxEmptyError) -> JSONResponse:
        return _error_response(
            request=request,
            status_code=409,
            code="SANDBOX_EMPTY",
            message=exc.message,
        )

    @application.exception_handler(IrreversibleSettledError)
    async def settled_error_handler(request: Request, __: IrreversibleSettledError) -> JSONResponse:
        return _error_response(
            request=request,
            status_code=409,
            code="SETTLE_ALREADY_SENT",
            message=(
                "It was already sent. The settle window has closed and this message "
                "can no longer be undone."
            ),
        )

    @application.exception_handler(ExecutorBusyError)
    async def executor_busy_handler(request: Request, exc: ExecutorBusyError) -> JSONResponse:
        return _error_response(
            request=request,
            status_code=409,
            code="EXECUTOR_BUSY",
            message=str(exc),
        )

    @application.exception_handler(NeedsAttentionLockError)
    async def needs_attention_handler(
        request: Request, exc: NeedsAttentionLockError
    ) -> JSONResponse:
        return _error_response(
            request=request,
            status_code=409,
            code="NEEDS_ATTENTION_LOCK",
            message=str(exc),
        )

    @application.exception_handler(SendInProgressError)
    async def send_in_progress_handler(request: Request, exc: SendInProgressError) -> JSONResponse:
        return _error_response(
            request=request,
            status_code=409,
            code="SEND_IN_PROGRESS",
            message=str(exc),
        )

    @application.exception_handler(SendUncertainError)
    async def send_uncertain_handler(request: Request, exc: SendUncertainError) -> JSONResponse:
        return _error_response(
            request=request,
            status_code=409,
            code="SEND_UNCERTAIN",
            message=str(exc),
        )

    @application.exception_handler(HTTPException)
    async def http_exception_handler(request: Request, exc: HTTPException) -> JSONResponse:
        safe_msg = redact_text(str(exc.detail), max_len=240)
        return _error_response(
            request=request,
            status_code=exc.status_code,
            code=code_for_http_status(exc.status_code),
            message=safe_msg,
        )

    @application.exception_handler(SettingsValidationError)
    async def settings_validation_error_handler(
        request: Request, exc: SettingsValidationError
    ) -> JSONResponse:
        return _error_response(
            request=request,
            status_code=422,
            code="VALIDATION_ERROR",
            message=exc.message,
            field_errors=exc.field_errors,
        )

    @application.exception_handler(RequestValidationError)
    async def validation_exception_handler(
        request: Request, exc: RequestValidationError
    ) -> JSONResponse:
        errors = exc.errors()
        first_msg = "Please check the fields you entered and try again."
        if errors:
            raw_msg = errors[0].get("msg")
            if isinstance(raw_msg, str) and raw_msg.strip():
                first_msg = redact_text(raw_msg.strip(), max_len=200)
        return _error_response(
            request=request,
            status_code=422,
            code="VALIDATION_ERROR",
            message=first_msg,
        )

    @application.exception_handler(Exception)
    async def unhandled_exception_handler(request: Request, exc: Exception) -> JSONResponse:
        req_id = _resolve_request_id(request)
        logger.error(
            "Unhandled API exception",
            exc_info=exc,
            extra={
                "event": "http.unhandled_exception",
                "request_id": req_id,
                "route": request.url.path,
                "status": 500,
                "context": {
                    "error_type": type(exc).__name__,
                    "error_detail": redact_text(str(exc)),
                },
            },
        )
        return _error_response(
            request=request,
            status_code=500,
            code="INTERNAL_ERROR",
            message=GENERIC_INTERNAL_MESSAGE,
        )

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
