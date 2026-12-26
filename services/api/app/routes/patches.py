"""Patch planning and retrieval routes."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Body, Depends, HTTPException

from app.clock import Clock, get_scenario_clock, get_system_clock
from app.config import Settings, get_settings
from app.deps import get_llm_provider, get_mcp_gateway, get_saga_executor
from app.executor.saga import (
    ApprovalRequiredError,
    InvalidPatchStateError,
    MergeVerificationError,
    PatchNotFoundError,
    PolicyBlockedError,
    StaleGraphError,
)
from app.executor.settle import get_patch_settle_status
from app.fixer.edits import EditValidationError, validate_and_apply_patch_edits
from app.fixer.grouping import plan_patches
from app.fixer.send_patch import (
    DraftAlreadyScheduledError,
    DraftNotFoundError,
    DraftPolicyDeniedError,
    PreScanRequiredError,
    create_send_patch,
)
from app.fixer.shadow import build_patch_preview
from app.graph.queries import (
    list_patches,
    list_persisted_violations,
    load_patch,
    load_world_snapshot,
)
from app.graph.world import WorldSnapshot
from app.models import (
    ChangeSet,
    MergePatchRequest,
    MergePatchResponse,
    PatchCreateRequest,
    PatchEditRequest,
    PatchPlanRequest,
    PatchPreviewResponse,
    RevertPatchResponse,
    SendPatchCreateRequest,
    SettleSendStatus,
    Violation,
)
from app.safety.policy import count_writes_today
from app.settings_store import get_user_settings

router = APIRouter(prefix="/api", tags=["patches"])
SettingsDep = Annotated[Settings, Depends(get_settings)]
SystemClockDep = Annotated[Clock, Depends(get_system_clock)]
ScenarioClockDep = Annotated[Clock, Depends(get_scenario_clock)]


@router.post("/patches/plan", response_model=list[ChangeSet])
async def plan_all_patches(
    settings: SettingsDep,
    scenario_clock: ScenarioClockDep,
    req: Annotated[PatchPlanRequest | None, Body()] = None,
) -> list[ChangeSet]:
    """Plan and cumulatively verify ChangeSets (all open violations if none given)."""
    gateway = get_mcp_gateway(settings, scenario_clock=scenario_clock)
    world = await load_world_snapshot(
        workspace_db=settings.workspace_db,
        lifelint_db=settings.lifelint_db,
        now_iso=scenario_clock.now_utc_iso(),
        gateway=gateway,
    )
    if world is None:
        raise HTTPException(status_code=400, detail="Run POST /api/scan before planning patches.")

    llm = get_llm_provider(settings, scenario_clock=scenario_clock)
    user_settings = get_user_settings(
        settings.lifelint_db,
        fallback_focus_floor=settings.focus_floor_enabled,
    )
    target_ids = req.violation_ids if req and req.violation_ids else None
    return plan_patches(
        world=world,
        llm=llm,
        lifelint_db=settings.lifelint_db,
        target_violation_ids=target_ids,
        user_settings=user_settings,
        replace_proposed=True,
    )


@router.post("/patches/replan", response_model=list[ChangeSet])
async def replan_patches(
    settings: SettingsDep,
    scenario_clock: ScenarioClockDep,
    req: Annotated[PatchPlanRequest | None, Body()] = None,
) -> list[ChangeSet]:
    """Supersede stale proposed patches and re-plan currently open violations on the live week."""
    gateway = get_mcp_gateway(settings, scenario_clock=scenario_clock)
    world = await load_world_snapshot(
        workspace_db=settings.workspace_db,
        lifelint_db=settings.lifelint_db,
        now_iso=scenario_clock.now_utc_iso(),
        gateway=gateway,
    )
    if world is None:
        raise HTTPException(
            status_code=400, detail="Run POST /api/scan before re-planning patches."
        )

    llm = get_llm_provider(settings, scenario_clock=scenario_clock)
    user_settings = get_user_settings(
        settings.lifelint_db,
        fallback_focus_floor=settings.focus_floor_enabled,
    )
    target_ids = req.violation_ids if req and req.violation_ids else None
    return plan_patches(
        world=world,
        llm=llm,
        lifelint_db=settings.lifelint_db,
        target_violation_ids=target_ids,
        user_settings=user_settings,
        replace_proposed=False,
        supersede_proposed=True,
    )


@router.post("/patches", response_model=ChangeSet)
async def create_patch(
    req: PatchCreateRequest,
    settings: SettingsDep,
    scenario_clock: ScenarioClockDep,
) -> ChangeSet:
    """Plan and verify a single ChangeSet for the specified violationIds."""
    if not req.violation_ids:
        raise HTTPException(status_code=400, detail="violationIds must not be empty.")

    gateway = get_mcp_gateway(settings, scenario_clock=scenario_clock)
    world = await load_world_snapshot(
        workspace_db=settings.workspace_db,
        lifelint_db=settings.lifelint_db,
        now_iso=scenario_clock.now_utc_iso(),
        gateway=gateway,
    )
    if world is None:
        raise HTTPException(status_code=400, detail="Run POST /api/scan before creating a patch.")

    llm = get_llm_provider(settings, scenario_clock=scenario_clock)
    user_settings = get_user_settings(
        settings.lifelint_db,
        fallback_focus_floor=settings.focus_floor_enabled,
    )
    created = plan_patches(
        world=world,
        llm=llm,
        lifelint_db=settings.lifelint_db,
        target_violation_ids=req.violation_ids,
        user_settings=user_settings,
        replace_proposed=False,
    )
    if not created:
        raise HTTPException(
            status_code=404,
            detail="No verified patch could be generated for the requested violationIds.",
        )
    return created[0]


@router.post("/patches/send", response_model=ChangeSet)
async def create_send_patch_route(
    req: SendPatchCreateRequest,
    settings: SettingsDep,
    scenario_clock: ScenarioClockDep,
) -> ChangeSet:
    """Create and verify a 1-action send ChangeSet for an existing trusted draft."""
    gateway = get_mcp_gateway(settings, scenario_clock=scenario_clock)
    try:
        return await create_send_patch(
            req.draft_id,
            settings,
            gateway=gateway,
            scenario_clock=scenario_clock,
        )
    except PreScanRequiredError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except DraftNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except DraftPolicyDeniedError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except DraftAlreadyScheduledError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc


@router.get("/patches", response_model=list[ChangeSet])
def get_all_patches(settings: SettingsDep) -> list[ChangeSet]:
    """List all persisted ChangeSets."""
    return list_patches(settings.lifelint_db)


@router.get("/patches/{patch_id}", response_model=ChangeSet)
def get_patch(patch_id: str, settings: SettingsDep) -> ChangeSet:
    """Fetch a single persisted ChangeSet by id."""
    patch = load_patch(settings.lifelint_db, patch_id)
    if patch is None:
        raise HTTPException(status_code=404, detail=f"Patch not found: {patch_id}")
    return patch


async def _load_proposed_preview_context(
    patch_id: str,
    settings: Settings,
    scenario_clock: Clock,
) -> tuple[ChangeSet, WorldSnapshot, list[ChangeSet], list[Violation], int]:
    patch = load_patch(settings.lifelint_db, patch_id)
    if patch is None:
        raise HTTPException(status_code=404, detail=f"Patch not found: {patch_id}")

    gateway = get_mcp_gateway(settings, scenario_clock=scenario_clock)
    world = await load_world_snapshot(
        workspace_db=settings.workspace_db,
        lifelint_db=settings.lifelint_db,
        now_iso=scenario_clock.now_utc_iso(),
        gateway=gateway,
    )
    if world is None:
        raise HTTPException(status_code=400, detail="Run POST /api/scan before previewing a patch.")
    if patch.status == "superseded":
        raise HTTPException(
            status_code=409,
            detail="This fix was replaced by a new plan; preview a fix from the new plan instead.",
        )
    if patch.status != "proposed" or patch.graph_version != world.graph_version:
        raise HTTPException(
            status_code=409,
            detail=f"Patch {patch_id} is stale or no longer proposed; re-plan before previewing.",
        )

    all_patches = list_patches(settings.lifelint_db)
    persisted_violations = list_persisted_violations(settings.lifelint_db, scan_id=world.scan_id)
    used_today = count_writes_today(settings.lifelint_db, world.now)
    return patch, world, all_patches, persisted_violations, used_today


@router.get("/patches/{patch_id}/preview", response_model=PatchPreviewResponse)
async def preview_patch(
    patch_id: str,
    settings: SettingsDep,
    scenario_clock: ScenarioClockDep,
) -> PatchPreviewResponse:
    """Compute a read-only shadow-world before/after preview for patch_id."""
    (
        patch,
        world,
        all_patches,
        persisted_violations,
        used_today,
    ) = await _load_proposed_preview_context(patch_id, settings, scenario_clock)
    user_settings = get_user_settings(
        settings.lifelint_db,
        fallback_focus_floor=settings.focus_floor_enabled,
    )
    return build_patch_preview(
        world=world,
        patch=patch,
        all_patches=all_patches,
        persisted_violations=persisted_violations,
        user_settings=user_settings,
        daily_write_budget=settings.daily_write_budget,
        writes_used_today=used_today,
    )


@router.post("/patches/{patch_id}/preview", response_model=PatchPreviewResponse)
async def preview_patch_with_edits(
    patch_id: str,
    req: PatchEditRequest,
    settings: SettingsDep,
    scenario_clock: ScenarioClockDep,
) -> PatchPreviewResponse:
    """Validate user edits, re-check policy, and compute a read-only shadow preview."""
    (
        patch,
        world,
        all_patches,
        persisted_violations,
        used_today,
    ) = await _load_proposed_preview_context(patch_id, settings, scenario_clock)
    try:
        edited_actions, provenance_by_action = validate_and_apply_patch_edits(patch, req.edits)
    except EditValidationError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    user_settings = get_user_settings(
        settings.lifelint_db,
        fallback_focus_floor=settings.focus_floor_enabled,
    )
    return build_patch_preview(
        world=world,
        patch=patch,
        all_patches=all_patches,
        persisted_violations=persisted_violations,
        user_settings=user_settings,
        edited_actions=edited_actions,
        provenance_by_action=provenance_by_action,
        daily_write_budget=settings.daily_write_budget,
        writes_used_today=used_today,
    )


@router.post("/patches/{patch_id}/merge", response_model=MergePatchResponse)
async def merge_patch(
    patch_id: str,
    settings: SettingsDep,
    system_clock: SystemClockDep,
    scenario_clock: ScenarioClockDep,
    req: Annotated[MergePatchRequest | None, Body()] = None,
) -> MergePatchResponse:
    """Policy-check and execute a proposed patch through SagaExecutor."""
    executor = get_saga_executor(
        settings,
        system_clock=system_clock,
        scenario_clock=scenario_clock,
    )
    approved = req.approved_action_ids if req else []
    edits = req.edits if req else None
    try:
        status, actions, audit_entries = await executor.merge_patch(
            patch_id,
            approved_action_ids=approved,
            edits=edits,
        )
    except PatchNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except EditValidationError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    except (StaleGraphError, InvalidPatchStateError, MergeVerificationError) as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc
    except PolicyBlockedError as exc:
        raise HTTPException(status_code=403, detail=str(exc)) from exc
    except ApprovalRequiredError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    return MergePatchResponse(
        status=status,  # type: ignore[arg-type]
        actions=actions,
        audit=audit_entries,
    )


@router.post("/patches/{patch_id}/revert", response_model=RevertPatchResponse)
async def revert_patch(
    patch_id: str,
    settings: SettingsDep,
    system_clock: SystemClockDep,
    scenario_clock: ScenarioClockDep,
) -> RevertPatchResponse:
    """Run compensations in reverse order for a merged patch."""
    executor = get_saga_executor(
        settings,
        system_clock=system_clock,
        scenario_clock=scenario_clock,
    )
    try:
        status = await executor.revert_patch(
            patch_id,
            current_time_iso=system_clock.now_utc_iso(),
        )
    except PatchNotFoundError as exc:
        raise HTTPException(status_code=404, detail=str(exc)) from exc
    except InvalidPatchStateError as exc:
        raise HTTPException(status_code=409, detail=str(exc)) from exc

    return RevertPatchResponse(status=status)  # type: ignore[arg-type]


@router.get("/patches/{patch_id}/settle", response_model=list[SettleSendStatus])
def patch_settle_status(
    patch_id: str,
    settings: SettingsDep,
    system_clock: SystemClockDep,
) -> list[SettleSendStatus]:
    """Return settle-window countdowns for any scheduled sends in patch_id."""
    return get_patch_settle_status(
        settings.workspace_db,
        settings.lifelint_db,
        patch_id,
        current_time_iso=system_clock.now_utc_iso(),
        settle_clock=system_clock,
        window_seconds=settings.settle_seconds,
        simulated=True,
    )
