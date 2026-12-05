"""Settle-window queue for irreversible mail_schedule_send actions."""

from __future__ import annotations

import json
import math
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, cast

from app.clock import Clock, utc_now_iso
from app.config import get_settings
from app.db import connect, init_all_dbs
from app.models import SettleSendState, SettleSendStatus
from app.safety import audit


def _parse_utc(iso_str: str) -> datetime:
    dt = datetime.fromisoformat(iso_str)
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def finalize_due_sends(
    workspace_db: Path,
    lifelint_db: Path,
    *,
    current_time_iso: str | None = None,
    settle_clock: Clock | None = None,
) -> list[str]:
    """Transition scheduled sends whose due_at <= current_time to 'sent'."""
    init_all_dbs(workspace_db, lifelint_db)
    now_iso = current_time_iso if current_time_iso is not None else utc_now_iso(settle_clock)
    now_dt = _parse_utc(now_iso)
    now_utc_str = now_dt.isoformat()
    finalized: list[str] = []

    with connect(workspace_db) as wconn:
        rows = wconn.execute(
            "SELECT id, draft_id, due_at FROM sends WHERE state = 'scheduled' ORDER BY due_at ASC"
        ).fetchall()
        for row in rows:
            due_dt = _parse_utc(str(row["due_at"]))
            if due_dt <= now_dt:
                send_id = str(row["id"])
                cur = wconn.execute(
                    "UPDATE sends SET state = 'sent' WHERE id = ? AND state = 'scheduled'",
                    (send_id,),
                )
                if cur.rowcount == 1:
                    finalized.append(send_id)

    for send_id in finalized:
        audit.append(
            lifelint_db,
            actor="system",
            event="settle.sent",
            payload={"send_id": send_id},
            ts=now_utc_str,
        )

    return finalized


def get_patch_settle_status(
    workspace_db: Path,
    lifelint_db: Path,
    patch_id: str,
    *,
    current_time_iso: str | None = None,
    settle_clock: Clock | None = None,
    window_seconds: int | None = None,
    simulated: bool = True,
) -> list[SettleSendStatus]:
    """Return settle countdown metadata for any scheduled/sent/cancelled sends in patch_id."""
    now_iso = current_time_iso if current_time_iso is not None else utc_now_iso(settle_clock)
    now_dt = _parse_utc(now_iso)
    server_now = now_dt.isoformat()
    effective_window = max(
        0,
        window_seconds if window_seconds is not None else get_settings().settle_seconds,
    )

    finalize_due_sends(
        workspace_db,
        lifelint_db,
        current_time_iso=server_now,
        settle_clock=settle_clock,
    )

    with connect(lifelint_db) as lconn:
        action_rows = lconn.execute(
            "SELECT id, result FROM patch_actions "
            "WHERE patch_id = ? AND tool = 'mail_schedule_send' "
            "AND status IN ('done', 'compensated') "
            "ORDER BY seq ASC",
            (patch_id,),
        ).fetchall()

    send_ids: list[str] = []
    for row in action_rows:
        if not row["result"]:
            continue
        res = cast(dict[str, Any], json.loads(str(row["result"])))
        if "send_id" in res:
            send_ids.append(str(res["send_id"]))

    if not send_ids:
        return []

    statuses: list[SettleSendStatus] = []
    with connect(workspace_db) as wconn:
        for send_id in send_ids:
            row = wconn.execute(
                "SELECT id, draft_id, scheduled_at, due_at, state FROM sends WHERE id = ?",
                (send_id,),
            ).fetchone()
            if row is None:
                continue
            due_dt = _parse_utc(str(row["due_at"]))
            raw_sched = row["scheduled_at"]
            if raw_sched is not None and str(raw_sched).strip():
                scheduled_dt = _parse_utc(str(raw_sched))
            else:
                scheduled_dt = due_dt - timedelta(seconds=effective_window)
            raw_state = str(row["state"])
            state = cast(SettleSendState, raw_state)
            if state != "scheduled" or due_dt <= now_dt:
                remaining = 0
            else:
                remaining = min(
                    effective_window,
                    max(0, math.ceil((due_dt - now_dt).total_seconds())),
                )
            statuses.append(
                SettleSendStatus(
                    send_id=str(row["id"]),
                    draft_id=str(row["draft_id"]),
                    state=state,
                    scheduled_at=scheduled_dt.isoformat(),
                    due_at=due_dt.isoformat(),
                    server_now=server_now,
                    remaining_seconds=remaining,
                    window_seconds=effective_window,
                    simulated=simulated,
                )
            )
    return statuses
