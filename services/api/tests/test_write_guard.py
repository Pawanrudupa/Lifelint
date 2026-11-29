"""Static AST test enforcing that only app.executor may hold write tokens or call MCP writes."""

from __future__ import annotations

import ast
from pathlib import Path

APP_ROOT = Path(__file__).resolve().parents[1] / "app"
WRITE_TOOL_NAMES = {
    "mail_create_draft",
    "mail_schedule_send",
    "mail_delete_draft",
    "mail_cancel_send",
    "calendar_create_event",
    "calendar_move_event",
    "calendar_create_reminder",
    "calendar_delete_event",
}


def test_only_executor_calls_mcp_writes_or_mints_write_token() -> None:
    violations: list[str] = []

    for py_file in sorted(APP_ROOT.rglob("*.py")):
        rel = py_file.relative_to(APP_ROOT).as_posix()
        in_executor = rel.startswith("executor/")
        in_mcp_server = rel.startswith("mcp_servers/")
        is_gateway = rel == "mcp_gateway.py"

        source = py_file.read_text(encoding="utf-8")
        tree = ast.parse(source, filename=str(py_file))

        for node in ast.walk(tree):
            if isinstance(node, ast.ImportFrom) and node.module:
                imported_names = {alias.name for alias in node.names}
                if node.module == "app.executor.guard":
                    if is_gateway:
                        if imported_names != {"verify_write_token"}:
                            violations.append(
                                f"{rel}:{node.lineno} gateway imported {imported_names}"
                            )
                    elif not in_executor:
                        violations.append(
                            f"{rel}:{node.lineno} non-executor imported from {node.module}"
                        )
                elif node.module.startswith("app.executor") and not in_executor:
                    forbidden = imported_names & {
                        "issue_write_token",
                        "ExecutorWriteToken",
                        "verify_write_token",
                        "_GUARD_SECRET",
                    }
                    if forbidden:
                        violations.append(
                            f"{rel}:{node.lineno} non-executor imported {forbidden} "
                            f"from {node.module}"
                        )

            if isinstance(node, ast.Import):
                for alias in node.names:
                    if alias.name == "app.executor.guard" and not in_executor:
                        violations.append(
                            f"{rel}:{node.lineno} non-executor imported {alias.name}"
                        )

            if isinstance(node, ast.Call):
                func = node.func
                attr_name = func.attr if isinstance(func, ast.Attribute) else None
                func_name = func.id if isinstance(func, ast.Name) else None
                called = attr_name or func_name
                if called == "call_write_tool" and not in_executor:
                    violations.append(
                        f"{rel}:{node.lineno} called call_write_tool outside executor"
                    )
                if called in WRITE_TOOL_NAMES and not (in_executor or in_mcp_server):
                    violations.append(f"{rel}:{node.lineno} called write tool {called}")
                if called in {"issue_write_token", "ExecutorWriteToken"} and not in_executor:
                    violations.append(f"{rel}:{node.lineno} touched {called} outside executor")

    assert violations == [], "Safety boundary violations found:\n" + "\n".join(violations)
