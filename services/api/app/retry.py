"""Retry helper with exponential backoff, full jitter, and injected clock/sleeper (E2).

Idempotency rule:
- Only wrap safe read calls or idempotent writes (e.g., short SQLite writes that
  roll back cleanly on SQLITE_BUSY / "database is locked", or idempotent remote calls
  with an idempotency key in Phase F7).
- Never wrap non-idempotent side-effecting calls without an idempotency guard.
"""

from __future__ import annotations

import asyncio
import logging
import random
import sqlite3
import time
from collections.abc import Awaitable, Callable

from app.clock import Clock, get_system_clock

logger = logging.getLogger(__name__)

RetryPredicate = Callable[[BaseException], bool]


def is_sqlite_busy_error(exc: BaseException) -> bool:
    """Return True for transient SQLite lock/busy OperationalErrors."""
    if not isinstance(exc, sqlite3.OperationalError):
        return False
    text = str(exc).lower()
    return "locked" in text or "busy" in text


def _compute_full_jitter_delay(
    *,
    attempt: int,
    base_delay_s: float,
    max_delay_s: float,
    remaining_s: float,
    rng: random.Random,
) -> float:
    exp_cap = min(max_delay_s, base_delay_s * (2 ** max(0, attempt - 1)))
    delay = rng.uniform(0.0, max(0.0, exp_cap))
    return min(delay, max(0.0, remaining_s))


def retry_call[T](
    fn: Callable[[], T],
    *,
    is_retryable: RetryPredicate,
    max_attempts: int = 5,
    base_delay_s: float = 0.05,
    max_delay_s: float = 1.0,
    max_elapsed_s: float = 5.0,
    clock: Clock | None = None,
    sleeper: Callable[[float], None] | None = None,
    rng: random.Random | None = None,
    operation: str = "operation",
) -> T:
    """Execute a synchronous safe/idempotent callable with exponential backoff + full jitter."""
    if max_attempts < 1:
        raise ValueError("max_attempts must be >= 1")
    active_clock = clock if clock is not None else get_system_clock()
    active_sleeper = sleeper if sleeper is not None else time.sleep
    active_rng = rng if rng is not None else random.Random()
    started_at = active_clock.now_utc()

    for attempt in range(1, max_attempts + 1):
        try:
            return fn()
        except BaseException as exc:
            if attempt >= max_attempts or not is_retryable(exc):
                raise
            elapsed_s = (active_clock.now_utc() - started_at).total_seconds()
            remaining_s = max_elapsed_s - elapsed_s
            if remaining_s <= 0:
                raise
            delay_s = _compute_full_jitter_delay(
                attempt=attempt,
                base_delay_s=base_delay_s,
                max_delay_s=max_delay_s,
                remaining_s=remaining_s,
                rng=active_rng,
            )
            logger.warning(
                "Retrying transient failure",
                extra={
                    "event": "retry.attempt",
                    "context": {
                        "operation": operation,
                        "attempt": attempt,
                        "max_attempts": max_attempts,
                        "delay_ms": round(delay_s * 1000, 2),
                        "error_type": type(exc).__name__,
                    },
                },
            )
            active_sleeper(delay_s)

    raise RuntimeError("Unreachable retry loop exit")


async def retry_async[T](
    fn: Callable[[], Awaitable[T]],
    *,
    is_retryable: RetryPredicate,
    max_attempts: int = 5,
    base_delay_s: float = 0.1,
    max_delay_s: float = 4.0,
    max_elapsed_s: float = 15.0,
    clock: Clock | None = None,
    sleeper: Callable[[float], Awaitable[None]] | None = None,
    rng: random.Random | None = None,
    operation: str = "async_operation",
) -> T:
    """Execute an async safe/idempotent callable with exponential backoff + full jitter.

    Exposed for future Google API calls (F7); tests inject clock and async sleeper.
    """
    if max_attempts < 1:
        raise ValueError("max_attempts must be >= 1")
    active_clock = clock if clock is not None else get_system_clock()
    active_sleeper = sleeper if sleeper is not None else asyncio.sleep
    active_rng = rng if rng is not None else random.Random()
    started_at = active_clock.now_utc()

    for attempt in range(1, max_attempts + 1):
        try:
            return await fn()
        except BaseException as exc:
            if attempt >= max_attempts or not is_retryable(exc):
                raise
            elapsed_s = (active_clock.now_utc() - started_at).total_seconds()
            remaining_s = max_elapsed_s - elapsed_s
            if remaining_s <= 0:
                raise
            delay_s = _compute_full_jitter_delay(
                attempt=attempt,
                base_delay_s=base_delay_s,
                max_delay_s=max_delay_s,
                remaining_s=remaining_s,
                rng=active_rng,
            )
            logger.warning(
                "Retrying transient async failure",
                extra={
                    "event": "retry.attempt",
                    "context": {
                        "operation": operation,
                        "attempt": attempt,
                        "max_attempts": max_attempts,
                        "delay_ms": round(delay_s * 1000, 2),
                        "error_type": type(exc).__name__,
                    },
                },
            )
            await active_sleeper(delay_s)

    raise RuntimeError("Unreachable async retry loop exit")
