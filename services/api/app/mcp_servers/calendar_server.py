"""MCP server for calendar reads, event creation/moves, reminders, and deletions."""

from __future__ import annotations

import hashlib
import json
from datetime import timedelta
from pathlib import Path
from typing import Any

from mcp.server.mcpserver import MCPServer
from mcp.server.mcpserver.exceptions import ToolError

from app.clock import get_scenario_clock, parse_aware_utc, to_utc_iso
from app.config import get_settings
from app.db import connect, init_workspace_db
from app.executor.hooks import maybe_delay_mcp_write, validate_test_hooks_startup
from app.executor.idempotency import check_workspace_fence_in_tx
from app.executor.leases import StaleLeaseError

_EVENT_SELECT = (
    'SELECT id, title, start, "end", location, attendees, movable, kind, '
    "created_by, linked_fact_id, calendar_id, status, transparency, all_day, "
    "series_id, organizer, attendee_responses, etag FROM events"
)


def _deterministic_id(prefix: str, key: str) -> str:
    digest = hashlib.sha256(key.encode("utf-8")).hexdigest()[:10]
    return f"{prefix}_{digest}"


def _row_to_event_dict(row: Any) -> dict[str, Any]:
    return {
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
        "calendar_id": str(row["calendar_id"] or "primary"),
        "status": str(row["status"] or "confirmed"),
        "transparency": str(row["transparency"] or "opaque"),
        "all_day": bool(row["all_day"]),
        "series_id": row["series_id"],
        "organizer": row["organizer"],
        "attendee_responses": json.loads(str(row["attendee_responses"] or "{}")),
        "etag": row["etag"],
    }


def _check_fence_and_idempotency(
    conn: Any,
    idempotency_key: str,
    lease_epoch: int | None,
) -> dict[str, Any] | None:
    try:
        check_workspace_fence_in_tx(conn, lease_epoch)
    except StaleLeaseError as exc:
        raise ToolError(str(exc)) from exc
    cached = conn.execute(
        "SELECT status, result FROM idempotency WHERE key = ?",
        (idempotency_key,),
    ).fetchone()
    if cached is None:
        return None
    if str(cached["status"]) == "aborted":
        raise ToolError(f"IDEMPOTENCY_ABORTED: key {idempotency_key} was tombstoned by recovery.")
    raw_res = cached["result"]
    if raw_res is None:
        raise ToolError(f"IDEMPOTENCY_ABORTED: key {idempotency_key} has no committed result.")
    return json.loads(str(raw_res))


