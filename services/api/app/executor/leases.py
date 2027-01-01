"""Fenced executor leases with monotonically increasing epochs across processes."""

from __future__ import annotations

import asyncio
import os
import sqlite3
from dataclasses import dataclass
from datetime import timedelta
from pathlib import Path
from weakref import WeakKeyDictionary

from app.clock import Clock, parse_aware_utc
from app.config import get_settings
from app.db import connect, init_all_dbs, init_lifelint_db, run_sqlite_write
from app.ids import new_ulid

EXECUTOR_WRITE_LOCK_KEY = "executor_write"
DEFAULT_LEASE_TTL_SECONDS = 30.0
HEARTBEAT_INTERVAL_SECONDS = 5.0


class ExecutorBusyError(RuntimeError):
    """Raised when another active executor lease has not expired yet."""


class StaleLeaseError(RuntimeError):
    """Raised when a paused or superseded owner tries to write with an older lease epoch."""


@dataclass(frozen=True)
class ExecutorLease:
    """Active fenced lease held by a single executor invocation or recovery run."""

    lock_key: str
    owner_id: str
    pid: int
    epoch: int
    expires_at: str


_INPROC_LOCKS: WeakKeyDictionary[asyncio.AbstractEventLoop, dict[str, asyncio.Lock]] = (
    WeakKeyDictionary()
)


def get_inproc_executor_lock(lifelint_db: Path) -> asyncio.Lock:
    """Return the per-event-loop asyncio.Lock serializing executor work for lifelint_db."""
    loop = asyncio.get_running_loop()
    locks = _INPROC_LOCKS.setdefault(loop, {})
    key = str(lifelint_db.resolve())
    lock = locks.get(key)
    if lock is None:
        lock = asyncio.Lock()
        locks[key] = lock
    return lock


def acquire_lease(
    lifelint_db: Path,
    workspace_db: Path,
    *,
    clock: Clock,
    ttl_seconds: float | None = None,
    lock_key: str = EXECUTOR_WRITE_LOCK_KEY,
) -> ExecutorLease:
    """Atomically claim the executor lease, bump epoch monotonically, and raise workspace fence."""
    init_all_dbs(workspace_db, lifelint_db)
    effective_ttl = ttl_seconds if ttl_seconds is not None else get_settings().lease_ttl_seconds
    now_dt = clock.now_utc()
    now_iso = now_dt.isoformat()
    expires_iso = (now_dt + timedelta(seconds=max(1.0, effective_ttl))).isoformat()
    owner_id = new_ulid(clock=clock)
    pid = os.getpid()

    def _claim(conn: sqlite3.Connection) -> ExecutorLease:
        row = conn.execute(
            "SELECT owner_id, pid, epoch, active, expires_at FROM executor_locks "
            "WHERE lock_key = ?",
            (lock_key,),
        ).fetchone()
        prev_epoch = 0
        if row is not None:
            prev_epoch = int(row["epoch"])
            if int(row["active"]) == 1:
                existing_exp = parse_aware_utc(str(row["expires_at"]))
                if existing_exp > now_dt:
                    raise ExecutorBusyError(
                        "Another change is still finishing. Wait a moment and try again."
                    )

        next_epoch = prev_epoch + 1
        conn.execute(
            "INSERT INTO executor_locks "
            "(lock_key, owner_id, pid, epoch, active, acquired_at, heartbeat_at, expires_at) "
            "VALUES (?, ?, ?, ?, 1, ?, ?, ?) "
            "ON CONFLICT(lock_key) DO UPDATE SET "
            "owner_id = excluded.owner_id, "
            "pid = excluded.pid, "
            "epoch = excluded.epoch, "
            "active = 1, "
            "acquired_at = excluded.acquired_at, "
            "heartbeat_at = excluded.heartbeat_at, "
            "expires_at = excluded.expires_at",
            (lock_key, owner_id, pid, next_epoch, now_iso, now_iso, expires_iso),
        )
        return ExecutorLease(
            lock_key=lock_key,
            owner_id=owner_id,
            pid=pid,
            epoch=next_epoch,
            expires_at=expires_iso,
        )

    lease = run_sqlite_write(
        lifelint_db,
        _claim,
        operation="sqlite.lease_acquire",
        clock=clock,
        immediate=True,
    )

    def _advance_fence(wconn: sqlite3.Connection) -> None:
        wconn.execute(
            "UPDATE workspace_fence SET min_epoch = MAX(min_epoch, ?) WHERE id = 1",
            (lease.epoch,),
        )

    run_sqlite_write(
        workspace_db,
        _advance_fence,
        operation="sqlite.workspace_fence_advance",
        clock=clock,
        immediate=True,
    )
    return lease


