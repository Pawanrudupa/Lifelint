"""FastAPI entrypoint for Lifelint backend."""

from __future__ import annotations

import logging

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse

from app.models import ErrorDetail, ErrorResponse
from app.routes.audit import router as audit_router
from app.routes.events import router as events_router
from app.routes.loom import router as loom_router
from app.routes.patches import router as patches_router
from app.routes.scan import router as scan_router

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)


def create_app() -> FastAPI:
    """Construct and configure the FastAPI application."""
    application = FastAPI(title="Lifelint API", version="0.1.0")
    application.add_middleware(
        CORSMiddleware,
        allow_origins=["http://localhost:3000", "http://127.0.0.1:3000"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @application.exception_handler(HTTPException)
    async def http_exception_handler(_: Request, exc: HTTPException) -> JSONResponse:
        body = ErrorResponse(
            error=ErrorDetail(
                code=f"HTTP_{exc.status_code}",
                message=str(exc.detail),
            )
        )
        return JSONResponse(status_code=exc.status_code, content=body.model_dump(by_alias=True))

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
    application.include_router(patches_router)
    application.include_router(audit_router)
    application.include_router(events_router)
    return application


app = create_app()
