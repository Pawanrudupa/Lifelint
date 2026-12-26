"""003 move sends.scheduled_at out of inline creation (idempotent for v0.1.0 DBs)."""

from __future__ import annotations

import sqlite3


def migrate(conn: sqlite3.Connection) -> dict[str, int]:
    """Ensure sends.scheduled_at exists without failing on legacy v0.1.0 databases."""
    cols = {str(row[1]) for row in conn.execute("PRAGMA table_info(sends)").fetchall()}
    if "scheduled_at" not in cols:
        conn.execute("ALTER TABLE sends ADD COLUMN scheduled_at TEXT")
        return {"sends_columns_added": 1}
    return {"sends_columns_added": 0}
