"""Application configuration loaded from environment and .env."""

from __future__ import annotations

import logging
import os
from dataclasses import dataclass
from functools import lru_cache
from pathlib import Path
from typing import Literal

from dotenv import dotenv_values

from app.clock import to_utc_iso

logger = logging.getLogger(__name__)

LLMMode = Literal["mock", "replay", "record", "live"]
MCPTransport = Literal["inproc", "stdio"]
AppMode = Literal["sandbox", "live"]
LogFormat = Literal["json", "text"]

DEFAULT_SANDBOX_NOW = "2026-12-01T09:00:00+05:30"

REPO_ROOT = Path(__file__).resolve().parents[3]
API_ROOT = Path(__file__).resolve().parents[1]

_demo_now_warned = False


def reset_deprecation_warnings() -> None:
    """Reset one-shot deprecation warning flags (for tests only)."""
    global _demo_now_warned
    _demo_now_warned = False


def _resolve_path(raw: str) -> Path:
    path = Path(raw)
    if path.is_absolute():
        return path
    return (REPO_ROOT / path).resolve()


def _read_env() -> dict[str, str]:
    env_file = REPO_ROOT / ".env"
    merged: dict[str, str] = {}
    if env_file.exists():
        for k, v in dotenv_values(env_file).items():
            if v is not None:
                merged[k] = v
    for k, v in os.environ.items():
        merged[k] = v
    return merged


def _resolve_sandbox_now(env: dict[str, str]) -> str:
    global _demo_now_warned
    raw_sandbox = env.get("SANDBOX_NOW", "").strip()
    if raw_sandbox:
        return to_utc_iso(raw_sandbox)
    raw_demo = env.get("DEMO_NOW", "").strip()
    if raw_demo:
        if not _demo_now_warned:
            _demo_now_warned = True
            logger.warning("Environment variable DEMO_NOW is deprecated; rename it to SANDBOX_NOW.")
        return to_utc_iso(raw_demo)
    return to_utc_iso(DEFAULT_SANDBOX_NOW)


@dataclass(frozen=True)
class Settings:
    """Immutable runtime settings for Lifelint API."""

    llm_mode: LLMMode
    anthropic_api_key: str
    llm_model_drafter: str
    llm_model_extractor: str
    mcp_transport: MCPTransport
    sandbox_now: str
    settle_seconds: int
    daily_write_budget: int
    workspace_db: Path
    lifelint_db: Path
    focus_floor_enabled: bool = False
    app_mode: AppMode = "sandbox"
    log_level: str = "INFO"
    log_format: LogFormat = "json"
    send_late_tolerance_seconds: int = 300
    settle_poll_interval_seconds: float = 1.0
    lease_ttl_seconds: float = 30.0
    background_finalizer_enabled: bool = True
    test_hooks_enabled: bool = False


@lru_cache(maxsize=1)
def get_settings() -> Settings:
    """Load and cache runtime settings from .env and OS environment."""
    env = _read_env()
    llm_mode = env.get("LLM_MODE", "mock")
    if llm_mode not in ("mock", "replay", "record", "live"):
        raise ValueError(f"Unsupported LLM_MODE: {llm_mode}")

    mcp_transport = env.get("MCP_TRANSPORT", "inproc")
    if mcp_transport not in ("inproc", "stdio"):
        raise ValueError(f"Unsupported MCP_TRANSPORT: {mcp_transport}")

    app_mode = env.get("LIFELINT_MODE", "sandbox")
    if app_mode not in ("sandbox", "live"):
        raise ValueError(f"Unsupported LIFELINT_MODE: {app_mode}")

    log_format = env.get("LOG_FORMAT", "json").strip().lower()
    if log_format not in ("json", "text"):
        raise ValueError(f"Unsupported LOG_FORMAT: {log_format}")

    log_level = env.get("LOG_LEVEL", "INFO").strip().upper()

    return Settings(
        llm_mode=llm_mode,  # type: ignore[arg-type]
        anthropic_api_key=env.get("ANTHROPIC_API_KEY", ""),
        llm_model_drafter=env.get("LLM_MODEL_DRAFTER", "claude-sonnet-5-5"),
        llm_model_extractor=env.get("LLM_MODEL_EXTRACTOR", "claude-haiku-5-5"),
        mcp_transport=mcp_transport,  # type: ignore[arg-type]
        sandbox_now=_resolve_sandbox_now(env),
        settle_seconds=int(env.get("SETTLE_SECONDS", "20")),
        daily_write_budget=int(env.get("DAILY_WRITE_BUDGET", "12")),
        workspace_db=_resolve_path(env.get("WORKSPACE_DB", "services/api/data/workspace.db")),
        lifelint_db=_resolve_path(env.get("LIFELINT_DB", "services/api/data/lifelint.db")),
        focus_floor_enabled=env.get("FOCUS_FLOOR_ENABLED", "0") == "1",
        app_mode=app_mode,  # type: ignore[arg-type]
        log_level=log_level,
        log_format=log_format,  # type: ignore[arg-type]
        send_late_tolerance_seconds=max(0, int(env.get("SEND_LATE_TOLERANCE_SECONDS", "300"))),
        settle_poll_interval_seconds=max(
            0.05, float(env.get("SETTLE_POLL_INTERVAL_SECONDS", "1.0"))
        ),
        lease_ttl_seconds=max(1.0, float(env.get("LIFELINT_LEASE_TTL_SECONDS", "30.0"))),
        background_finalizer_enabled=env.get("LIFELINT_BACKGROUND_FINALIZER", "1") != "0",
        test_hooks_enabled=env.get("LIFELINT_TEST_HOOKS", "0") == "1",
    )
