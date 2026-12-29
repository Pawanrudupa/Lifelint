"""Structured JSON logging, request-id context propagation, and mandatory redaction (E2)."""

from __future__ import annotations

import json
import logging
import os
import re
import sys
import traceback
from contextvars import ContextVar, Token
from typing import Any

from app.clock import Clock, get_system_clock

_REQUEST_ID_VAR: ContextVar[str | None] = ContextVar("lifelint_request_id", default=None)

DEFAULT_MAX_LOG_STRING = 500

_SENSITIVE_EXACT_KEYS = frozenset(
    {
        "body",
        "subject",
        "text",
        "quote",
        "content",
        "token",
        "secret",
        "password",
        "authorization",
        "cookie",
        "set-cookie",
        "set_cookie",
        "api_key",
        "apikey",
        "x-api-key",
        "x_api_key",
        "access_token",
        "refresh_token",
        "body_text",
        "source_quote",
    }
)
_SENSITIVE_KEY_SUFFIXES = (
    "_body",
    "_subject",
    "_text",
    "_quote",
    "_content",
    "_token",
    "_secret",
    "_password",
    "_cookie",
)

_EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
_BEARER_RE = re.compile(r"\b(Bearer)\s+[A-Za-z0-9._~+/=-]{8,}", re.IGNORECASE)
_HEADER_SECRET_RE = re.compile(
    r"\b(Authorization|Cookie|Set-Cookie)\s*[:=]\s*[^\r\n]+",
    re.IGNORECASE,
)
_API_TOKEN_RE = re.compile(
    r"\b(?:sk-[A-Za-z0-9_-]{12,}|gh[pousr]_[A-Za-z0-9]{12,}|ya29\.[A-Za-z0-9._-]{12,})\b"
)
_OTP_RE = re.compile(
    r"\b(?:otp|one[- ]?time\s+(?:code|passcode|password)|verification\s+code|"
    r"security\s+code|passcode|pin)\s*(?:is|:|=|#|-)?\s*\d{4,8}\b",
    re.IGNORECASE,
)
# Match card/phone-like digit runs (10+ digits with optional spaces/hyphens/parens/leading +),
# while deliberately excluding ISO-8601 dates/timestamps (e.g. 2026-12-29T01:45:00+00:00).
_LONG_DIGIT_CANDIDATE_RE = re.compile(
    r"(?<![A-Za-z0-9T:])\+?(?:\d[\d\s().-]{8,}\d)(?![A-Za-z0-9:])"
)
_ISO_DATE_PREFIX_RE = re.compile(r"^\d{4}-\d{2}-\d{2}$")


def get_request_id() -> str | None:
    """Return the active request ID for the current execution context, if any."""
    return _REQUEST_ID_VAR.get()


def set_request_id(request_id: str | None) -> Token[str | None]:
    """Bind request_id into the active execution context."""
    return _REQUEST_ID_VAR.set(request_id)


def reset_request_id(token: Token[str | None]) -> None:
    """Restore the previous request ID context."""
    _REQUEST_ID_VAR.reset(token)


def _is_sensitive_key(key: str | None) -> bool:
    if not key:
        return False
    lowered = key.strip().lower()
    if lowered in _SENSITIVE_EXACT_KEYS:
        return True
    return lowered.endswith(_SENSITIVE_KEY_SUFFIXES)


def _redact_long_digits(match: re.Match[str]) -> str:
    raw = match.group(0)
    if _ISO_DATE_PREFIX_RE.match(raw):
        return raw
    digits_only = sum(1 for ch in raw if ch.isdigit())
    if digits_only >= 10:
        return "[REDACTED_NUMBER]"
    return raw


def redact_text(value: str, *, max_len: int = DEFAULT_MAX_LOG_STRING) -> str:
    """Scrub emails, bearer/API tokens, sensitive headers, cards/phones, and OTPs."""
    text = _HEADER_SECRET_RE.sub(lambda m: f"{m.group(1)}: [REDACTED]", value)
    text = _BEARER_RE.sub(lambda m: f"{m.group(1)} [REDACTED]", text)
    text = _API_TOKEN_RE.sub("[REDACTED_TOKEN]", text)
    text = _EMAIL_RE.sub("[REDACTED_EMAIL]", text)
    text = _OTP_RE.sub("[REDACTED_OTP]", text)
    text = _LONG_DIGIT_CANDIDATE_RE.sub(_redact_long_digits, text)
    if max_len > 0 and len(text) > max_len:
        text = text[:max_len] + "...[truncated]"
    return text


def redact_value(
    value: Any, *, key: str | None = None, max_len: int = DEFAULT_MAX_LOG_STRING
) -> Any:
    """Recursively redact sensitive keys and string payloads inside log context structures."""
    if _is_sensitive_key(key):
        return "[REDACTED]"
    if isinstance(value, str):
        return redact_text(value, max_len=max_len)
    if isinstance(value, dict):
        return {str(k): redact_value(v, key=str(k), max_len=max_len) for k, v in value.items()}
    if isinstance(value, (list, tuple)):
        return [redact_value(item, max_len=max_len) for item in value]
    if isinstance(value, (int, float, bool)) or value is None:
        return value
    return redact_text(str(value), max_len=max_len)


def _format_redacted_exception(exc_info: Any) -> str | None:
    if not exc_info:
        return None
    if isinstance(exc_info, BaseException):
        lines = traceback.format_exception(type(exc_info), exc_info, exc_info.__traceback__)
    elif isinstance(exc_info, tuple) and len(exc_info) == 3 and exc_info[0] is not None:
        lines = traceback.format_exception(*exc_info)
    else:
        return None
    redacted = redact_text("".join(lines).strip(), max_len=0)
    if len(redacted) > 2000:
        return "...[truncated]\n" + redacted[-1980:]
    return redacted


