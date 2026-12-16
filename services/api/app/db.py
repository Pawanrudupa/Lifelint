"""SQLite schema management, snapshots, SQLite backup API restore, and state hashing."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from collections.abc import Iterator
from contextlib import contextmanager
from pathlib import Path

WORKSPACE_SCHEMA = """
CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    thread_id TEXT,
    direction TEXT CHECK(direction IN ('in', 'out')),
    from_addr TEXT,
    to_addrs TEXT,
    subject TEXT,
    body TEXT,
    sent_at TEXT
);

CREATE TABLE IF NOT EXISTS events (
    id TEXT PRIMARY KEY,
    title TEXT,
    start TEXT,
    "end" TEXT,
    location TEXT,
    attendees TEXT,
    movable INTEGER DEFAULT 0,
    kind TEXT,
    created_by TEXT DEFAULT 'seed',
    linked_fact_id TEXT
);

CREATE TABLE IF NOT EXISTS drafts (
    id TEXT PRIMARY KEY,
    to_person_id TEXT,
    subject TEXT,
    body TEXT,
    created_at TEXT
);

CREATE TABLE IF NOT EXISTS sends (
    id TEXT PRIMARY KEY,
    draft_id TEXT,
    scheduled_at TEXT,
    due_at TEXT,
    state TEXT CHECK(state IN ('scheduled', 'sent', 'cancelled'))
);

CREATE TABLE IF NOT EXISTS idempotency (
    key TEXT PRIMARY KEY,
    result TEXT
);
"""

LIFELINT_SCHEMA = """
CREATE TABLE IF NOT EXISTS people (
    id TEXT PRIMARY KEY,
    name TEXT,
    email TEXT UNIQUE,
    trusted INTEGER,
    trust_source TEXT
);

CREATE TABLE IF NOT EXISTS facts (
    id TEXT PRIMARY KEY,
    kind TEXT,
    owner TEXT,
    counterparty_id TEXT,
    text TEXT,
    due_at TEXT,
    effort_min INTEGER,
    event_ref TEXT,
    new_start TEXT,
    amount_inr INTEGER,
    source_message_id TEXT,
    source_quote TEXT,
    confidence REAL,
    scan_id TEXT
);

CREATE TABLE IF NOT EXISTS edges (
    id INTEGER PRIMARY KEY,
    src_type TEXT,
    src_id TEXT,
    dst_type TEXT,
    dst_id TEXT,
    rel TEXT,
    valid_from TEXT,
    valid_to TEXT,
    meta TEXT,
    scan_id TEXT
);

CREATE TABLE IF NOT EXISTS scans (
    id TEXT PRIMARY KEY,
    started_at TEXT,
    finished_at TEXT,
    graph_version INTEGER
);

CREATE TABLE IF NOT EXISTS violations (
    id TEXT PRIMARY KEY,
    invariant TEXT,
    severity TEXT,
    title TEXT,
    explanation TEXT,
    evidence TEXT,
    entity_ids TEXT,
    due_at TEXT,
    status TEXT,
    scan_id TEXT
);

CREATE TABLE IF NOT EXISTS patches (
    id TEXT PRIMARY KEY,
    violation_ids TEXT,
    title TEXT,
    summary TEXT,
    status TEXT,
    graph_version INTEGER,
    verification TEXT,
    created_at TEXT,
    merged_at TEXT,
    reverted_at TEXT
);

CREATE TABLE IF NOT EXISTS patch_actions (
    id TEXT PRIMARY KEY,
    patch_id TEXT,
    seq INTEGER,
    tool TEXT,
    args TEXT,
    risk TEXT,
    rationale TEXT,
    compensation TEXT,
    policy TEXT,
    status TEXT,
    result TEXT
);

CREATE TABLE IF NOT EXISTS audit_log (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    ts TEXT,
    actor TEXT,
    event TEXT,
    payload TEXT,
    prev_hash TEXT,
    hash TEXT
);

