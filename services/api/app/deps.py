"""FastAPI dependency providers including named system_clock and scenario_clock."""

from __future__ import annotations

from app.clock import Clock, get_scenario_clock, get_system_clock
from app.config import Settings, get_settings
from app.executor.saga import SagaExecutor
from app.llm.provider import LLMProvider
from app.mcp_gateway import McpGateway


def get_mcp_gateway(
    settings: Settings | None = None,
    *,
    system_clock: Clock | None = None,
    scenario_clock: Clock | None = None,
    settle_clock: Clock | None = None,
) -> McpGateway:
    """Create an McpGateway wired to configured workspace.db, clocks, and transport."""
    cfg = settings or get_settings()
    active_scenario_clock = scenario_clock or get_scenario_clock(cfg)
    active_system_clock = system_clock or settle_clock or get_system_clock()
    return McpGateway(
        workspace_db=cfg.workspace_db,
        now_iso=active_scenario_clock.now_utc_iso(),
        transport=cfg.mcp_transport,
        settle_clock=active_system_clock,
    )


def get_llm_provider(
    settings: Settings | None = None,
    *,
    scenario_clock: Clock | None = None,
) -> LLMProvider:
    """Create an LLMProvider wired to configured mode, models, and scenario_clock."""
    cfg = settings or get_settings()
    active_scenario_clock = scenario_clock or get_scenario_clock(cfg)
    return LLMProvider(
        mode=cfg.llm_mode,
        now_iso=active_scenario_clock.now_utc_iso(),
        extractor_model=cfg.llm_model_extractor,
        drafter_model=cfg.llm_model_drafter,
        api_key=cfg.anthropic_api_key,
    )


def get_saga_executor(
    settings: Settings | None = None,
    *,
    system_clock: Clock | None = None,
    scenario_clock: Clock | None = None,
    settle_clock: Clock | None = None,
) -> SagaExecutor:
    """Create a SagaExecutor wired to configured DBs, McpGateway, and dual clocks."""
    cfg = settings or get_settings()
    active_system_clock = system_clock or settle_clock or get_system_clock()
    active_scenario_clock = scenario_clock or get_scenario_clock(cfg)
    return SagaExecutor(
        workspace_db=cfg.workspace_db,
        lifelint_db=cfg.lifelint_db,
        gateway=get_mcp_gateway(
            cfg,
            system_clock=active_system_clock,
            scenario_clock=active_scenario_clock,
        ),
        now_iso=active_scenario_clock.now_utc_iso(),
        settle_clock=active_system_clock,
        daily_write_budget=cfg.daily_write_budget,
        include_focus_floor=cfg.focus_floor_enabled,
        app_mode=cfg.app_mode,
        send_late_tolerance_seconds=cfg.send_late_tolerance_seconds,
    )


__all__ = [
    "Clock",
    "get_llm_provider",
    "get_mcp_gateway",
    "get_saga_executor",
    "get_scenario_clock",
    "get_system_clock",
]
