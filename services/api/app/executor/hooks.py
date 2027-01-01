"""Guarded test-only crash and fault-injection hooks (sandbox + opt-in only)."""

from __future__ import annotations

import os
import time

TEST_HOOK_OPT_IN_ENV = "LIFELINT_TEST_HOOKS"
CRASH_HOOK_ENV = "LIFELINT_CRASH_HOOK"
FAIL_AT_ACTION_ENV = "FAIL_AT_ACTION"
MCP_WRITE_DELAY_MS_ENV = "LIFELINT_MCP_WRITE_DELAY_MS"
MCP_WRITE_DELAY_KEY_ENV = "LIFELINT_MCP_WRITE_DELAY_KEY"
COMPENSATE_FAIL_AT_ENV = "LIFELINT_COMPENSATE_FAIL_AT"

_CONCRETE_HOOK_ENVS = (
    CRASH_HOOK_ENV,
    FAIL_AT_ACTION_ENV,
    MCP_WRITE_DELAY_MS_ENV,
    MCP_WRITE_DELAY_KEY_ENV,
    COMPENSATE_FAIL_AT_ENV,
)
_ALL_HOOK_ENVS = (TEST_HOOK_OPT_IN_ENV, *_CONCRETE_HOOK_ENVS)


def validate_test_hooks_startup(app_mode: str) -> None:
    """Refuse startup if test hooks are set outside sandbox + LIFELINT_TEST_HOOKS=1."""
    any_set = [name for name in _ALL_HOOK_ENVS if os.environ.get(name, "").strip() not in ("", "0")]
    if not any_set:
        return

    if app_mode != "sandbox":
        raise RuntimeError(
            "Refusing to start: test hooks are only allowed when LIFELINT_MODE=sandbox "
            f"and LIFELINT_TEST_HOOKS=1 (found {', '.join(any_set)})."
        )

    opt_in = os.environ.get(TEST_HOOK_OPT_IN_ENV, "").strip() == "1"
    concrete_set = [
        name for name in _CONCRETE_HOOK_ENVS if os.environ.get(name, "").strip() not in ("", "0")
    ]
    if concrete_set and not opt_in:
        raise RuntimeError(
            "Refusing to start: concrete test hooks require LIFELINT_TEST_HOOKS=1 "
            f"(found {', '.join(concrete_set)})."
        )


def _hooks_active(app_mode: str) -> bool:
    return app_mode == "sandbox" and os.environ.get(TEST_HOOK_OPT_IN_ENV, "").strip() == "1"


def maybe_crash(hook_name: str, *, app_mode: str = "sandbox") -> None:
    """Terminate the process immediately with exit code 99 when the named hook is armed."""
    if not _hooks_active(app_mode):
        return
    if os.environ.get(CRASH_HOOK_ENV, "").strip() == hook_name:
        os._exit(99)


def get_fail_at_action_seq(*, app_mode: str = "sandbox") -> int | None:
    """Return the configured FAIL_AT_ACTION step sequence if hooks are active, else None."""
    if not _hooks_active(app_mode):
        return None
    raw = os.environ.get(FAIL_AT_ACTION_ENV, "").strip()
    return int(raw) if raw.isdigit() else None


def should_fail_compensation(seq: int, *, app_mode: str = "sandbox") -> bool:
    """Return True if compensation should fail deterministically for action seq."""
    if not _hooks_active(app_mode):
        return False
    raw = os.environ.get(COMPENSATE_FAIL_AT_ENV, "").strip()
    return raw.isdigit() and int(raw) == seq


def maybe_delay_mcp_write(idempotency_key: str, *, app_mode: str = "sandbox") -> None:
    """Sleep before BEGIN IMMEDIATE on a targeted MCP write key (delayed-child test only)."""
    if not _hooks_active(app_mode):
        return
    target_key = os.environ.get(MCP_WRITE_DELAY_KEY_ENV, "").strip()
    if not target_key or target_key != idempotency_key:
        return
    raw_ms = os.environ.get(MCP_WRITE_DELAY_MS_ENV, "").strip()
    if not raw_ms.isdigit():
        return
    delay_s = min(10.0, int(raw_ms) / 1000.0)
    if delay_s > 0:
        time.sleep(delay_s)