def create_calendar_server(workspace_db: Path, now_iso: str) -> MCPServer:
    """Build an MCPServer exposing static-description calendar tools for workspace_db."""
    init_workspace_db(workspace_db)
    server = MCPServer("lifelint-calendar")

    def _app_mode() -> str:
        return get_settings().app_mode

    @server.tool(
        description="List calendar events ordered by start time, optionally filtered by window."
    )
    def calendar_list_events(start_iso: str = "", end_iso: str = "") -> list[dict[str, Any]]:
        norm_start = to_utc_iso(start_iso) if start_iso else ""
        norm_end = to_utc_iso(end_iso) if end_iso else ""
        with connect(workspace_db) as conn:
            if norm_start and norm_end:
                rows = conn.execute(
                    f'{_EVENT_SELECT} WHERE "end" >= ? AND start <= ? ORDER BY start ASC, id ASC',
                    (norm_start, norm_end),
                ).fetchall()
            elif norm_start:
                rows = conn.execute(
                    f'{_EVENT_SELECT} WHERE "end" >= ? ORDER BY start ASC, id ASC',
                    (norm_start,),
                ).fetchall()
            else:
                rows = conn.execute(f"{_EVENT_SELECT} ORDER BY start ASC, id ASC").fetchall()
        return [_row_to_event_dict(row) for row in rows]

    @server.tool(description="Create a calendar event with idempotency.")
    def calendar_create_event(
        title: str,
        start: str,
        end: str,
        kind: str,
        idempotency_key: str,
        location: str | None = None,
        linked_fact_id: str | None = None,
        lease_epoch: int | None = None,
    ) -> dict[str, Any]:
        start_utc = to_utc_iso(start)
        end_utc = to_utc_iso(end)
        maybe_delay_mcp_write(idempotency_key, app_mode=_app_mode())
        with connect(workspace_db, immediate=True) as conn:
            cached = _check_fence_and_idempotency(conn, idempotency_key, lease_epoch)
            if cached is not None:
                return cached

            event_id = _deterministic_id("ev", idempotency_key)
            conn.execute(
                'INSERT INTO events (id, title, start, "end", location, attendees, movable, '
                "kind, created_by, linked_fact_id) "
                "VALUES (?, ?, ?, ?, ?, '[]', 1, ?, 'lifelint', ?)",
                (event_id, title, start_utc, end_utc, location, kind, linked_fact_id),
            )
            result = {
                "event_id": event_id,
                "title": title,
                "start": start_utc,
                "end": end_utc,
                "kind": kind,
                "location": location,
                "linked_fact_id": linked_fact_id,
            }
            conn.execute(
                "INSERT INTO idempotency (key, result, status) VALUES (?, ?, 'committed')",
                (idempotency_key, json.dumps(result)),
            )
        return result

    @server.tool(description="Move an existing calendar event to a new start/end window.")
    def calendar_move_event(
        event_id: str,
        start: str,
        end: str,
        idempotency_key: str,
        expected_start: str | None = None,
        expected_end: str | None = None,
        lease_epoch: int | None = None,
    ) -> dict[str, Any]:
        start_utc = to_utc_iso(start)
        end_utc = to_utc_iso(end)
        maybe_delay_mcp_write(idempotency_key, app_mode=_app_mode())
        with connect(workspace_db, immediate=True) as conn:
            cached = _check_fence_and_idempotency(conn, idempotency_key, lease_epoch)
            if cached is not None:
                return cached

            row = conn.execute(
                'SELECT start, "end" FROM events WHERE id = ?',
                (event_id,),
            ).fetchone()
            if row is None:
                raise ValueError(f"Event not found: {event_id}")

            prev_start = to_utc_iso(str(row["start"]))
            prev_end = to_utc_iso(str(row["end"]))
            if expected_start is not None and prev_start != to_utc_iso(expected_start):
                raise ToolError(
                    f"EVENT_MODIFIED: Event {event_id} changed since this fix moved it; "
                    "refusing to overwrite."
                )
            if expected_end is not None and prev_end != to_utc_iso(expected_end):
                raise ToolError(
                    f"EVENT_MODIFIED: Event {event_id} changed since this fix moved it; "
                    "refusing to overwrite."
                )

            conn.execute(
                'UPDATE events SET start = ?, "end" = ? WHERE id = ?',
                (start_utc, end_utc, event_id),
            )
            result = {
                "event_id": event_id,
                "start": start_utc,
                "end": end_utc,
                "previous_start": prev_start,
                "previous_end": prev_end,
            }
            conn.execute(
                "INSERT INTO idempotency (key, result, status) VALUES (?, ?, 'committed')",
                (idempotency_key, json.dumps(result)),
            )
        return result

    @server.tool(description="Create a calendar reminder at a specified ISO8601 timestamp.")
    def calendar_create_reminder(
        title: str,
        at: str,
        idempotency_key: str,
        linked_fact_id: str | None = None,
        lease_epoch: int | None = None,
    ) -> dict[str, Any]:
        at_dt = parse_aware_utc(at)
        at_utc = at_dt.isoformat()
        end_utc = (at_dt + timedelta(minutes=15)).isoformat()
        maybe_delay_mcp_write(idempotency_key, app_mode=_app_mode())
        with connect(workspace_db, immediate=True) as conn:
            cached = _check_fence_and_idempotency(conn, idempotency_key, lease_epoch)
            if cached is not None:
                return cached

            event_id = _deterministic_id("rem", idempotency_key)
            conn.execute(
                'INSERT INTO events (id, title, start, "end", location, attendees, movable, '
                "kind, created_by, linked_fact_id) "
                "VALUES (?, ?, ?, ?, NULL, '[]', 1, 'reminder', 'lifelint', ?)",
                (event_id, title, at_utc, end_utc, linked_fact_id),
            )
            result = {
                "event_id": event_id,
                "title": title,
                "at": at_utc,
                "start": at_utc,
                "end": end_utc,
                "kind": "reminder",
                "linked_fact_id": linked_fact_id,
            }
            conn.execute(
                "INSERT INTO idempotency (key, result, status) VALUES (?, ?, 'committed')",
                (idempotency_key, json.dumps(result)),
            )
        return result

    @server.tool(description="Delete a calendar event or reminder by id (idempotent compensation).")
    def calendar_delete_event(
        event_id: str,
        idempotency_key: str,
        lease_epoch: int | None = None,
    ) -> dict[str, Any]:
        maybe_delay_mcp_write(idempotency_key, app_mode=_app_mode())
        with connect(workspace_db, immediate=True) as conn:
            cached = _check_fence_and_idempotency(conn, idempotency_key, lease_epoch)
            if cached is not None:
                return cached

            conn.execute("DELETE FROM events WHERE id = ?", (event_id,))
            result = {"deleted": True, "event_id": event_id}
            conn.execute(
                "INSERT INTO idempotency (key, result, status) VALUES (?, ?, 'committed')",
                (idempotency_key, json.dumps(result)),
            )
        return result

    return server


if __name__ == "__main__":
    settings = get_settings()
    validate_test_hooks_startup(settings.app_mode)
    create_calendar_server(settings.workspace_db, get_scenario_clock(settings).now_utc_iso()).run(
        transport="stdio"
    )
