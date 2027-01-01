"""Uniform API error taxonomy and exception mapping (E2)."""

from __future__ import annotations

from typing import Literal

ErrorCode = Literal[
    "VALIDATION_ERROR",
    "NOT_FOUND",
    "STALE_PLAN",
    "EDIT_CONFLICT",
    "CONFLICT",
    "POLICY_DENIED",
    "APPROVAL_REQUIRED",
    "SCAN_REQUIRED",
    "BAD_REQUEST",
    "SANDBOX_EMPTY",
    "SETTLE_ALREADY_SENT",
    "EXECUTOR_BUSY",
    "NEEDS_ATTENTION_LOCK",
    "SEND_IN_PROGRESS",
    "SEND_UNCERTAIN",
    "UPSTREAM_UNAVAILABLE",
    "RATE_LIMITED",
    "INTERNAL_ERROR",
]

GENERIC_INTERNAL_MESSAGE = "Something went wrong on our side. Nothing was changed. Try again."


class ApiAppError(Exception):
    """Domain-level API error carrying an explicit status code and stable machine error code."""

    def __init__(
        self,
        *,
        status_code: int,
        code: ErrorCode,
        message: str,
        field_errors: dict[str, str] | None = None,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.code: ErrorCode = code
        self.message = message
        self.field_errors = field_errors


def code_for_http_status(status_code: int) -> str:
    """Map an HTTP status code to a stable machine error code when no domain code was provided."""
    mapping: dict[int, ErrorCode] = {
        400: "BAD_REQUEST",
        403: "POLICY_DENIED",
        404: "NOT_FOUND",
        409: "CONFLICT",
        422: "VALIDATION_ERROR",
        429: "RATE_LIMITED",
        503: "UPSTREAM_UNAVAILABLE",
    }
    if status_code in mapping:
        return mapping[status_code]
    if status_code >= 500:
        return "INTERNAL_ERROR"
    return f"HTTP_{status_code}"
