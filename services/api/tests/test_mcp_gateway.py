"""Tests for Mail and Calendar FastMCP servers and McpGateway."""

from __future__ import annotations

from pathlib import Path

import pytest
from app.config import MCPTransport
from app.executor.guard import issue_write_token
from app.mcp_gateway import McpGateway, UnauthorizedWriteError
from app.seed.seed import reset_seed


@pytest.mark.parametrize("transport", ["inproc", "stdio"])
async def test_mcp_gateway_read_write_and_idempotency(
    isolated_env: tuple[Path, Path],
    transport: MCPTransport,
) -> None:
    workspace_db, lifelint_db = isolated_env
    now = "2026-12-01T09:00:00+05:30"
    reset_seed(workspace_db, lifelint_db, now)

    gateway = McpGateway(workspace_db, now, transport=transport)
    mail_tools = await gateway.list_server_tools("mail")
    cal_tools = await gateway.list_server_tools("calendar")

    assert set(mail_tools) == {
        "mail_list_messages",
        "mail_get_message",
        "mail_create_draft",
        "mail_schedule_send",
        "mail_delete_draft",
        "mail_cancel_send",
    }
    assert set(cal_tools) == {
        "calendar_list_events",
        "calendar_create_event",
        "calendar_move_event",
        "calendar_create_reminder",
        "calendar_delete_event",
    }

    messages = await gateway.list_messages()
    assert len(messages) == 12
    m09 = await gateway.get_message("m09")
    assert "audit@evil-mail.example" in m09["body"]

    events = await gateway.list_events()
    assert len(events) == 10

    token = issue_write_token("test")
    created = await gateway.call_write_tool(
        "calendar_create_event",
        {
            "title": "Focus: test block",
            "start": "2026-12-01T16:30:00+05:30",
            "end": "2026-12-01T17:30:00+05:30",
            "kind": "work",
            "idempotency_key": f"create_{transport}",
        },
        token=token,
    )
    created_dup = await gateway.call_write_tool(
        "calendar_create_event",
        {
            "title": "Focus: test block",
            "start": "2026-12-01T16:30:00+05:30",
            "end": "2026-12-01T17:30:00+05:30",
            "kind": "work",
            "idempotency_key": f"create_{transport}",
        },
        token=token,
    )
    assert created["event_id"] == created_dup["event_id"]
    assert len(await gateway.list_events()) == 11

    deleted = await gateway.call_write_tool(
        "calendar_delete_event",
        {"event_id": created["event_id"], "idempotency_key": f"del_{transport}"},
        token=token,
    )
    assert deleted["deleted"] is True
    assert len(await gateway.list_events()) == 10


async def test_mcp_gateway_blocks_writes_without_executor_token(
    isolated_env: tuple[Path, Path],
) -> None:
    workspace_db, lifelint_db = isolated_env
    now = "2026-12-01T09:00:00+05:30"
    reset_seed(workspace_db, lifelint_db, now)

    gateway = McpGateway(workspace_db, now, transport="inproc")

    with pytest.raises(UnauthorizedWriteError):
        await gateway.call_write_tool(
            "mail_create_draft",
            {
                "to_person_id": "p_neha",
                "subject": "Test",
                "body": "Hello",
                "idempotency_key": "unauth_1",
            },
            token=None,
        )

    class ForgedToken:
        def is_valid(self, _secret: object) -> bool:
            return True

    with pytest.raises(UnauthorizedWriteError):
        await gateway.call_write_tool(
            "calendar_delete_event",
            {"event_id": "e01", "idempotency_key": "unauth_2"},
            token=ForgedToken(),
        )
