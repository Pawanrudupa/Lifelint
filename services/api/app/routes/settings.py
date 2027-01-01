"""Settings read, partial update, and reset endpoints."""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Body, Depends

from app.clock import Clock, get_scenario_clock, get_system_clock
from app.config import Settings, get_settings
from app.deps import get_mcp_gateway
from app.executor.recovery import recover_incomplete_work
from app.settings_store import (
    SANDBOX_TIMEZONE,
    UserSettingsResponse,
    UserSettingsUpdateResponse,
    get_user_settings_with_version,
    reset_user_settings,
    update_user_settings,
)

router = APIRouter(prefix="/api", tags=["settings"])
SettingsDep = Annotated[Settings, Depends(get_settings)]
SystemClockDep = Annotated[Clock, Depends(get_system_clock)]
ScenarioClockDep = Annotated[Clock, Depends(get_scenario_clock)]


@router.get("/settings", response_model=UserSettingsResponse)
def read_settings(settings: SettingsDep) -> UserSettingsResponse:
    """Read current persisted settings (strictly read-only)."""
    user_settings, version = get_user_settings_with_version(
        settings.lifelint_db,
        fallback_focus_floor=settings.focus_floor_enabled,
    )
    return UserSettingsResponse(
        **user_settings.model_dump(),
        settings_version=version,
        sandbox_timezone=SANDBOX_TIMEZONE,
    )


@router.put("/settings", response_model=UserSettingsUpdateResponse)
async def write_settings(
    settings: SettingsDep,
    system_clock: SystemClockDep,
    scenario_clock: ScenarioClockDep,
    payload: Annotated[dict[str, Any], Body()],
) -> UserSettingsUpdateResponse:
    """Validate and apply a partial update to user settings."""
    gateway = get_mcp_gateway(settings, system_clock=system_clock, scenario_clock=scenario_clock)
    await recover_incomplete_work(
        settings.workspace_db,
        settings.lifelint_db,
        gateway=gateway,
        system_clock=system_clock,
        scenario_clock=scenario_clock,
        app_mode=settings.app_mode,
        skip_if_busy=False,
        recover_sending=False,
    )
    return update_user_settings(
        settings.lifelint_db,
        payload,
        now_iso=scenario_clock.now_utc_iso(),
        fallback_focus_floor=settings.focus_floor_enabled,
    )


@router.post("/settings/reset", response_model=UserSettingsUpdateResponse)
async def reset_settings_route(
    settings: SettingsDep,
    system_clock: SystemClockDep,
    scenario_clock: ScenarioClockDep,
) -> UserSettingsUpdateResponse:
    """Reset user settings to defaults."""
    gateway = get_mcp_gateway(settings, system_clock=system_clock, scenario_clock=scenario_clock)
    await recover_incomplete_work(
        settings.workspace_db,
        settings.lifelint_db,
        gateway=gateway,
        system_clock=system_clock,
        scenario_clock=scenario_clock,
        app_mode=settings.app_mode,
        skip_if_busy=False,
        recover_sending=False,
    )
    return reset_user_settings(
        settings.lifelint_db,
        now_iso=scenario_clock.now_utc_iso(),
        fallback_focus_floor=settings.focus_floor_enabled,
    )
