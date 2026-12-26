"""Settings read, partial update, and reset endpoints."""

from __future__ import annotations

from typing import Annotated, Any

from fastapi import APIRouter, Body, Depends

from app.clock import Clock, get_scenario_clock
from app.config import Settings, get_settings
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
def write_settings(
    settings: SettingsDep,
    scenario_clock: ScenarioClockDep,
    payload: Annotated[dict[str, Any], Body()],
) -> UserSettingsUpdateResponse:
    """Validate and apply a partial update to user settings."""
    return update_user_settings(
        settings.lifelint_db,
        payload,
        now_iso=scenario_clock.now_utc_iso(),
        fallback_focus_floor=settings.focus_floor_enabled,
    )


@router.post("/settings/reset", response_model=UserSettingsUpdateResponse)
def reset_settings_route(
    settings: SettingsDep,
    scenario_clock: ScenarioClockDep,
) -> UserSettingsUpdateResponse:
    """Reset user settings to defaults."""
    return reset_user_settings(
        settings.lifelint_db,
        now_iso=scenario_clock.now_utc_iso(),
        fallback_focus_floor=settings.focus_floor_enabled,
    )
