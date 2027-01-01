"""Seed reset and full scan routes (ingest -> graph -> invariants)."""

from __future__ import annotations

import json
from typing import Annotated

from fastapi import APIRouter, Depends

from app.clock import Clock, get_scenario_clock, get_system_clock
from app.config import Settings, get_settings
from app.db import bump_graph_version, connect, init_all_dbs
from app.deps import get_llm_provider, get_mcp_gateway
from app.executor.recovery import recover_incomplete_work
from app.graph.builder import build_graph
from app.ingest.extractor import ingest_messages
from app.invariants.registry import run_invariants
from app.models import ScanResponse, SeedResetResponse
from app.safety import audit
from app.seed.seed import reset_seed
from app.settings_store import get_user_settings

router = APIRouter(prefix="/api", tags=["scan"])
SettingsDep = Annotated[Settings, Depends(get_settings)]
SystemClockDep = Annotated[Clock, Depends(get_system_clock)]
ScenarioClockDep = Annotated[Clock, Depends(get_scenario_clock)]

SANDBOX_EMPTY_MESSAGE = "The sandbox is empty. Load the sample week first."


class SandboxEmptyError(RuntimeError):
    """Raised when scanning a workspace that has zero messages and zero events."""

    def __init__(self, message: str = SANDBOX_EMPTY_MESSAGE) -> None:
        super().__init__(message)
        self.message = message


@router.post("/seed/reset", response_model=SeedResetResponse)
def seed_reset(
    settings: SettingsDep,
    system_clock: SystemClockDep,
    scenario_clock: ScenarioClockDep,
) -> SeedResetResponse:
    """Reset workspace.db and lifelint.db to the deterministic sandbox week."""
    now_iso = reset_seed(
        settings.workspace_db,
        settings.lifelint_db,
        scenario_clock.now_utc_iso(),
        system_clock=system_clock,
    )
    return SeedResetResponse(ok=True, now=now_iso)


@router.post("/scan", response_model=ScanResponse)
async def run_scan(
    settings: SettingsDep,
    system_clock: SystemClockDep,
    scenario_clock: ScenarioClockDep,
) -> ScanResponse:
    """Read mail and calendar via MCP, extract facts, build graph, and run invariants."""
    init_all_dbs(settings.workspace_db, settings.lifelint_db)
    now_iso = scenario_clock.now_utc_iso()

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
    messages = await gateway.list_messages(limit=200)
    events = await gateway.list_events()
    if not messages and not events:
        raise SandboxEmptyError()

    with connect(settings.lifelint_db) as conn:
        row = conn.execute("SELECT COUNT(*) AS cnt FROM scans").fetchone()
        scan_num = int(row["cnt"]) + 1
        scan_id = f"scan_{scan_num:03d}"
    next_gv = bump_graph_version(settings.lifelint_db)

    audit.append(
        settings.lifelint_db,
        actor="system",
        event="scan.started",
        payload={"scan_id": scan_id, "graph_version": next_gv},
        ts=now_iso,
    )

    llm = get_llm_provider(settings, scenario_clock=scenario_clock)

    summary = ingest_messages(
        messages=messages,
        llm=llm,
        lifelint_db=settings.lifelint_db,
        scan_id=scan_id,
        now_iso=now_iso,
    )

    with connect(settings.lifelint_db) as conn:
        conn.execute(
            "INSERT INTO scans (id, started_at, finished_at, graph_version) VALUES (?, ?, ?, ?)",
            (scan_id, now_iso, now_iso, next_gv),
        )

    world = build_graph(
        workspace_db=settings.workspace_db,
        lifelint_db=settings.lifelint_db,
        scan_id=scan_id,
        graph_version=next_gv,
        now_iso=now_iso,
        raw_events=events,
        raw_messages=messages,
    )

    user_settings = get_user_settings(
        settings.lifelint_db,
        fallback_focus_floor=settings.focus_floor_enabled,
    )
    violations, score = run_invariants(
        world,
        user_settings=user_settings,
    )

    with connect(settings.lifelint_db) as conn:
        conn.execute("DELETE FROM violations")
        for v in violations:
            conn.execute(
                "INSERT INTO violations (id, invariant, severity, title, explanation, "
                "evidence, entity_ids, due_at, status, scan_id) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    v.id,
                    v.invariant,
                    v.severity,
                    v.title,
                    v.explanation,
                    json.dumps([e.model_dump(by_alias=True) for e in v.evidence]),
                    json.dumps(v.entity_ids),
                    v.due_at,
                    v.status,
                    scan_id,
                ),
            )

    for v in violations:
        audit.append(
            settings.lifelint_db,
            actor="system",
            event="violation.found",
            payload={
                "violation_id": v.id,
                "invariant": v.invariant,
                "severity": v.severity,
                "scan_id": scan_id,
            },
            ts=now_iso,
        )

    audit.append(
        settings.lifelint_db,
        actor="system",
        event="scan.finished",
        payload={
            "scan_id": scan_id,
            "graph_version": next_gv,
            "facts_count": summary.facts_count,
            "suspicious_count": summary.suspicious_count,
            "rejected_count": summary.rejected_count,
            "violations_count": len(violations),
            "score": score,
        },
        ts=now_iso,
    )

    return ScanResponse(
        scan_id=scan_id,
        graph_version=next_gv,
        facts_count=summary.facts_count,
        suspicious_count=summary.suspicious_count,
        violations=violations,
        score=score,
        score_is_stub=False,
    )
