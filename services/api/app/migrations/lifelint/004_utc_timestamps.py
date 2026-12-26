"""004 normalize stored lifelint.db timestamps to UTC ISO-8601 (never touching audit_log)."""

from __future__ import annotations

import json
import logging
import sqlite3
from datetime import UTC, datetime
from typing import Any

logger = logging.getLogger(__name__)

_ACTION_JSON_TS_KEYS = frozenset({"start", "end", "at", "created_at", "scheduled_at", "due_at"})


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


def _normalize_json_timestamps(obj: Any) -> Any:
    if isinstance(obj, dict):
        out: dict[str, Any] = {}
        for k, v in obj.items():
            if k in _ACTION_JSON_TS_KEYS and isinstance(v, str) and v.strip():
                try:
                    out[k] = _to_utc_iso(v)
                except ValueError:
                    out[k] = v
            else:
                out[k] = _normalize_json_timestamps(v)
        return out
    if isinstance(obj, list):
        return [_normalize_json_timestamps(item) for item in obj]
    return obj


def _normalize_patch_actions(conn: sqlite3.Connection) -> int:
    rows = conn.execute("SELECT id, args, compensation, result FROM patch_actions").fetchall()
    updated = 0
    for row in rows:
        action_id = row[0]
        changed = False
        new_cols: list[str | None] = []
        for raw_json in (row[1], row[2], row[3]):
            if not isinstance(raw_json, str) or not raw_json.strip():
                new_cols.append(raw_json)
                continue
            parsed = json.loads(raw_json)
            normalized = _normalize_json_timestamps(parsed)
            if normalized != parsed:
                changed = True
                new_cols.append(json.dumps(normalized))
            else:
                new_cols.append(raw_json)
        if changed:
            conn.execute(
                "UPDATE patch_actions SET args = ?, compensation = ?, result = ? WHERE id = ?",
                (new_cols[0], new_cols[1], new_cols[2], action_id),
            )
            updated += 1
    return updated


def migrate(conn: sqlite3.Connection) -> dict[str, int]:
    """Normalize all non-audit lifelint.db timestamps to UTC ISO-8601.

    audit_log rows and payloads are intentionally NEVER modified so the SHA-256
    hash chain remains intact.
    """
    counts = {
        "facts": _normalize_table_columns(conn, "facts", "id", ("due_at", "new_start")),
        "edges": _normalize_table_columns(conn, "edges", "id", ("valid_from", "valid_to")),
        "scans": _normalize_table_columns(conn, "scans", "id", ("started_at", "finished_at")),
        "violations": _normalize_table_columns(conn, "violations", "id", ("due_at",)),
        "patches": _normalize_table_columns(
            conn, "patches", "id", ("created_at", "merged_at", "reverted_at")
        ),
        "patch_actions": _normalize_patch_actions(conn),
        "settings": _normalize_table_columns(conn, "settings", "id", ("updated_at",)),
    }
    logger.info("Migration lifelint/004_utc_timestamps updated rows: %s", counts)
    return counts
