"""Seed reset and scan routes (M1 core pipeline)."""

from __future__ import annotations

from typing import Annotated

from fastapi import APIRouter, Depends

from app.config import Settings, get_settings
from app.db import connect, init_all_dbs
from app.deps import get_llm_provider, get_mcp_gateway
from app.ingest.extractor import ingest_messages
from app.models import ScanResponse, SeedResetResponse
from app.safety import audit
from app.seed.seed import reset_seed

router = APIRouter(prefix="/api", tags=["scan"])
SettingsDep = Annotated[Settings, Depends(get_settings)]


@router.post("/seed/reset", response_model=SeedResetResponse)
def seed_reset(settings: SettingsDep) -> SeedResetResponse:
    """Reset workspace.db and lifelint.db to the deterministic demo week."""
    now_iso = reset_seed(settings.workspace_db, settings.lifelint_db, settings.demo_now)
    return SeedResetResponse(ok=True, now=now_iso)


@router.post("/scan", response_model=ScanResponse)
async def run_scan(settings: SettingsDep) -> ScanResponse:
    """Read messages via MCP, run quarantined extraction, and persist facts.

    Note: In M1, violations is [] and score=100 is a stub (score_is_stub=True)
    until M2 implements the graph builder and 8 invariants.
    """
    init_all_dbs(settings.workspace_db, settings.lifelint_db)

    with connect(settings.lifelint_db) as conn:
        row = conn.execute(
            "SELECT COALESCE(MAX(graph_version), 0) AS max_gv, COUNT(*) AS cnt FROM scans"
        ).fetchone()
        next_gv = int(row["max_gv"]) + 1
        scan_num = int(row["cnt"]) + 1
        scan_id = f"scan_{scan_num:03d}"

    audit.append(
        settings.lifelint_db,
        actor="system",
        event="scan.started",
        payload={"scan_id": scan_id, "graph_version": next_gv},
        ts=settings.demo_now,
    )

    gateway = get_mcp_gateway(settings)
    llm = get_llm_provider(settings)
    messages = await gateway.list_messages(limit=200)

    summary = ingest_messages(
        messages=messages,
        llm=llm,
        lifelint_db=settings.lifelint_db,
        scan_id=scan_id,
        now_iso=settings.demo_now,
    )

    with connect(settings.lifelint_db) as conn:
        conn.execute(
            "INSERT INTO scans (id, started_at, finished_at, graph_version) "
            "VALUES (?, ?, ?, ?)",
            (scan_id, settings.demo_now, settings.demo_now, next_gv),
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
        },
        ts=settings.demo_now,
    )

    return ScanResponse(
        scan_id=scan_id,
        graph_version=next_gv,
        facts_count=summary.facts_count,
        suspicious_count=summary.suspicious_count,
        violations=[],
        score=100,
        score_is_stub=True,
    )
