"""Tests for structured JSON logging and redaction filter (E2)."""

from __future__ import annotations

import json
import logging
import sys

import pytest
from app.clock import FixedClock
from app.logging_config import (
    JsonLogFormatter,
    RedactionFilter,
    TextLogFormatter,
    redact_text,
    redact_value,
    reset_request_id,
    set_request_id,
)


@pytest.mark.parametrize(
    ("raw", "forbidden", "expected_marker"),
    [
        (
            "Failed sending to rohan.iyer+test@brandlab.example from me@mail.example",
            ["rohan.iyer+test@brandlab.example", "me@mail.example"],
            "[REDACTED_EMAIL]",
        ),
        (
            "Authorization: Bearer eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.abc.def",
            ["eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9"],
            "[REDACTED]",
        ),
        (
            "Header Cookie: session_id=supersecretcookie123; theme=light",
            ["supersecretcookie123"],
            "[REDACTED]",
        ),
        (
            "API key sk-ant-api03-1234567890abcdef leaked",
            ["sk-ant-api03-1234567890abcdef"],
            "[REDACTED_TOKEN]",
        ),
        (
            "Card 4532-1111-2222-3333 or phone +91 98765 43210",
            ["4532-1111-2222-3333", "98765 43210"],
            "[REDACTED_NUMBER]",
        ),
        (
            "Your verification code is 482910 and OTP: 991204",
            ["482910", "991204"],
            "[REDACTED_OTP]",
        ),
    ],
)
def test_redact_text_scrubs_hostile_secrets_and_pii(
    raw: str,
    forbidden: list[str],
    expected_marker: str,
) -> None:
    cleaned = redact_text(raw)
    assert expected_marker in cleaned
    for secret in forbidden:
        assert secret not in cleaned


def test_redact_text_preserves_iso_timestamps_and_ulids_and_truncates_long_strings() -> None:
    safe = "ts=2026-12-29T01:45:00+00:00 req=01JF9M8K2N3P4Q5R6S7T8V9W0X status=200"
    assert redact_text(safe) == safe

    long_str = "a" * 900
    truncated = redact_text(long_str, max_len=120)
    assert len(truncated) <= 135
    assert truncated.endswith("...[truncated]")


def test_redact_value_scrubs_sensitive_field_names_recursively() -> None:
    payload = {
        "route": "/api/scan",
        "body": "Raw email body content",
        "subject": "Quarterly budget review",
        "text": "Promise text",
        "quote": "Quoted email line",
        "content": "Sensitive content",
        "token": "tok_abc123",
        "secret": "my_secret",
        "password": "hunter2",
        "Authorization": "Bearer xyz987654321",
        "Cookie": "sid=abc123",
        "nested": {
            "email": "alice@corp.example",
            "safe_count": 5,
            "inner_body": "still hidden",
        },
    }
    redacted = redact_value(payload)
    assert isinstance(redacted, dict)
    assert redacted["route"] == "/api/scan"
    for sensitive in (
        "body",
        "subject",
        "text",
        "quote",
        "content",
        "token",
        "secret",
        "password",
        "Authorization",
        "Cookie",
    ):
        assert redacted[sensitive] == "[REDACTED]"
    assert redacted["nested"]["safe_count"] == 5
    assert redacted["nested"]["inner_body"] == "[REDACTED]"
    assert "alice@corp.example" not in json.dumps(redacted)


def test_json_formatter_emits_required_schema_and_redacts_exception_text() -> None:
    clock = FixedClock("2026-12-29T02:00:00+00:00")
    formatter = JsonLogFormatter(clock=clock)
    flt = RedactionFilter()

    token = set_request_id("01JF9M8K2N3P4Q5R6S7T8V9W0X")
    try:
        try:
            raise RuntimeError(
                "Upstream failed for rohan@brandlab.example with Bearer abcdef123456"
            )
        except RuntimeError:
            exc_info = sys.exc_info()

        record = logging.LogRecord(
            name="app.test",
            level=logging.ERROR,
            pathname=__file__,
            lineno=1,
            msg="Failed processing for %s",
            args=("neha@mail.example",),
            exc_info=exc_info,
        )
        record.event = "test.error"
        record.route = "/api/scan"
        record.status = 500
        record.duration_ms = 12.34
        record.context = {"body": "secret body", "count": 3}

        assert flt.filter(record) is True
        line = formatter.format(record)
        data = json.loads(line)
    finally:
        reset_request_id(token)

    assert data["ts"] == "2026-12-29T02:00:00+00:00"
    assert data["level"] == "ERROR"
    assert data["logger"] == "app.test"
    assert data["event"] == "test.error"
    assert data["request_id"] == "01JF9M8K2N3P4Q5R6S7T8V9W0X"
    assert data["route"] == "/api/scan"
    assert data["status"] == 500
    assert data["duration_ms"] == 12.34
    assert data["context"] == {
        "body": "[REDACTED]",
        "count": 3,
        "message": "Failed processing for [REDACTED_EMAIL]",
    }
    assert "neha@mail.example" not in line
    assert "rohan@brandlab.example" not in line
    assert "abcdef123456" not in line
    assert "secret body" not in line
    assert "[REDACTED_EMAIL]" in data["exception"]


def test_text_formatter_includes_request_id_and_redacts() -> None:
    clock = FixedClock("2026-12-29T02:00:00+00:00")
    formatter = TextLogFormatter(clock=clock)
    flt = RedactionFilter()
    record = logging.LogRecord(
        name="app.test",
        level=logging.INFO,
        pathname=__file__,
        lineno=1,
        msg="Hello dev@devmail.example",
        args=(),
        exc_info=None,
    )
    record.event = "test.info"
    record.request_id = "01JF9M8K2N3P4Q5R6S7T8V9W0X"
    assert flt.filter(record) is True
    rendered = formatter.format(record)
    assert "2026-12-29T02:00:00+00:00" in rendered
    assert "01JF9M8K2N3P4Q5R6S7T8V9W0X" in rendered
    assert "dev@devmail.example" not in rendered
    assert "[REDACTED_EMAIL]" in rendered
