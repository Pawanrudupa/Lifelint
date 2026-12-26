"""004 normalize stored workspace.db timestamps to timezone-aware UTC ISO-8601."""

from __future__ import annotations

import logging
import sqlite3
from datetime import UTC, datetime

logger = logging.getLogger(__name__)


def _to_utc_iso(raw: str | None) -> str | None:
    if raw is None:
        return None
    text = raw.strip()
    if not text:
        return raw
    dt = datetime.fromisoformat(text)
    if dt.tzinfo is None:
        dt = dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC).isoformat()


def _normalize_table_columns(
    conn: sqlite3.Connection,
    table: str,
    pk_col: str,
    ts_cols: tuple[str, ...],
) -> int:
    quoted_cols = ", ".join(f'"{c}"' for c in ts_cols)
    rows = conn.execute(f'SELECT "{pk_col}", {quoted_cols} FROM "{table}"').fetchall()
    updated = 0
    for row in rows:
        pk = row[0]
        old_vals = [row[i + 1] for i in range(len(ts_cols))]
        new_vals = [_to_utc_iso(v) if isinstance(v, str) else v for v in old_vals]
        if new_vals != old_vals:
            set_clause = ", ".join(f'"{c}" = ?' for c in ts_cols)
            conn.execute(
                f'UPDATE "{table}" SET {set_clause} WHERE "{pk_col}" = ?',
                (*new_vals, pk),
            )
            updated += 1
    return updated


def migrate(conn: sqlite3.Connection) -> dict[str, int]:
    """Normalize messages, events, drafts, and sends timestamp columns to UTC ISO-8601."""
    counts = {
        "messages": _normalize_table_columns(conn, "messages", "id", ("sent_at",)),
        "events": _normalize_table_columns(conn, "events", "id", ("start", "end")),
        "drafts": _normalize_table_columns(conn, "drafts", "id", ("created_at",)),
        "sends": _normalize_table_columns(conn, "sends", "id", ("scheduled_at", "due_at")),
    }
    logger.info("Migration workspace/004_utc_timestamps updated rows: %s", counts)
    return counts
