"""Single MCP gateway client for mail and calendar MCP servers.

Supports:
- inproc: MCP SDK InMemoryTransport (real MCP JSON-RPC protocol over memory streams)
- stdio: MCP subprocess servers spawned via sys.executable

Reads are open. Writes require an authentic ExecutorWriteToken minted exclusively
inside app.executor.
"""

from __future__ import annotations

import json
import logging
import os
import sys
from pathlib import Path
from typing import Any

from mcp.client.client import Client
from mcp.client.stdio import StdioServerParameters, get_default_environment
from mcp_types import CallToolResult, TextContent

from app.clock import FIXED_UTC_NOW_ENV, Clock, SystemClock
from app.config import API_ROOT, MCPTransport
from app.executor.guard import verify_write_token
from app.mcp_servers.calendar_server import create_calendar_server
from app.mcp_servers.mail_server import create_mail_server

logger = logging.getLogger(__name__)

MAIL_TOOLS = frozenset(
    {
        "mail_list_messages",
        "mail_get_message",
        "mail_create_draft",
        "mail_schedule_send",
        "mail_delete_draft",
        "mail_cancel_send",
    }
)
CALENDAR_TOOLS = frozenset(
    {
        "calendar_list_events",
        "calendar_create_event",
        "calendar_move_event",
        "calendar_create_reminder",
        "calendar_delete_event",
    }
)
READ_TOOLS = frozenset({"mail_list_messages", "mail_get_message", "calendar_list_events"})
WRITE_TOOLS = frozenset(
    {
        "mail_create_draft",
        "mail_schedule_send",
        "mail_delete_draft",
        "mail_cancel_send",
        "calendar_create_event",
        "calendar_move_event",
        "calendar_create_reminder",
        "calendar_delete_event",
    }
)


class UnauthorizedWriteError(PermissionError):
    """Raised when a caller attempts an MCP write without an executor guard token."""


class McpToolError(RuntimeError):
    """Raised when an MCP server returns an error result for a tool call."""


def _decode_tool_result(result: CallToolResult) -> Any:
    if result.is_error:
        texts = [item.text for item in result.content if isinstance(item, TextContent)]
        raise McpToolError("; ".join(texts) or "MCP tool execution failed")

    structured = getattr(result, "structured_content", None)
    if structured is not None:
        if isinstance(structured, dict) and set(structured.keys()) == {"result"}:
            return structured["result"]
        return structured

    texts = [item.text for item in result.content if isinstance(item, TextContent)]
    if not texts:
        return None
    if len(texts) == 1:
        try:
            return json.loads(texts[0])
        except json.JSONDecodeError:
            return texts[0]
    return [json.loads(t) for t in texts]


class McpGateway:
    """Only MCP client in Lifelint; enforces transport parity and executor write guard."""

    def __init__(
        self,
        workspace_db: Path,
        now_iso: str,
        transport: MCPTransport = "inproc",
        settle_clock: Clock | None = None,
    ) -> None:
        self._workspace_db = workspace_db
        self._now_iso = now_iso
        self._transport = transport
        self._settle_clock = settle_clock

    def _server_target(self, server_kind: str) -> Any:
        if self._transport == "inproc":
            if server_kind == "mail":
                return create_mail_server(
                    self._workspace_db,
                    self._now_iso,
                    settle_clock=self._settle_clock,
                )
            if server_kind == "calendar":
                return create_calendar_server(self._workspace_db, self._now_iso)
            raise ValueError(f"Unknown MCP server kind: {server_kind}")

        module = (
            "app.mcp_servers.mail_server"
            if server_kind == "mail"
            else "app.mcp_servers.calendar_server"
        )
        env = get_default_environment()
        env["WORKSPACE_DB"] = str(self._workspace_db)
        env["SANDBOX_NOW"] = self._now_iso
        env.pop("DEMO_NOW", None)
        env["PYTHONUNBUFFERED"] = "1"
        env["PYTHONPATH"] = str(API_ROOT)
        for hook_key in (
            "LIFELINT_MODE",
            "LIFELINT_TEST_HOOKS",
            "LIFELINT_MCP_WRITE_DELAY_KEY",
            "LIFELINT_MCP_WRITE_DELAY_MS",
        ):
            hook_val = os.environ.get(hook_key, "").strip()
            if hook_val:
                env[hook_key] = hook_val
            else:
                env.pop(hook_key, None)
        if self._settle_clock is not None and not isinstance(self._settle_clock, SystemClock):
            env[FIXED_UTC_NOW_ENV] = self._settle_clock.now_utc_iso()
        else:
            fixed_override = os.environ.get(FIXED_UTC_NOW_ENV, "").strip()
            if fixed_override:
                env[FIXED_UTC_NOW_ENV] = fixed_override
            else:
                env.pop(FIXED_UTC_NOW_ENV, None)
        return StdioServerParameters(
            command=sys.executable,
            args=["-m", module],
            cwd=str(API_ROOT),
            env=env,
        )

    def _server_kind_for_tool(self, tool_name: str) -> str:
        if tool_name in MAIL_TOOLS:
            return "mail"
        if tool_name in CALENDAR_TOOLS:
            return "calendar"
        raise ValueError(f"Tool not in MCP surface: {tool_name}")

    async def _invoke(self, tool_name: str, arguments: dict[str, Any]) -> Any:
        server_kind = self._server_kind_for_tool(tool_name)
        target = self._server_target(server_kind)
        mode = "legacy" if self._transport == "inproc" else "auto"
        logger.info(
            "mcp.call transport=%s server=%s tool=%s",
            self._transport,
            server_kind,
            tool_name,
        )
        async with Client(target, mode=mode) as client:
            result = await client.call_tool(tool_name, arguments)
        return _decode_tool_result(result)

    async def list_server_tools(self, server_kind: str) -> list[str]:
        """List tool names exposed by the mail or calendar MCP server."""
        target = self._server_target(server_kind)
        mode = "legacy" if self._transport == "inproc" else "auto"
        async with Client(target, mode=mode) as client:
            listed = await client.list_tools()
            return [tool.name for tool in listed.tools]

    async def list_messages(self, since_iso: str = "", limit: int = 50) -> list[dict[str, Any]]:
        """Read messages via mail_list_messages."""
        data = await self._invoke("mail_list_messages", {"since_iso": since_iso, "limit": limit})
        return list(data or [])

    async def get_message(self, message_id: str) -> dict[str, Any]:
        """Read a single message via mail_get_message."""
        data = await self._invoke("mail_get_message", {"id": message_id})
        return dict(data or {})

    async def list_events(self, start_iso: str = "", end_iso: str = "") -> list[dict[str, Any]]:
        """Read calendar events via calendar_list_events."""
        data = await self._invoke(
            "calendar_list_events", {"start_iso": start_iso, "end_iso": end_iso}
        )
        return list(data or [])

    async def call_write_tool(
        self,
        tool_name: str,
        arguments: dict[str, Any],
        *,
        token: object,
    ) -> dict[str, Any]:
        """Invoke an MCP write tool; requires a valid ExecutorWriteToken."""
        if not verify_write_token(token):
            raise UnauthorizedWriteError(
                f"Blocked direct write call to {tool_name}: valid ExecutorWriteToken required"
            )
        if tool_name not in WRITE_TOOLS:
            raise ValueError(f"Tool {tool_name!r} is not an allowed MCP write tool")
        data = await self._invoke(tool_name, arguments)
        return dict(data or {})
