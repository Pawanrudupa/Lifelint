"""Settle-window queue with atomic claiming, late tolerance expiry, and audit reconciliation."""

from __future__ import annotations

import json
import math
import sqlite3
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any, cast

from app.clock import Clock, get_system_clock, utc_now_iso
from app.config import get_settings
from app.db import connect, init_all_dbs, run_sqlite_write
from app.executor.hooks import maybe_crash
from app.ids import new_ulid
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
    late_tolerance_seconds: int | None = None,
    app_mode: str | None = None,
) -> list[str]:
    """Atomically expire overdue sends or claim and finalize due sends inside tolerance.

    Returns the list of send IDs marked ``'sent'`` by this invocation.
    Never sends late silently: rows past ``due_at + late_tolerance_seconds`` transition
    to ``'expired'`` without sending and require new approval.
    """
    init_all_dbs(workspace_db, lifelint_db)
    cfg = get_settings()
    active_clock = settle_clock if settle_clock is not None else get_system_clock()
    now_iso = current_time_iso if current_time_iso is not None else utc_now_iso(active_clock)
    now_dt = _parse_utc(now_iso)
    now_utc_str = now_dt.isoformat()
    tolerance_s = (
        max(0, late_tolerance_seconds)
        if late_tolerance_seconds is not None
        else cfg.send_late_tolerance_seconds
    )
    mode = app_mode if app_mode is not None else cfg.app_mode
    claim_owner = new_ulid(clock=active_clock)

    expired_ids: list[str] = []
    claimed_ids: list[str] = []

    def _claim_or_expire(wconn: sqlite3.Connection) -> None:
        rows = wconn.execute(
            "SELECT id, draft_id, due_at FROM sends WHERE state = 'scheduled' ORDER BY due_at ASC"
        ).fetchall()
        for row in rows:
            send_id = str(row["id"])
            due_dt = _parse_utc(str(row["due_at"]))
            if due_dt > now_dt:
                continue
            if now_dt > due_dt + timedelta(seconds=tolerance_s):
                cur = wconn.execute(
                    "UPDATE sends SET state = 'expired', finalized_at = ?, last_error = ? "
                    "WHERE id = ? AND state = 'scheduled'",
                    (
                        now_utc_str,
                        "Send window expired before delivery; nothing was sent.",
                        send_id,
                    ),
                )
                if cur.rowcount == 1:
                    expired_ids.append(send_id)
            else:
                cur = wconn.execute(
                    "UPDATE sends SET state = 'sending', claimed_at = ?, claimed_by = ? "
                    "WHERE id = ? AND state = 'scheduled'",
                    (now_utc_str, claim_owner, send_id),
                )
                if cur.rowcount == 1:
                    claimed_ids.append(send_id)

    run_sqlite_write(
        workspace_db,
        _claim_or_expire,
        operation="sqlite.settle_claim",
        clock=active_clock,
        immediate=True,
    )

    if expired_ids:

        def _audit_expired(lconn: sqlite3.Connection) -> None:
            for send_id in expired_ids:
                audit.append_once_in_tx(
                    lconn,
                    actor="system",
                    event="settle.expired",
                    payload={"send_id": send_id},
                    ts=now_utc_str,
                    dedupe_key="$.send_id",
                    dedupe_value=send_id,
                )

        run_sqlite_write(
            lifelint_db,
            _audit_expired,
            operation="sqlite.audit_settle_expired",
            clock=active_clock,
            immediate=True,
        )

    if not claimed_ids:
        return []

    maybe_crash("send_after_claim_sending", app_mode=mode)

    finalized: list[str] = []
    uncertain: list[str] = []

    def _complete_claimed(wconn: sqlite3.Connection) -> None:
        for send_id in claimed_ids:
            cur = wconn.execute(
                "UPDATE sends SET state = 'sent', finalized_at = ? "
                "WHERE id = ? AND state = 'sending' AND claimed_by = ?",
                (now_utc_str, send_id, claim_owner),
            )
            if cur.rowcount == 1:
                finalized.append(send_id)
            else:
                uncertain.append(send_id)

    run_sqlite_write(
        workspace_db,
        _complete_claimed,
        operation="sqlite.settle_finalize",
        clock=active_clock,
        immediate=True,
    )

    if finalized:
        maybe_crash("send_after_mark_sent_before_audit", app_mode=mode)

        def _audit_sent(lconn: sqlite3.Connection) -> None:
            for send_id in finalized:
                audit.append_once_in_tx(
                    lconn,
                    actor="system",
                    event="settle.sent",
                    payload={"send_id": send_id},
                    ts=now_utc_str,
                    dedupe_key="$.send_id",
                    dedupe_value=send_id,
                )

        run_sqlite_write(
            lifelint_db,
            _audit_sent,
            operation="sqlite.audit_settle_sent",
            clock=active_clock,
            immediate=True,
        )

    _ = uncertain
    return finalized


def get_patch_settle_status(
    workspace_db: Path,
    lifelint_db: Path,
    patch_id: str,
    *,
    current_time_iso: str | None = None,
    settle_clock: Clock | None = None,
    window_seconds: int | None = None,
    late_tolerance_seconds: int | None = None,
    simulated: bool = True,
) -> list[SettleSendStatus]:
    """Return settle countdown metadata for any sends in patch_id."""
    cfg = get_settings()
    now_iso = current_time_iso if current_time_iso is not None else utc_now_iso(settle_clock)
    now_dt = _parse_utc(now_iso)
    server_now = now_dt.isoformat()
    effective_window = max(
        0,
        window_seconds if window_seconds is not None else cfg.settle_seconds,
    )

    finalize_due_sends(
        workspace_db,
        lifelint_db,
        current_time_iso=server_now,
        settle_clock=settle_clock,
        late_tolerance_seconds=late_tolerance_seconds,
        app_mode=cfg.app_mode,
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
