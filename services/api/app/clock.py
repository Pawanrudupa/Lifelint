"""Injectable UTC Clock protocol and named runtime clocks (system_clock & scenario_clock).

This is the only module under services/api/app/ permitted to call datetime.now().
"""

from __future__ import annotations

import os
from datetime import UTC, datetime
from typing import TYPE_CHECKING, Protocol, runtime_checkable

if TYPE_CHECKING:
    from app.config import Settings

FIXED_UTC_NOW_ENV = "LIFELINT_FIXED_UTC_NOW"


def parse_aware_utc(value: datetime | str) -> datetime:
    """Parse an ISO-8601 string or datetime into a timezone-aware UTC datetime.

    Rejects empty strings and naive datetimes lacking a timezone offset.
    """
    if isinstance(value, str):
        text = value.strip()
        if not text:
            raise ValueError("UTC timestamp string must not be empty.")
        dt = datetime.fromisoformat(text)
    else:
        dt = value
    if dt.tzinfo is None or dt.utcoffset() is None:
        raise ValueError(f"Timestamp must include a timezone offset (naive not allowed): {value!r}")
    return dt.astimezone(UTC)


def to_utc_iso(value: datetime | str) -> str:
    """Normalize an aware ISO-8601 string or datetime to canonical UTC ISO-8601 (+00:00)."""
    return parse_aware_utc(value).isoformat()


@runtime_checkable
class Clock(Protocol):
    """Protocol for injectable clocks returning timezone-aware UTC datetimes."""

    def now_utc(self) -> datetime:
        """Return the current timezone-aware UTC datetime."""
        ...

    def now_utc_iso(self) -> str:
        """Return the current UTC datetime formatted as ISO 8601."""
        ...


class SystemClock:
    """Real-time UTC clock honoring the single test-only LIFELINT_FIXED_UTC_NOW override."""

    def now_utc(self) -> datetime:
        """Return current UTC time, or LIFELINT_FIXED_UTC_NOW when set (tests only)."""
        override = os.environ.get(FIXED_UTC_NOW_ENV, "").strip()
        if override:
            return parse_aware_utc(override)
        return datetime.now(UTC)

    def now_utc_iso(self) -> str:
        """Return current UTC time formatted as ISO 8601."""
        return self.now_utc().isoformat()


class FixedClock:
    """Deterministic fixed UTC clock for sandbox mode and unit tests."""

    def __init__(self, now: datetime | str) -> None:
        self._now = parse_aware_utc(now)

    def now_utc(self) -> datetime:
        """Return the fixed timezone-aware UTC datetime."""
        return self._now

    def now_utc_iso(self) -> str:
        """Return the fixed UTC datetime formatted as ISO 8601."""
        return self._now.isoformat()


def get_system_clock() -> Clock:
    """Return system_clock (always real time: settle windows, timeouts, token expiry)."""
    return SystemClock()


def get_scenario_clock(settings: Settings | None = None) -> Clock:
    """Return scenario_clock (frozen at SANDBOX_NOW in sandbox mode; real time in live mode)."""
    if settings is None:
        from app.config import get_settings

        settings = get_settings()
    if settings.app_mode == "live":
        return SystemClock()
    return FixedClock(settings.sandbox_now)


# Compatibility alias for settle callers referencing system_clock.
get_settle_clock = get_system_clock


def utc_now_iso(clock: Clock | None = None) -> str:
    """Return the current UTC ISO-8601 timestamp from clock or system_clock."""
    active_clock = clock if clock is not None else get_system_clock()
    return active_clock.now_utc_iso()