CREATE TABLE IF NOT EXISTS graph_state (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    graph_version INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS settings (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    settings_version INTEGER NOT NULL DEFAULT 1,
    payload TEXT NOT NULL,
    updated_at TEXT NOT NULL
);
"""


@contextmanager
def connect(db_path: Path) -> Iterator[sqlite3.Connection]:
    """Open a configured SQLite connection with row_factory and guaranteed close."""
    db_path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(db_path), timeout=30.0)
    conn.row_factory = sqlite3.Row
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


_WORKSPACE_TABLES = frozenset({"messages", "events", "drafts", "sends", "idempotency"})
_LIFELINT_TABLES = frozenset(
    {
        "people",
        "facts",
        "edges",
        "scans",
        "violations",
        "patches",
        "patch_actions",
        "audit_log",
        "graph_state",
        "settings",
    }
)


def _workspace_schema_ready(db_path: Path) -> bool:
    if not db_path.exists():
        return False
    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=30.0)
    conn.row_factory = sqlite3.Row
    try:
        tables = {
            str(row["name"])
            for row in conn.execute(
                "SELECT name FROM sqlite_master WHERE type = 'table'"
            ).fetchall()
        }
        if not _WORKSPACE_TABLES.issubset(tables):
            return False
        event_cols = {
            str(row["name"]) for row in conn.execute("PRAGMA table_info(events)").fetchall()
        }
        if "linked_fact_id" not in event_cols:
            return False
        send_cols = {
            str(row["name"]) for row in conn.execute("PRAGMA table_info(sends)").fetchall()
        }
        return "scheduled_at" in send_cols
    except sqlite3.Error:
        return False
    finally:
        conn.close()


def _lifelint_schema_ready(db_path: Path) -> bool:
    if not db_path.exists():
        return False
    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=30.0)
    conn.row_factory = sqlite3.Row
    try:
        tables = {
            str(row["name"])
            for row in conn.execute(
                "SELECT name FROM sqlite_master WHERE type = 'table'"
            ).fetchall()
        }
        if not _LIFELINT_TABLES.issubset(tables):
            return False
        row = conn.execute("SELECT 1 FROM graph_state WHERE id = 1").fetchone()
        return row is not None
    except sqlite3.Error:
        return False
    finally:
        conn.close()


def init_workspace_db(db_path: Path) -> None:
    """Create workspace.db tables if they do not exist and apply light column migrations."""
    if _workspace_schema_ready(db_path):
        return
    with connect(db_path) as conn:
        conn.executescript(WORKSPACE_SCHEMA)
        cols = {str(row["name"]) for row in conn.execute("PRAGMA table_info(events)").fetchall()}
        if "linked_fact_id" not in cols:
            conn.execute("ALTER TABLE events ADD COLUMN linked_fact_id TEXT")
        send_cols = {
            str(row["name"]) for row in conn.execute("PRAGMA table_info(sends)").fetchall()
        }
        if "scheduled_at" not in send_cols:
            conn.execute("ALTER TABLE sends ADD COLUMN scheduled_at TEXT")


def init_lifelint_db(db_path: Path) -> None:
    """Create lifelint.db tables if they do not exist."""
    if _lifelint_schema_ready(db_path):
        return
    with connect(db_path) as conn:
        conn.executescript(LIFELINT_SCHEMA)
        conn.execute("INSERT OR IGNORE INTO graph_state (id, graph_version) VALUES (1, 0)")


def get_graph_version(lifelint_db: Path) -> int:
    """Return the current persisted graph_version."""
    init_lifelint_db(lifelint_db)
    with connect(lifelint_db) as conn:
        row = conn.execute("SELECT graph_version FROM graph_state WHERE id = 1").fetchone()
        return int(row["graph_version"]) if row is not None else 0


def bump_graph_version(lifelint_db: Path) -> int:
    """Atomically increment and return the persisted graph_version."""
    init_lifelint_db(lifelint_db)
    with connect(lifelint_db) as conn:
        conn.execute("UPDATE graph_state SET graph_version = graph_version + 1 WHERE id = 1")
        row = conn.execute("SELECT graph_version FROM graph_state WHERE id = 1").fetchone()
        return int(row["graph_version"]) if row is not None else 1


def init_all_dbs(workspace_db: Path, lifelint_db: Path) -> None:
    """Initialize schemas for both workspace.db and lifelint.db."""
    init_workspace_db(workspace_db)
    init_lifelint_db(lifelint_db)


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
    Excludes: idempotency, cancelled sends, and audit tables.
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
                "WHERE state IN ('scheduled', 'sent') ORDER BY id ASC"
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
