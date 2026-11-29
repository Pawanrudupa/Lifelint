"""Loom state, violations, and health score endpoints."""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Annotated

from fastapi import APIRouter, Depends, Query

from app.config import Settings, get_settings
from app.deps import get_mcp_gateway
from app.graph.queries import (
    list_persisted_violations,
    load_world_snapshot,
    to_cal_events,
    to_commitments,
)
from app.graph.world import EventRecord
from app.invariants.severity import compute_score, count_by_severity
from app.models import (
    CalEvent,
    LoomResponse,
    OpenSeverityCounts,
    ScoreResponse,
    Violation,
)

router = APIRouter(prefix="/api", tags=["loom"])
SettingsDep = Annotated[Settings, Depends(get_settings)]


def _week_days(now_iso: str) -> list[str]:
    now_dt = datetime.fromisoformat(now_iso).date()
    monday = now_dt - timedelta(days=now_dt.weekday())
    return [(monday + timedelta(days=i)).isoformat() for i in range(7)]


@router.get("/loom", response_model=LoomResponse)
async def get_loom(
    settings: SettingsDep,
    from_iso: str | None = Query(default=None, alias="from"),
    to_iso: str | None = Query(default=None, alias="to"),
) -> LoomResponse:
    """Return events, commitments, open/resolved violations, and live score."""
    gateway = get_mcp_gateway(settings)
    world = await load_world_snapshot(
        workspace_db=settings.workspace_db,
        lifelint_db=settings.lifelint_db,
        now_iso=settings.demo_now,
        gateway=gateway,
    )

    if world is None:
        raw_events = await gateway.list_events(
            start_iso=from_iso or "",
            end_iso=to_iso or "",
        )
        cal_events = [
            CalEvent(
                id=str(ev["id"]),
                title=str(ev["title"]),
                start=str(ev["start"]),
                end=str(ev["end"]),
                location=ev.get("location"),
                movable=bool(ev.get("movable", False)),
                kind=ev["kind"],
                linked_fact_id=ev.get("linked_fact_id"),
            )
            for ev in raw_events
        ]
        return LoomResponse(
            now=settings.demo_now,
            days=_week_days(settings.demo_now),
            events=cal_events,
            commitments=[],
            violations=[],
            score=100,
        )

    events: list[EventRecord] = world.events
    if from_iso:
        from_dt = datetime.fromisoformat(from_iso)
        events = [e for e in events if datetime.fromisoformat(e.end) >= from_dt]
    if to_iso:
        to_dt = datetime.fromisoformat(to_iso)
        events = [e for e in events if datetime.fromisoformat(e.start) <= to_dt]

    violations = list_persisted_violations(
        settings.lifelint_db, scan_id=world.scan_id
    )
    score = compute_score(violations, open_only=True)

    return LoomResponse(
        now=settings.demo_now,
        days=_week_days(settings.demo_now),
        events=to_cal_events(events),
        commitments=to_commitments(world.facts),
        violations=violations,
        score=score,
    )


@router.get("/violations", response_model=list[Violation])
def get_violations(settings: SettingsDep) -> list[Violation]:
    """Return all violations from the latest scan."""
    return list_persisted_violations(settings.lifelint_db)


@router.get("/score", response_model=ScoreResponse)
def get_score(settings: SettingsDep) -> ScoreResponse:
    """Compute and return the current health score and severity counts."""
    violations = list_persisted_violations(settings.lifelint_db)
    high, medium, low = count_by_severity(violations, open_only=True)
    score = compute_score(violations, open_only=True)
    return ScoreResponse(
        score=score,
        open=OpenSeverityCounts(high=high, medium=medium, low=low),
    )