def assert_lease_epoch_in_tx(
    conn: sqlite3.Connection,
    *,
    epoch: int,
    owner_id: str | None = None,
    lock_key: str = EXECUTOR_WRITE_LOCK_KEY,
) -> None:
    """Assert inside an open BEGIN IMMEDIATE transaction that the caller holds the active epoch."""
    row = conn.execute(
        "SELECT owner_id, epoch, active FROM executor_locks WHERE lock_key = ?",
        (lock_key,),
    ).fetchone()
    if row is None or int(row["active"]) != 1:
        raise StaleLeaseError(f"STALE_LEASE_EPOCH: lease '{lock_key}' is no longer active.")
    current_epoch = int(row["epoch"])
    if current_epoch != epoch:
        raise StaleLeaseError(
            f"STALE_LEASE_EPOCH: caller epoch {epoch} does not match current epoch {current_epoch}."
        )
    if owner_id is not None and str(row["owner_id"]) != owner_id:
        raise StaleLeaseError("STALE_LEASE_EPOCH: lease owner mismatch.")


def heartbeat_lease(
    lifelint_db: Path,
    lease: ExecutorLease,
    *,
    clock: Clock,
    ttl_seconds: float | None = None,
) -> ExecutorLease:
    """Extend lease expiry only if this owner and epoch still hold the active lease."""
    effective_ttl = ttl_seconds if ttl_seconds is not None else get_settings().lease_ttl_seconds
    now_dt = clock.now_utc()
    now_iso = now_dt.isoformat()
    expires_iso = (now_dt + timedelta(seconds=max(1.0, effective_ttl))).isoformat()

    def _beat(conn: sqlite3.Connection) -> None:
        cur = conn.execute(
            "UPDATE executor_locks SET heartbeat_at = ?, expires_at = ? "
            "WHERE lock_key = ? AND owner_id = ? AND epoch = ? AND active = 1",
            (now_iso, expires_iso, lease.lock_key, lease.owner_id, lease.epoch),
        )
        if cur.rowcount != 1:
            raise StaleLeaseError(
                f"STALE_LEASE_EPOCH: failed heartbeat for expired/superseded epoch {lease.epoch}."
            )

    run_sqlite_write(
        lifelint_db,
        _beat,
        operation="sqlite.lease_heartbeat",
        clock=clock,
        immediate=True,
    )
    return ExecutorLease(
        lock_key=lease.lock_key,
        owner_id=lease.owner_id,
        pid=lease.pid,
        epoch=lease.epoch,
        expires_at=expires_iso,
    )


def release_lease(lifelint_db: Path, lease: ExecutorLease) -> None:
    """Release the lease if still owned by this owner+epoch (epoch value is preserved)."""

    def _release(conn: sqlite3.Connection) -> None:
        conn.execute(
            "UPDATE executor_locks SET active = 0 "
            "WHERE lock_key = ? AND owner_id = ? AND epoch = ?",
            (lease.lock_key, lease.owner_id, lease.epoch),
        )

    run_sqlite_write(lifelint_db, _release, operation="sqlite.lease_release", immediate=True)


def has_live_lease(
    lifelint_db: Path,
    *,
    clock: Clock,
    lock_key: str = EXECUTOR_WRITE_LOCK_KEY,
) -> bool:
    """Return True iff an active unexpired lease exists for lock_key."""
    if not lifelint_db.exists():
        return False
    init_lifelint_db(lifelint_db)
    now_dt = clock.now_utc()
    with connect(lifelint_db) as conn:
        row = conn.execute(
            "SELECT active, expires_at FROM executor_locks WHERE lock_key = ?",
            (lock_key,),
        ).fetchone()
    if row is None or int(row["active"]) != 1:
        return False
    return parse_aware_utc(str(row["expires_at"])) > now_dt


def check_live_lease_in_tx(
    conn: sqlite3.Connection,
    *,
    clock: Clock,
    lock_key: str = EXECUTOR_WRITE_LOCK_KEY,
) -> bool:
    """Check inside an open BEGIN IMMEDIATE transaction whether a live lease is held."""
    row = conn.execute(
        "SELECT active, expires_at FROM executor_locks WHERE lock_key = ?",
        (lock_key,),
    ).fetchone()
    if row is None or int(row["active"]) != 1:
        return False
    return parse_aware_utc(str(row["expires_at"])) > clock.now_utc()
