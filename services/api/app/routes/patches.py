"""Patch planning and retrieval routes."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Body, Depends, HTTPException

from app.config import Settings, get_settings
from app.deps import get_llm_provider, get_mcp_gateway
from app.fixer.grouping import plan_patches
from app.graph.queries import list_patches, load_patch, load_world_snapshot
from app.models import ChangeSet, PatchCreateRequest, PatchPlanRequest

router = APIRouter(prefix="/api", tags=["patches"])
SettingsDep = Annotated[Settings, Depends(get_settings)]


@router.post("/patches/plan", response_model=list[ChangeSet])
async def plan_all_patches(
    settings: SettingsDep,
    req: Annotated[PatchPlanRequest | None, Body()] = None,
) -> list[ChangeSet]:
    """Plan and cumulatively verify ChangeSets (all open violations if none given)."""
    gateway = get_mcp_gateway(settings)
    world = await load_world_snapshot(
        workspace_db=settings.workspace_db,
        lifelint_db=settings.lifelint_db,
        now_iso=settings.demo_now,
        gateway=gateway,
    )
    if world is None:
        raise HTTPException(status_code=400, detail="Run POST /api/scan before planning patches.")

    llm = get_llm_provider(settings)
    target_ids = req.violation_ids if req and req.violation_ids else None
    return plan_patches(
        world=world,
        llm=llm,
        lifelint_db=settings.lifelint_db,
        target_violation_ids=target_ids,
        include_focus_floor=settings.focus_floor_enabled,
        replace_proposed=True,
    )


@router.post("/patches", response_model=ChangeSet)
async def create_patch(
    req: PatchCreateRequest,
    settings: SettingsDep,
) -> ChangeSet:
    """Plan and verify a single ChangeSet for the specified violationIds."""
    if not req.violation_ids:
        raise HTTPException(status_code=400, detail="violationIds must not be empty.")

    gateway = get_mcp_gateway(settings)
    world = await load_world_snapshot(
        workspace_db=settings.workspace_db,
        lifelint_db=settings.lifelint_db,
        now_iso=settings.demo_now,
        gateway=gateway,
    )
    if world is None:
        raise HTTPException(status_code=400, detail="Run POST /api/scan before creating a patch.")

    llm = get_llm_provider(settings)
    created = plan_patches(
        world=world,
        llm=llm,
        lifelint_db=settings.lifelint_db,
        target_violation_ids=req.violation_ids,
        include_focus_floor=settings.focus_floor_enabled,
        replace_proposed=False,
    )
    if not created:
        raise HTTPException(
            status_code=404,
            detail="No verified patch could be generated for the requested violationIds.",
        )
    return created[0]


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
