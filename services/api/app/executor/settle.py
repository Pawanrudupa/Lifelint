"""Settle-window queue for irreversible mail_schedule_send actions."""

from __future__ import annotations

import json
from datetime import datetime
from pathlib import Path
from typing import Any

from app.db import connect, init_all_dbs
from app.safety import audit


def finalize_due_sends(
    workspace_db: Path,
    lifelint_db: Path,
    *,
    current_time_iso: str,
) -> list[str]:
    """Transition scheduled sends whose due_at <= current_time_iso to 'sent'."""
    init_all_dbs(workspace_db, lifelint_db)
    now_dt = datetime.fromisoformat(current_time_iso)
    finalized: list[str] = []

    with connect(workspace_db) as wconn:
        rows = wconn.execute(
            "SELECT id, draft_id, due_at FROM sends WHERE state = 'scheduled' ORDER BY due_at ASC"
        ).fetchall()
        for row in rows:
            due_dt = datetime.fromisoformat(str(row["due_at"]))
            if due_dt <= now_dt:
                send_id = str(row["id"])
                wconn.execute(
                    "UPDATE sends SET state = 'sent' WHERE id = ?",
                    (send_id,),
                )
                finalized.append(send_id)

    for send_id in finalized:
        audit.append(
            lifelint_db,
            actor="system",
            event="settle.sent",
            payload={"send_id": send_id},
            ts=current_time_iso,
        )

    return finalized


def get_patch_settle_status(
    workspace_db: Path,
    lifelint_db: Path,
    patch_id: str,
    *,
    current_time_iso: str,
) -> list[dict[str, Any]]:
    """Return settle countdown metadata for any scheduled/sent sends in patch_id."""
    finalize_due_sends(workspace_db, lifelint_db, current_time_iso=current_time_iso)
    now_dt = datetime.fromisoformat(current_time_iso)

    with connect(lifelint_db) as lconn:
        action_rows = lconn.execute(
            "SELECT id, result FROM patch_actions "
            "WHERE patch_id = ? AND tool = 'mail_schedule_send' AND status = 'done' "
            "ORDER BY seq ASC",
            (patch_id,),
        ).fetchall()

    send_ids: list[str] = []
    for row in action_rows:
        if not row["result"]:
            continue
        res = json.loads(str(row["result"]))
        if "send_id" in res:
            send_ids.append(str(res["send_id"]))

    if not send_ids:
        return []

    statuses: list[dict[str, Any]] = []
    with connect(workspace_db) as wconn:
        for send_id in send_ids:
            row = wconn.execute(
                "SELECT id, draft_id, due_at, state FROM sends WHERE id = ?",
                (send_id,),
            ).fetchone()
            if row is None:
                continue
            due_dt = datetime.fromisoformat(str(row["due_at"]))
            remaining = max(0, int((due_dt - now_dt).total_seconds()))
            statuses.append(
                {
                    "sendId": str(row["id"]),
                    "draftId": str(row["draft_id"]),
                    "dueAt": str(row["due_at"]),
                    "state": str(row["state"]),
                    "remainingSeconds": remaining,
                }
            )
    return statuses
