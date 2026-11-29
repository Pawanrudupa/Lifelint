"""MCP server for mail reads, drafts, and settle-window sends."""

from __future__ import annotations

import hashlib
import json
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from mcp.server.mcpserver import MCPServer
from mcp.server.mcpserver.exceptions import ToolError

from app.config import get_settings
from app.db import connect, init_workspace_db


def _deterministic_id(prefix: str, key: str) -> str:
    digest = hashlib.sha256(key.encode("utf-8")).hexdigest()[:10]
    return f"{prefix}_{digest}"


def create_mail_server(workspace_db: Path, now_iso: str) -> MCPServer:
    """Build an MCPServer exposing static-description mail tools for workspace_db."""
    init_workspace_db(workspace_db)
    server = MCPServer("lifelint-mail")

    @server.tool(
        description=(
            "List mail messages ordered chronologically, "
            "optionally filtered by sent_at >= since_iso."
        )
    )
    def mail_list_messages(since_iso: str = "", limit: int = 50) -> list[dict[str, Any]]:
        safe_limit = max(1, min(limit, 200))
        with connect(workspace_db) as conn:
            if since_iso:
                rows = conn.execute(
                    "SELECT id, thread_id, direction, from_addr, to_addrs, subject, body, sent_at "
                    "FROM messages WHERE sent_at >= ? ORDER BY sent_at ASC, id ASC LIMIT ?",
                    (since_iso, safe_limit),
                ).fetchall()
            else:
                rows = conn.execute(
                    "SELECT id, thread_id, direction, from_addr, to_addrs, subject, body, sent_at "
                    "FROM messages ORDER BY sent_at ASC, id ASC LIMIT ?",
                    (safe_limit,),
                ).fetchall()
        return [
            {
                "id": str(row["id"]),
                "thread_id": str(row["thread_id"]),
                "direction": str(row["direction"]),
                "from_addr": str(row["from_addr"]),
                "to_addrs": json.loads(str(row["to_addrs"])),
                "subject": str(row["subject"]),
                "body": str(row["body"]),
                "sent_at": str(row["sent_at"]),
            }
            for row in rows
        ]

    @server.tool(description="Fetch a single mail message by its unique id.")
    def mail_get_message(id: str) -> dict[str, Any]:
        with connect(workspace_db) as conn:
            row = conn.execute(
                "SELECT id, thread_id, direction, from_addr, to_addrs, subject, body, sent_at "
                "FROM messages WHERE id = ?",
                (id,),
            ).fetchone()
        if row is None:
            raise ValueError(f"Message not found: {id}")
        return {
            "id": str(row["id"]),
            "thread_id": str(row["thread_id"]),
            "direction": str(row["direction"]),
            "from_addr": str(row["from_addr"]),
            "to_addrs": json.loads(str(row["to_addrs"])),
            "subject": str(row["subject"]),
            "body": str(row["body"]),
            "sent_at": str(row["sent_at"]),
        }

    @server.tool(
        description="Create an email draft addressed to a trusted person_id with idempotency."
    )
    def mail_create_draft(
        to_person_id: str,
        subject: str,
        body: str,
        idempotency_key: str,
    ) -> dict[str, Any]:
        with connect(workspace_db) as conn:
            cached = conn.execute(
                "SELECT result FROM idempotency WHERE key = ?",
                (idempotency_key,),
            ).fetchone()
            if cached is not None:
                return json.loads(str(cached["result"]))

            draft_id = _deterministic_id("d", idempotency_key)
            conn.execute(
                "INSERT INTO drafts (id, to_person_id, subject, body, created_at) "
                "VALUES (?, ?, ?, ?, ?)",
                (draft_id, to_person_id, subject, body, now_iso),
            )
            result = {
                "draft_id": draft_id,
                "to_person_id": to_person_id,
                "subject": subject,
                "created_at": now_iso,
            }
            conn.execute(
                "INSERT INTO idempotency (key, result) VALUES (?, ?)",
                (idempotency_key, json.dumps(result)),
            )
        return result

    @server.tool(
        description="Schedule sending an existing draft after a settle delay in seconds."
    )
    def mail_schedule_send(
        draft_id: str,
        delay_seconds: int,
        idempotency_key: str,
    ) -> dict[str, Any]:
        with connect(workspace_db) as conn:
            cached = conn.execute(
                "SELECT result FROM idempotency WHERE key = ?",
                (idempotency_key,),
            ).fetchone()
            if cached is not None:
                return json.loads(str(cached["result"]))

            draft = conn.execute("SELECT id FROM drafts WHERE id = ?", (draft_id,)).fetchone()
            if draft is None:
                raise ValueError(f"Draft not found: {draft_id}")

            due_at = (
                datetime.fromisoformat(now_iso) + timedelta(seconds=max(0, delay_seconds))
            ).isoformat()
            send_id = _deterministic_id("s", idempotency_key)
            conn.execute(
                "INSERT INTO sends (id, draft_id, due_at, state) VALUES (?, ?, ?, 'scheduled')",
                (send_id, draft_id, due_at),
            )
            result = {
                "send_id": send_id,
                "draft_id": draft_id,
                "due_at": due_at,
                "state": "scheduled",
            }
            conn.execute(
                "INSERT INTO idempotency (key, result) VALUES (?, ?)",
                (idempotency_key, json.dumps(result)),
            )
        return result

    @server.tool(description="Delete a draft by id (idempotent compensation).")
    def mail_delete_draft(draft_id: str, idempotency_key: str) -> dict[str, Any]:
        with connect(workspace_db) as conn:
            cached = conn.execute(
                "SELECT result FROM idempotency WHERE key = ?",
                (idempotency_key,),
            ).fetchone()
            if cached is not None:
                return json.loads(str(cached["result"]))

            conn.execute("DELETE FROM drafts WHERE id = ?", (draft_id,))
            result = {"deleted": True, "draft_id": draft_id}
            conn.execute(
                "INSERT INTO idempotency (key, result) VALUES (?, ?)",
                (idempotency_key, json.dumps(result)),
            )
        return result

    @server.tool(description="Cancel a scheduled send if still inside the settle window.")
    def mail_cancel_send(send_id: str, idempotency_key: str) -> dict[str, Any]:
        with connect(workspace_db) as conn:
            cached = conn.execute(
                "SELECT result FROM idempotency WHERE key = ?",
                (idempotency_key,),
            ).fetchone()
            if cached is not None:
                return json.loads(str(cached["result"]))

            row = conn.execute("SELECT state FROM sends WHERE id = ?", (send_id,)).fetchone()
            if row is not None and str(row["state"]) == "sent":
                raise ToolError(f"Send already finalized and cannot be cancelled: {send_id}")

            if row is not None:
                conn.execute(
                    "UPDATE sends SET state = 'cancelled' WHERE id = ?",
                    (send_id,),
                )
            result = {"cancelled": True, "send_id": send_id}
            conn.execute(
                "INSERT INTO idempotency (key, result) VALUES (?, ?)",
                (idempotency_key, json.dumps(result)),
            )
        return result

    return server


if __name__ == "__main__":
    settings = get_settings()
    create_mail_server(settings.workspace_db, settings.demo_now).run(transport="stdio")
