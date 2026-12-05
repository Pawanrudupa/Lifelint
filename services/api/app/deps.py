"""FastAPI dependency providers."""

from __future__ import annotations

from app.clock import Clock, get_settle_clock
from app.config import Settings, get_settings
from app.executor.saga import SagaExecutor
from app.llm.provider import LLMProvider
from app.mcp_gateway import McpGateway


def get_mcp_gateway(
    settings: Settings | None = None,
    *,
    settle_clock: Clock | None = None,
) -> McpGateway:
    """Create an McpGateway wired to configured workspace.db and transport."""
    cfg = settings or get_settings()
    return McpGateway(
        workspace_db=cfg.workspace_db,
        now_iso=cfg.demo_now,
        transport=cfg.mcp_transport,
        settle_clock=settle_clock,
    )


def get_llm_provider(settings: Settings | None = None) -> LLMProvider:
    """Create an LLMProvider wired to configured mode and models."""
    cfg = settings or get_settings()
    return LLMProvider(
        mode=cfg.llm_mode,
        now_iso=cfg.demo_now,
        extractor_model=cfg.llm_model_extractor,
        drafter_model=cfg.llm_model_drafter,
        api_key=cfg.anthropic_api_key,
    )


def get_saga_executor(
    settings: Settings | None = None,
    *,
    settle_clock: Clock | None = None,
) -> SagaExecutor:
    """Create a SagaExecutor wired to configured DBs and McpGateway."""
    cfg = settings or get_settings()
    active_settle_clock = settle_clock if settle_clock is not None else get_settle_clock()
    return SagaExecutor(
        workspace_db=cfg.workspace_db,
        lifelint_db=cfg.lifelint_db,
        gateway=get_mcp_gateway(cfg, settle_clock=active_settle_clock),
        now_iso=cfg.demo_now,
        settle_clock=active_settle_clock,
        daily_write_budget=cfg.daily_write_budget,
        include_focus_floor=cfg.focus_floor_enabled,
    )
