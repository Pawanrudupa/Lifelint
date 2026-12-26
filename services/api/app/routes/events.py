"""Server-Sent Events (SSE) stream of scan lifecycle progress events."""

from __future__ import annotations

from collections.abc import AsyncIterator
from typing import Annotated

from fastapi import APIRouter, Depends
from fastapi.responses import StreamingResponse

from app.clock import Clock, get_scenario_clock
from app.config import Settings, get_settings
from app.db import connect, get_graph_version, init_all_dbs
from app.models import ScanEvent

router = APIRouter(prefix="/api", tags=["events"])
SettingsDep = Annotated[Settings, Depends(get_settings)]
ScenarioClockDep = Annotated[Clock, Depends(get_scenario_clock)]


def _build_scan_events(settings: Settings, scenario_clock: Clock) -> list[ScanEvent]:
    init_all_dbs(settings.workspace_db, settings.lifelint_db)
    with connect(settings.workspace_db) as wconn:
        msg_count = int(wconn.execute("SELECT COUNT(*) AS c FROM messages").fetchone()["c"])
    with connect(settings.lifelint_db) as lconn:
        gv = get_graph_version(settings.lifelint_db)
        scan_row = lconn.execute("SELECT id FROM scans ORDER BY rowid DESC LIMIT 1").fetchone()
        if scan_row is not None:
            scan_id = str(scan_row["id"])
            fact_count = int(
                lconn.execute(
                    "SELECT COUNT(*) AS c FROM facts WHERE scan_id = ?", (scan_id,)
                ).fetchone()["c"]
            )
            viol_count = int(
                lconn.execute(
                    "SELECT COUNT(*) AS c FROM violations WHERE scan_id = ? AND status = 'open'",
                    (scan_id,),
                ).fetchone()["c"]
            )
        else:
            fact_count = 0
            viol_count = 0
        suspicious_count = int(
            lconn.execute(
                "SELECT COUNT(*) AS c FROM audit_log WHERE event = 'extractor.suspicious'"
            ).fetchone()["c"]
        )

    ts = scenario_clock.now_utc_iso()
    return [
        ScanEvent(
            type="ingest",
            ts=ts,
            message=f"Reading {msg_count} messages via MCP",
            count=msg_count,
        ),
        ScanEvent(
            type="extract",
            ts=ts,
            message=(f"Extracted {fact_count} commitments; flagged {suspicious_count} suspicious"),
            count=fact_count,
        ),
        ScanEvent(
            type="graph",
            ts=ts,
            message=f"Built commitment graph (version {gv})",
            count=gv,
        ),
        ScanEvent(
            type="lint",
            ts=ts,
            message=f"Checked rules — found {viol_count} open snags",
            count=viol_count,
        ),
        ScanEvent(
            type="done",
            ts=ts,
            message="Scan complete",
            count=viol_count,
        ),
    ]


@router.get("/events")
async def stream_events(
    settings: SettingsDep,
    scenario_clock: ScenarioClockDep,
) -> StreamingResponse:
    """Stream ScanEvent SSE frames summarizing scan progress."""
    events = _build_scan_events(settings, scenario_clock)

    async def _generator() -> AsyncIterator[str]:
        for ev in events:
            yield f"data: {ev.model_dump_json(by_alias=True)}\n\n"

    return StreamingResponse(
        _generator(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "Connection": "keep-alive"},
    )