class RedactionFilter(logging.Filter):
    """Mandatory logging filter that scrubs PII, secrets, and sensitive fields on every record."""

    def filter(self, record: logging.LogRecord) -> bool:
        try:
            rendered = record.getMessage()
        except Exception:
            rendered = str(record.msg)
        record.msg = redact_text(rendered)
        record.args = ()

        if getattr(record, "request_id", None) is None:
            record.request_id = get_request_id()

        raw_context = getattr(record, "context", None)
        if isinstance(raw_context, dict):
            record.context = redact_value(raw_context)
        elif raw_context is not None:
            record.context = {"value": redact_value(raw_context)}
        else:
            record.context = {}

        raw_route = getattr(record, "route", None)
        if isinstance(raw_route, str):
            # Strip any accidental query string from routes.
            record.route = redact_text(raw_route.split("?", 1)[0], max_len=200)

        if record.exc_info:
            record.redacted_exception = _format_redacted_exception(record.exc_info)
            record.exc_info = None
            record.exc_text = None
        return True


def _build_log_entry(record: logging.LogRecord, clock: Clock) -> dict[str, Any]:
    event_name = getattr(record, "event", None)
    if not isinstance(event_name, str) or not event_name.strip():
        event_name = record.getMessage()
    else:
        event_name = redact_text(event_name, max_len=120)

    context = getattr(record, "context", None)
    if not isinstance(context, dict):
        context = {}
    else:
        context = redact_value(context)

    msg = redact_text(record.getMessage())
    if msg and msg != event_name and "message" not in context:
        context = {**context, "message": msg}

    entry: dict[str, Any] = {
        "ts": clock.now_utc_iso(),
        "level": record.levelname,
        "logger": record.name,
        "event": event_name,
        "request_id": getattr(record, "request_id", None) or get_request_id(),
        "route": getattr(record, "route", None),
        "status": getattr(record, "status", None),
        "duration_ms": getattr(record, "duration_ms", None),
        "context": context,
    }
    exc_text = getattr(record, "redacted_exception", None)
    if exc_text is None and record.exc_info:
        exc_text = _format_redacted_exception(record.exc_info)
    if exc_text:
        entry["exception"] = exc_text
    return entry


class JsonLogFormatter(logging.Formatter):
    """Emit one redacted JSON object per log line with UTC timestamps."""

    def __init__(self, *, clock: Clock | None = None) -> None:
        super().__init__()
        self._clock = clock if clock is not None else get_system_clock()

    def format(self, record: logging.LogRecord) -> str:
        entry = _build_log_entry(record, self._clock)
        return json.dumps(entry, separators=(",", ":"), ensure_ascii=True, default=str)


class TextLogFormatter(logging.Formatter):
    """Emit concise, redacted human-readable lines for local development."""

    def __init__(self, *, clock: Clock | None = None) -> None:
        super().__init__()
        self._clock = clock if clock is not None else get_system_clock()

    def format(self, record: logging.LogRecord) -> str:
        entry = _build_log_entry(record, self._clock)
        req_part = f" [{entry['request_id']}]" if entry["request_id"] else ""
        parts = [f"{entry['ts']} {entry['level']}{req_part} {entry['logger']} {entry['event']}"]
        if entry["route"]:
            parts.append(f"route={entry['route']}")
        if entry["status"] is not None:
            parts.append(f"status={entry['status']}")
        if entry["duration_ms"] is not None:
            parts.append(f"duration_ms={entry['duration_ms']}")
        if entry["context"]:
            parts.append(json.dumps(entry["context"], separators=(",", ":"), default=str))
        if "exception" in entry:
            parts.append(f"\n{entry['exception']}")
        return " ".join(parts)


class _ManagedStreamHandler(logging.StreamHandler[Any]):
    """StreamHandler marker used by configure_logging for idempotent reconfiguration."""


def configure_logging(
    *,
    level: str | None = None,
    log_format: str | None = None,
    clock: Clock | None = None,
) -> None:
    """Configure root logging with structured output and mandatory redaction."""
    resolved_level_name = (level or os.environ.get("LOG_LEVEL") or "INFO").strip().upper()
    resolved_level = getattr(logging, resolved_level_name, logging.INFO)
    resolved_format = (log_format or os.environ.get("LOG_FORMAT") or "json").strip().lower()

    formatter: logging.Formatter = (
        TextLogFormatter(clock=clock)
        if resolved_format == "text"
        else JsonLogFormatter(clock=clock)
    )
    redaction_filter = RedactionFilter()

    root = logging.getLogger()
    root.setLevel(resolved_level)

    # Replace any previous Lifelint handler (or default basicConfig handler) cleanly.
    handler = _ManagedStreamHandler(sys.stderr)
    handler.setLevel(resolved_level)
    handler.setFormatter(formatter)
    handler.addFilter(redaction_filter)

    kept_handlers = [
        h
        for h in root.handlers
        if not isinstance(h, _ManagedStreamHandler) and not isinstance(h, logging.StreamHandler)
    ]
    for existing in kept_handlers:
        if not any(isinstance(f, RedactionFilter) for f in existing.filters):
            existing.addFilter(redaction_filter)
    root.handlers = [handler, *kept_handlers]

    # Route uvicorn/httpx logs through the redacted root handler and silence raw uvicorn access
    # lines (our middleware emits structured access logs without query strings).
    logging.getLogger("uvicorn.access").disabled = True
    for noisy_name in ("uvicorn", "uvicorn.error", "httpx", "httpcore"):
        noisy_logger = logging.getLogger(noisy_name)
        noisy_logger.handlers = []
        noisy_logger.propagate = True
