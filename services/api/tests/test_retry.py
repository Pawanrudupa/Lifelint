"""Tests for retry helper with exponential backoff, full jitter, and SQLite busy retry (E2)."""

from __future__ import annotations

import logging
import random
import sqlite3
from datetime import UTC, datetime, timedelta
from pathlib import Path

import pytest
from app.clock import Clock
from app.db import bump_graph_version, connect, init_lifelint_db, run_sqlite_write
from app.retry import is_sqlite_busy_error, retry_call


class _AdvancingClock(Clock):
    """Test clock that advances only when our fake sleeper is called (zero real sleeps)."""

    def __init__(self) -> None:
        self._now = datetime(2026, 12, 29, 0, 0, 0, tzinfo=UTC)

    def now_utc(self) -> datetime:
        return self._now

    def now_utc_iso(self) -> str:
        return self._now.isoformat()

    def advance(self, seconds: float) -> None:
        self._now += timedelta(seconds=seconds)


def test_retry_succeeds_after_n_transient_failures_without_sleeping(
    caplog: pytest.LogCaptureFixture,
) -> None:
    clock = _AdvancingClock()
    sleeps: list[float] = []

    def fake_sleep(delay: float) -> None:
        sleeps.append(delay)
        clock.advance(delay)

    attempts = 0

    def flaky() -> str:
        nonlocal attempts
        attempts += 1
        if attempts < 3:
            raise sqlite3.OperationalError("database is locked")
        return "ok"

    caplog.set_level(logging.WARNING, logger="app.retry")
    result = retry_call(
        flaky,
        is_retryable=is_sqlite_busy_error,
        max_attempts=5,
        base_delay_s=0.1,
        max_delay_s=1.0,
        max_elapsed_s=5.0,
        clock=clock,
        sleeper=fake_sleep,
        rng=random.Random(42),
        operation="sqlite.write",
    )
    assert result == "ok"
    assert attempts == 3
    assert len(sleeps) == 2
    # Full jitter bounds: attempt 1 in [0, 0.1], attempt 2 in [0, 0.2]
    assert 0.0 <= sleeps[0] <= 0.1
    assert 0.0 <= sleeps[1] <= 0.2
    # Each retry attempt logged without payloads
    retry_logs = [r for r in caplog.records if getattr(r, "event", "") == "retry.attempt"]
    assert len(retry_logs) == 2


def test_retry_gives_up_on_max_attempts_and_non_retryable() -> None:
    clock = _AdvancingClock()
    sleeps: list[float] = []

    def fake_sleep(delay: float) -> None:
        sleeps.append(delay)
        clock.advance(delay)

    calls = 0

    def always_locked() -> None:
        nonlocal calls
        calls += 1
        raise sqlite3.OperationalError("database is locked")

    with pytest.raises(sqlite3.OperationalError, match="database is locked"):
        retry_call(
            always_locked,
            is_retryable=is_sqlite_busy_error,
            max_attempts=4,
            base_delay_s=0.05,
            max_delay_s=0.5,
            max_elapsed_s=10.0,
            clock=clock,
            sleeper=fake_sleep,
            rng=random.Random(7),
            operation="sqlite.write",
        )
    assert calls == 4
    assert len(sleeps) == 3

    # Non-retryable exception fails immediately on attempt 1 with zero sleeps.
    non_retry_sleeps: list[float] = []

    def bad_value() -> None:
        raise ValueError("not retryable")

    with pytest.raises(ValueError, match="not retryable"):
        retry_call(
            bad_value,
            is_retryable=is_sqlite_busy_error,
            max_attempts=4,
            clock=clock,
            sleeper=non_retry_sleeps.append,
            rng=random.Random(7),
        )
    assert non_retry_sleeps == []


def test_retry_respects_max_elapsed_time_and_jitter_bounds() -> None:
    clock = _AdvancingClock()
    sleeps: list[float] = []

    def fake_sleep(delay: float) -> None:
        sleeps.append(delay)
        clock.advance(delay)

    def locked() -> None:
        # Simulate each attempt itself taking 0.3s before failing.
        clock.advance(0.3)
        raise sqlite3.OperationalError("database table is locked")

    with pytest.raises(sqlite3.OperationalError):
        retry_call(
            locked,
            is_retryable=is_sqlite_busy_error,
            max_attempts=20,
            base_delay_s=0.5,
            max_delay_s=2.0,
            max_elapsed_s=1.0,
            clock=clock,
            sleeper=fake_sleep,
            rng=random.Random(123),
        )
    # Total simulated elapsed time stays bounded near max_elapsed_s without looping 20 times.
    assert len(sleeps) < 10
    for idx, delay in enumerate(sleeps, start=1):
        cap = min(2.0, 0.5 * (2 ** (idx - 1)))
        assert 0.0 <= delay <= cap


def test_sqlite_connect_sets_busy_timeout_and_retries_locked_short_write(tmp_path: Path) -> None:
    ll_db = tmp_path / "lifelint.db"
    init_lifelint_db(ll_db)

    with connect(ll_db) as conn:
        row = conn.execute("PRAGMA busy_timeout").fetchone()
        assert row is not None
        assert int(row[0]) >= 5000

    # Verify run_sqlite_write retries transient OperationalError("database is locked").
    clock = _AdvancingClock()
    sleeps: list[float] = []
    calls = 0

    def flaky_write(conn: sqlite3.Connection) -> int:
        nonlocal calls
        calls += 1
        if calls == 1:
            raise sqlite3.OperationalError("database is locked")
        conn.execute("UPDATE graph_state SET graph_version = graph_version + 1 WHERE id = 1")
        row = conn.execute("SELECT graph_version FROM graph_state WHERE id = 1").fetchone()
        return int(row["graph_version"])

    def _record_sleep(delay: float) -> None:
        sleeps.append(delay)
        clock.advance(delay)

    new_gv = run_sqlite_write(
        ll_db,
        flaky_write,
        clock=clock,
        sleeper=_record_sleep,
        operation="test.bump",
    )
    assert new_gv == 1
    assert calls == 2
    assert len(sleeps) == 1
    assert bump_graph_version(ll_db) == 2
