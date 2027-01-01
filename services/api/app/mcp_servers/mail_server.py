"""MCP server for mail reads, drafts, and settle-window sends."""

from __future__ import annotations

import hashlib
import json
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from mcp.server.mcpserver import MCPServer
from mcp.server.mcpserver.exceptions import ToolError

from app.clock import Clock, get_scenario_clock, get_system_clock, parse_aware_utc, to_utc_iso
from app.config import get_settings
from app.db import connect, init_workspace_db
from app.executor.hooks import maybe_delay_mcp_write, validate_test_hooks_startup
from app.executor.idempotency import check_workspace_fence_in_tx
from app.executor.leases import StaleLeaseError

_MESSAGE_SELECT = (
    "SELECT id, thread_id, direction, from_addr, to_addrs, subject, body, sent_at, "
    "provider_id, labels, message_id_header, in_reply_to, list_unsubscribe, "
    "snippet, body_text FROM messages"
)


def _deterministic_id(prefix: str, key: str) -> str:
    digest = hashlib.sha256(key.encode("utf-8")).hexdigest()[:10]
    return f"{prefix}_{digest}"


def _row_to_message_dict(row: Any) -> dict[str, Any]:
    return {
        "id": str(row["id"]),
        "thread_id": str(row["thread_id"]),
        "direction": str(row["direction"]),
        "from_addr": str(row["from_addr"]),
        "to_addrs": json.loads(str(row["to_addrs"])),
        "subject": str(row["subject"]),
        "body": str(row["body"]),
        "sent_at": str(row["sent_at"]),
        "provider_id": row["provider_id"],
        "labels": json.loads(str(row["labels"] or "[]")),
        "message_id_header": row["message_id_header"],
        "in_reply_to": row["in_reply_to"],
        "list_unsubscribe": row["list_unsubscribe"],
        "snippet": row["snippet"],
        "body_text": row["body_text"],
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


def create_mail_server(
    workspace_db: Path,
    now_iso: str,
    settle_clock: Clock | None = None,
) -> MCPServer:
    """Build an MCPServer exposing static-description mail tools for workspace_db."""
    init_workspace_db(workspace_db)
    draft_now_utc = to_utc_iso(now_iso)
    server = MCPServer("lifelint-mail")

    def _app_mode() -> str:
        return get_settings().app_mode

    def _current_settle_utc() -> datetime:
        active_clock = settle_clock if settle_clock is not None else get_system_clock()
        return active_clock.now_utc()

    @server.tool(
        description=(
            "List mail messages ordered chronologically, "
            "optionally filtered by sent_at >= since_iso."
        )
    )
    def mail_list_messages(since_iso: str = "", limit: int = 50) -> list[dict[str, Any]]:
        safe_limit = max(1, min(limit, 200))
        norm_since = to_utc_iso(since_iso) if since_iso else ""
        with connect(workspace_db) as conn:
            if norm_since:
                rows = conn.execute(
                    f"{_MESSAGE_SELECT} WHERE sent_at >= ? ORDER BY sent_at ASC, id ASC LIMIT ?",
                    (norm_since, safe_limit),
                ).fetchall()
            else:
                rows = conn.execute(
                    f"{_MESSAGE_SELECT} ORDER BY sent_at ASC, id ASC LIMIT ?",
                    (safe_limit,),
                ).fetchall()
        return [_row_to_message_dict(row) for row in rows]

    @server.tool(description="Fetch a single mail message by its unique id.")
    def mail_get_message(id: str) -> dict[str, Any]:
        with connect(workspace_db) as conn:
            row = conn.execute(
                f"{_MESSAGE_SELECT} WHERE id = ?",
                (id,),
            ).fetchone()
        if row is None:
            raise ValueError(f"Message not found: {id}")
        return _row_to_message_dict(row)

    @server.tool(
        description="Create an email draft addressed to a trusted person_id with idempotency."
    )
    def mail_create_draft(
        to_person_id: str,
        subject: str,
        body: str,
        idempotency_key: str,
        lease_epoch: int | None = None,
    ) -> dict[str, Any]:
        maybe_delay_mcp_write(idempotency_key, app_mode=_app_mode())
        with connect(workspace_db, immediate=True) as conn:
            cached = _check_fence_and_idempotency(conn, idempotency_key, lease_epoch)
            if cached is not None:
                return cached

            draft_id = _deterministic_id("d", idempotency_key)
            conn.execute(
                "INSERT INTO drafts (id, to_person_id, subject, body, created_at) "
                "VALUES (?, ?, ?, ?, ?)",
                (draft_id, to_person_id, subject, body, draft_now_utc),
            )
            result = {
                "draft_id": draft_id,
                "to_person_id": to_person_id,
                "subject": subject,
                "created_at": draft_now_utc,
            }
            conn.execute(
                "INSERT INTO idempotency (key, result, status) VALUES (?, ?, 'committed')",
                (idempotency_key, json.dumps(result)),
            )
        return result

    @server.tool(description="Schedule sending an existing draft after a settle delay in seconds.")
    def mail_schedule_send(
        draft_id: str,
        delay_seconds: int,
        idempotency_key: str,
        lease_epoch: int | None = None,
    ) -> dict[str, Any]:
        maybe_delay_mcp_write(idempotency_key, app_mode=_app_mode())
        with connect(workspace_db, immediate=True) as conn:
            cached = _check_fence_and_idempotency(conn, idempotency_key, lease_epoch)
            if cached is not None:
                return cached

            draft = conn.execute("SELECT id FROM drafts WHERE id = ?", (draft_id,)).fetchone()
            if draft is None:
                raise ValueError(f"Draft not found: {draft_id}")

            scheduled_dt = _current_settle_utc()
            scheduled_at = scheduled_dt.isoformat()
            due_at = (scheduled_dt + timedelta(seconds=max(0, delay_seconds))).isoformat()
            send_id = _deterministic_id("s", idempotency_key)
            conn.execute(
                "INSERT INTO sends (id, draft_id, scheduled_at, due_at, state) "
                "VALUES (?, ?, ?, ?, 'scheduled')",
                (send_id, draft_id, scheduled_at, due_at),
            )
            result = {
                "send_id": send_id,
                "draft_id": draft_id,
                "scheduled_at": scheduled_at,
                "due_at": due_at,
                "state": "scheduled",
            }
            conn.execute(
                "INSERT INTO idempotency (key, result, status) VALUES (?, ?, 'committed')",
                (idempotency_key, json.dumps(result)),
            )
        return result

    @server.tool(description="Delete a draft by id (idempotent compensation).")
    def mail_delete_draft(
        draft_id: str,
        idempotency_key: str,
        lease_epoch: int | None = None,
    ) -> dict[str, Any]:
        maybe_delay_mcp_write(idempotency_key, app_mode=_app_mode())
        with connect(workspace_db, immediate=True) as conn:
            cached = _check_fence_and_idempotency(conn, idempotency_key, lease_epoch)
            if cached is not None:
                return cached

            conn.execute("DELETE FROM drafts WHERE id = ?", (draft_id,))
            result = {"deleted": True, "draft_id": draft_id}
            conn.execute(
                "INSERT INTO idempotency (key, result, status) VALUES (?, ?, 'committed')",
                (idempotency_key, json.dumps(result)),
            )
        return result

    @server.tool(description="Cancel a scheduled send if still inside the settle window.")
    def mail_cancel_send(
        send_id: str,
        idempotency_key: str,
        lease_epoch: int | None = None,
    ) -> dict[str, Any]:
        maybe_delay_mcp_write(idempotency_key, app_mode=_app_mode())
        with connect(workspace_db, immediate=True) as conn:
            cached = _check_fence_and_idempotency(conn, idempotency_key, lease_epoch)
            if cached is not None:
                return cached

            was_expired = False
            row = conn.execute(
                "SELECT state, due_at FROM sends WHERE id = ?",
                (send_id,),
            ).fetchone()
            if row is not None:
                state = str(row["state"])
                if state == "sent":
                    raise ToolError(f"Send already finalized and cannot be cancelled: {send_id}")
                if state == "sending":
                    raise ToolError(
                        f"SEND_IN_PROGRESS: Send is currently being sent and cannot be cancelled: "
                        f"{send_id}"
                    )
                if state == "uncertain":
                    raise ToolError(
                        "SEND_UNCERTAIN: Send status is uncertain and cannot be cancelled: "
                        f"{send_id}"
                    )
                if state == "expired":
                    was_expired = True
                elif state == "scheduled" and row["due_at"] is not None:
                    now_dt = _current_settle_utc()
                    due_dt = parse_aware_utc(str(row["due_at"]))
                    if due_dt <= now_dt:
                        raise ToolError(
                            f"Settle window has closed and send cannot be cancelled: {send_id}"
                        )
                if state == "scheduled":
                    cur = conn.execute(
                        "UPDATE sends SET state = 'cancelled' WHERE id = ? AND state = 'scheduled'",
                        (send_id,),
                    )
                    if cur.rowcount == 0:
                        raise ToolError(
                            f"Send already finalized and cannot be cancelled: {send_id}"
                        )
            result: dict[str, Any] = {"cancelled": True, "send_id": send_id}
            if was_expired:
                result["was_expired"] = True
            conn.execute(
                "INSERT INTO idempotency (key, result, status) VALUES (?, ?, 'committed')",
                (idempotency_key, json.dumps(result)),
            )
        return result

    return server


if __name__ == "__main__":
    settings = get_settings()
    validate_test_hooks_startup(settings.app_mode)
    create_mail_server(settings.workspace_db, get_scenario_clock(settings).now_utc_iso()).run(
        transport="stdio"
    )
