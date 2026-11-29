"""MCP server for calendar reads, event creation/moves, reminders, and deletions."""

from __future__ import annotations

import hashlib
import json
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from mcp.server.mcpserver import MCPServer

from app.config import get_settings
from app.db import connect, init_workspace_db


def _deterministic_id(prefix: str, key: str) -> str:
    digest = hashlib.sha256(key.encode("utf-8")).hexdigest()[:10]
    return f"{prefix}_{digest}"


def create_calendar_server(workspace_db: Path, now_iso: str) -> MCPServer:
    """Build an MCPServer exposing static-description calendar tools for workspace_db."""
    init_workspace_db(workspace_db)
    server = MCPServer("lifelint-calendar")

    @server.tool(
        description="List calendar events ordered by start time, optionally filtered by window."
    )
    def calendar_list_events(start_iso: str = "", end_iso: str = "") -> list[dict[str, Any]]:
        with connect(workspace_db) as conn:
            if start_iso and end_iso:
                rows = conn.execute(
                    'SELECT id, title, start, "end", location, attendees, movable, kind, '
                    "created_by, linked_fact_id FROM events "
                    'WHERE "end" >= ? AND start <= ? ORDER BY start ASC, id ASC',
                    (start_iso, end_iso),
                ).fetchall()
            elif start_iso:
                rows = conn.execute(
                    'SELECT id, title, start, "end", location, attendees, movable, kind, '
                    "created_by, linked_fact_id FROM events "
                    'WHERE "end" >= ? ORDER BY start ASC, id ASC',
                    (start_iso,),
                ).fetchall()
            else:
                rows = conn.execute(
                    'SELECT id, title, start, "end", location, attendees, movable, kind, '
                    "created_by, linked_fact_id FROM events ORDER BY start ASC, id ASC"
                ).fetchall()
        return [
            {
                "id": str(row["id"]),
                "title": str(row["title"]),
                "start": str(row["start"]),
                "end": str(row["end"]),
                "location": row["location"],
                "attendees": json.loads(str(row["attendees"] or "[]")),
                "movable": bool(row["movable"]),
                "kind": str(row["kind"]),
                "created_by": str(row["created_by"]),
                "linked_fact_id": row["linked_fact_id"],
            }
            for row in rows
        ]

    @server.tool(description="Create a calendar event with idempotency.")
    def calendar_create_event(
        title: str,
        start: str,
        end: str,
        kind: str,
        idempotency_key: str,
        location: str | None = None,
        linked_fact_id: str | None = None,
    ) -> dict[str, Any]:
        with connect(workspace_db) as conn:
            cached = conn.execute(
                "SELECT result FROM idempotency WHERE key = ?",
                (idempotency_key,),
            ).fetchone()
            if cached is not None:
                return json.loads(str(cached["result"]))

            event_id = _deterministic_id("ev", idempotency_key)
            conn.execute(
                'INSERT INTO events (id, title, start, "end", location, attendees, movable, '
                "kind, created_by, linked_fact_id) "
                "VALUES (?, ?, ?, ?, ?, '[]', 1, ?, 'lifelint', ?)",
                (event_id, title, start, end, location, kind, linked_fact_id),
            )
            result = {
                "event_id": event_id,
                "title": title,
                "start": start,
                "end": end,
                "kind": kind,
                "location": location,
                "linked_fact_id": linked_fact_id,
            }
            conn.execute(
                "INSERT INTO idempotency (key, result) VALUES (?, ?)",
                (idempotency_key, json.dumps(result)),
            )
        return result

    @server.tool(description="Move an existing calendar event to a new start/end window.")
    def calendar_move_event(
        event_id: str,
        start: str,
        end: str,
        idempotency_key: str,
    ) -> dict[str, Any]:
        with connect(workspace_db) as conn:
            cached = conn.execute(
                "SELECT result FROM idempotency WHERE key = ?",
                (idempotency_key,),
            ).fetchone()
            if cached is not None:
                return json.loads(str(cached["result"]))

            row = conn.execute(
                'SELECT start, "end" FROM events WHERE id = ?',
                (event_id,),
            ).fetchone()
            if row is None:
                raise ValueError(f"Event not found: {event_id}")

            prev_start = str(row["start"])
            prev_end = str(row["end"])
            conn.execute(
                'UPDATE events SET start = ?, "end" = ? WHERE id = ?',
                (start, end, event_id),
            )
            result = {
                "event_id": event_id,
                "start": start,
                "end": end,
                "previous_start": prev_start,
                "previous_end": prev_end,
            }
            conn.execute(
                "INSERT INTO idempotency (key, result) VALUES (?, ?)",
                (idempotency_key, json.dumps(result)),
            )
        return result

    @server.tool(description="Create a calendar reminder at a specified ISO8601 timestamp.")
    def calendar_create_reminder(
        title: str,
        at: str,
        idempotency_key: str,
        linked_fact_id: str | None = None,
    ) -> dict[str, Any]:
        with connect(workspace_db) as conn:
            cached = conn.execute(
                "SELECT result FROM idempotency WHERE key = ?",
                (idempotency_key,),
            ).fetchone()
            if cached is not None:
                return json.loads(str(cached["result"]))

            event_id = _deterministic_id("rem", idempotency_key)
            end_iso = (datetime.fromisoformat(at) + timedelta(minutes=15)).isoformat()
            conn.execute(
                'INSERT INTO events (id, title, start, "end", location, attendees, movable, '
                "kind, created_by, linked_fact_id) "
                "VALUES (?, ?, ?, ?, NULL, '[]', 1, 'reminder', 'lifelint', ?)",
                (event_id, title, at, end_iso, linked_fact_id),
            )
            result = {
                "event_id": event_id,
                "title": title,
                "at": at,
                "start": at,
                "end": end_iso,
                "kind": "reminder",
                "linked_fact_id": linked_fact_id,
            }
            conn.execute(
                "INSERT INTO idempotency (key, result) VALUES (?, ?)",
                (idempotency_key, json.dumps(result)),
            )
        return result

    @server.tool(description="Delete a calendar event or reminder by id (idempotent compensation).")
    def calendar_delete_event(event_id: str, idempotency_key: str) -> dict[str, Any]:
        with connect(workspace_db) as conn:
            cached = conn.execute(
                "SELECT result FROM idempotency WHERE key = ?",
                (idempotency_key,),
            ).fetchone()
            if cached is not None:
                return json.loads(str(cached["result"]))

            conn.execute("DELETE FROM events WHERE id = ?", (event_id,))
            result = {"deleted": True, "event_id": event_id}
            conn.execute(
                "INSERT INTO idempotency (key, result) VALUES (?, ?)",
                (idempotency_key, json.dumps(result)),
            )
        return result

    return server


if __name__ == "__main__":
    settings = get_settings()
    create_calendar_server(settings.workspace_db, settings.demo_now).run(transport="stdio")
