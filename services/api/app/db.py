"""SQLite connection management, migrations, snapshots, online backup restore, and state hashing."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from pathlib import Path

from app.clock import Clock
from app.migrations import MigrationReport, migrate_database
from app.retry import is_sqlite_busy_error, retry_call

SQLITE_BUSY_TIMEOUT_MS = 5000


@contextmanager
def connect(db_path: Path, *, immediate: bool = False) -> Iterator[sqlite3.Connection]:
    """Open a configured SQLite connection with busy_timeout, row_factory, and guaranteed close.

    When ``immediate=True``, starts an explicit ``BEGIN IMMEDIATE`` transaction so
    read-then-write paths serialize cleanly across concurrent processes without deadlock.
    """
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(
        str(db_path),
        timeout=30.0,
        isolation_level=None if immediate else "DEFERRED",
    )
    conn.row_factory = sqlite3.Row
    conn.execute(f"PRAGMA busy_timeout = {SQLITE_BUSY_TIMEOUT_MS}")
    if immediate:
        conn.execute("BEGIN IMMEDIATE")
    try:
        yield conn
        if immediate:
            if conn.in_transaction:
                conn.execute("COMMIT")
        else:
            conn.commit()
    except Exception:
        if immediate:
            if conn.in_transaction:
                conn.execute("ROLLBACK")
        else:
            conn.rollback()
        raise
    finally:
        conn.close()


def run_sqlite_write[T](
    db_path: Path,
    fn: Callable[[sqlite3.Connection], T],
    *,
    operation: str = "sqlite.write",
    clock: Clock | None = None,
    sleeper: Callable[[float], None] | None = None,
    immediate: bool = True,
) -> T:
    """Execute a short SQLite write transaction with BEGIN IMMEDIATE, busy-timeout, and retry."""

    def _attempt() -> T:
        with connect(db_path, immediate=immediate) as conn:
            return fn(conn)

    return retry_call(
        _attempt,
        is_retryable=is_sqlite_busy_error,
        max_attempts=5,
        base_delay_s=0.05,
        max_delay_s=0.5,
        max_elapsed_s=3.0,
        clock=clock,
        sleeper=sleeper,
        operation=operation,
    )


def init_workspace_db(db_path: Path, *, clock: Clock | None = None) -> MigrationReport:
    """Ensure workspace.db is migrated to the latest version and checksums match."""
    return migrate_database(db_path, "workspace", clock=clock)


def init_lifelint_db(db_path: Path, *, clock: Clock | None = None) -> MigrationReport:
    """Ensure lifelint.db is migrated to the latest version and checksums match."""
    return migrate_database(db_path, "lifelint", clock=clock)


def get_graph_version(lifelint_db: Path) -> int:
    """Return the current persisted graph_version."""
    init_lifelint_db(lifelint_db)
    with connect(lifelint_db) as conn:
        row = conn.execute("SELECT graph_version FROM graph_state WHERE id = 1").fetchone()
        return int(row["graph_version"]) if row is not None else 0


def bump_graph_version(lifelint_db: Path) -> int:
    """Atomically increment and return the persisted graph_version."""
    init_lifelint_db(lifelint_db)

    def _bump(conn: sqlite3.Connection) -> int:
        conn.execute("UPDATE graph_state SET graph_version = graph_version + 1 WHERE id = 1")
        row = conn.execute("SELECT graph_version FROM graph_state WHERE id = 1").fetchone()
        return int(row["graph_version"]) if row is not None else 1

    return run_sqlite_write(lifelint_db, _bump, operation="sqlite.bump_graph_version")


def init_all_dbs(
    workspace_db: Path,
    lifelint_db: Path,
    *,
    clock: Clock | None = None,
) -> tuple[MigrationReport, MigrationReport]:
    """Verify and migrate both workspace.db and lifelint.db."""
    ws_report = init_workspace_db(workspace_db, clock=clock)
    ll_report = init_lifelint_db(lifelint_db, clock=clock)
    return ws_report, ll_report


def snapshot(src_db: Path, dst_backup: Path) -> Path:
    """Create an online consistent SQLite backup of src_db at dst_backup."""
    if not src_db.exists():
        raise FileNotFoundError(f"Source database not found: {src_db}")
    dst_backup.parent.mkdir(parents=True, exist_ok=True)
    if dst_backup.exists():
        dst_backup.unlink()

    src_conn = sqlite3.connect(str(src_db), timeout=30.0)
    dst_conn = sqlite3.connect(str(dst_backup), timeout=30.0)
    try:
        src_conn.backup(dst_conn)
        dst_conn.commit()
    finally:
        dst_conn.close()
        src_conn.close()
    return dst_backup


def restore(src_backup: Path, dst_db: Path) -> None:
    """Restore dst_db from src_backup using SQLite's online backup API."""
    if not src_backup.exists():
        raise FileNotFoundError(f"Backup database not found: {src_backup}")
    dst_db.parent.mkdir(parents=True, exist_ok=True)

    src_conn = sqlite3.connect(str(src_backup), timeout=30.0)
    dst_conn = sqlite3.connect(str(dst_db), timeout=30.0)
    try:
        src_conn.backup(dst_conn)
        dst_conn.commit()
    finally:
        dst_conn.close()
        src_conn.close()


def workspace_state_hash(workspace_db: Path) -> str:
    """Compute a deterministic hash over user-visible workspace state only.

    Includes: events, drafts, and active/scheduled sends (excluding cancelled sends).
    Excludes: idempotency, cancelled sends, schema_migrations, and audit tables.
    """
    init_workspace_db(workspace_db)
    with connect(workspace_db) as conn:
        events = [
            dict(row)
            for row in conn.execute(
                'SELECT id, title, start, "end", location, attendees, movable, kind, '
                "created_by, linked_fact_id FROM events ORDER BY id ASC"
            ).fetchall()
        ]
        drafts = [
            dict(row)
            for row in conn.execute(
                "SELECT id, to_person_id, subject, body, created_at FROM drafts ORDER BY id ASC"
            ).fetchall()
        ]
        active_sends = [
            dict(row)
            for row in conn.execute(
                "SELECT id, draft_id, due_at, state FROM sends "
                "WHERE state IN ('scheduled', 'sending', 'sent', 'uncertain') ORDER BY id ASC"
            ).fetchall()
        ]

    canonical = json.dumps(
        {
            "events": events,
            "drafts": drafts,
            "active_sends": active_sends,
        },
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=True,
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()
