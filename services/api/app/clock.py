"""Injectable UTC clock abstraction for settle-window timing."""

from __future__ import annotations

import os
from datetime import UTC, datetime
from typing import Protocol, runtime_checkable

SETTLE_NOW_ENV = "LIFELINT_SETTLE_NOW"


def _coerce_utc(value: datetime | str) -> datetime:
    if isinstance(value, str):
        text = value.strip()
        if not text:
            raise ValueError("UTC timestamp string must not be empty.")
        dt = datetime.fromisoformat(text)
    else:
        dt = value
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


@runtime_checkable
class Clock(Protocol):
    """Protocol for injectable UTC clocks used in settle scheduling and checks."""

    def now_utc(self) -> datetime:
        """Return the current timezone-aware UTC datetime."""
        ...

    def now_utc_iso(self) -> str:
        """Return the current UTC datetime formatted as ISO 8601."""
        ...


class SystemClock:
    """Default UTC clock honoring LIFELINT_SETTLE_NOW when set."""

    def now_utc(self) -> datetime:
        """Return current UTC time, or the LIFELINT_SETTLE_NOW ISO override if non-empty."""
        override = os.environ.get(SETTLE_NOW_ENV, "").strip()
        if override:
            return _coerce_utc(override)
        return datetime.now(UTC)

    def now_utc_iso(self) -> str:
        """Return current UTC time formatted as ISO 8601."""
        return self.now_utc().isoformat()


class FixedClock:
    """Deterministic fixed UTC clock for unit tests."""

    def __init__(self, now: datetime | str) -> None:
        self._now = _coerce_utc(now)

    def now_utc(self) -> datetime:
        """Return the fixed timezone-aware UTC datetime."""
        return self._now

    def now_utc_iso(self) -> str:
        """Return the fixed UTC datetime formatted as ISO 8601."""
        return self._now.isoformat()


def get_settle_clock() -> Clock:
    """Return the active settle Clock (FastAPI dependency and default entry point)."""
    return SystemClock()


def utc_now_iso(clock: Clock | None = None) -> str:
    """Return the current UTC ISO-8601 timestamp from clock or the default settle clock."""
    active_clock = clock if clock is not None else get_settle_clock()
    return active_clock.now_utc_iso()
