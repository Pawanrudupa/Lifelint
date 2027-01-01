"""Startup and pre-write crash recovery for interrupted merges, reverts, and sends."""

from __future__ import annotations

import json
import sqlite3
from dataclasses import dataclass, field
from pathlib import Path
from typing import Any, cast

from app.clock import Clock, get_system_clock
from app.db import connect, init_all_dbs, run_sqlite_write
from app.executor.guard import issue_write_token
from app.executor.hooks import should_fail_compensation
from app.executor.idempotency import (
    canonical_args_hash,
    compensation_idempotency_key,
    resolve_or_abort_idempotency,
)
from app.executor.leases import (
    ExecutorBusyError,
    ExecutorLease,
    acquire_lease,
    assert_lease_epoch_in_tx,
    get_inproc_executor_lock,
    release_lease,
)
from app.executor.saga import (
    build_resolved_compensation,
    record_needs_attention_in_tx,
)
from app.graph.queries import load_patch
from app.ids import new_ulid
from app.mcp_gateway import McpGateway, McpToolError
from app.models import CompensationRef, PatchAction
from app.safety import audit

INTERRUPTED_REASON = "This fix stopped partway through. Nothing was changed. Plan again to retry."


def _empty_str_list() -> list[str]:
    return []


@dataclass
class RecoveryReport:
    """Summary of work performed by a recovery pass."""

    recovered_patches: list[str] = field(default_factory=_empty_str_list)
    needs_attention_patches: list[str] = field(default_factory=_empty_str_list)
    marked_uncertain_sends: list[str] = field(default_factory=_empty_str_list)
    reconciled_audit_events: int = 0
    skipped_due_to_busy_lease: bool = False


def _has_pending_recovery_work(
    workspace_db: Path,
    lifelint_db: Path,
    *,
    recover_sending: bool = True,
) -> bool:
    """Fast read-only check before acquiring an executor lease."""
    if not workspace_db.exists() or not lifelint_db.exists():
        return False
    with connect(lifelint_db) as lconn:
        stuck_patch = lconn.execute(
            "SELECT 1 FROM patches WHERE status IN ('merging', 'reverting') LIMIT 1"
        ).fetchone()
        if stuck_patch is not None:
            return True
        existing_settle_rows = lconn.execute(
            "SELECT event, json_extract(payload, '$.send_id') AS sid FROM audit_log "
            "WHERE event IN ('settle.sent', 'settle.expired', 'settle.uncertain')"
        ).fetchall()
    audited_pairs = {(str(r["event"]), str(r["sid"])) for r in existing_settle_rows if r["sid"]}

    with connect(workspace_db) as wconn:
        if recover_sending:
            sending_row = wconn.execute(
                "SELECT 1 FROM sends WHERE state = 'sending' LIMIT 1"
            ).fetchone()
            if sending_row is not None:
                return True
        final_rows = wconn.execute(
            "SELECT id, state FROM sends WHERE state IN ('sent', 'expired', 'uncertain')"
        ).fetchall()

    event_for_state = {
        "sent": "settle.sent",
        "expired": "settle.expired",
        "uncertain": "settle.uncertain",
    }
    for row in final_rows:
        sid = str(row["id"])
        ev = event_for_state.get(str(row["state"]))
        if ev and (ev, sid) not in audited_pairs:
            return True
    return False


async def recover_incomplete_work(
    workspace_db: Path,
    lifelint_db: Path,
    *,
    gateway: McpGateway,
    system_clock: Clock | None = None,
    scenario_clock: Clock | None = None,
    app_mode: str = "sandbox",
    skip_if_busy: bool = False,
    recover_sending: bool = True,
) -> RecoveryReport:
    """Recover interrupted merges (compensate -> interrupted), reverts (finish -> reverted),
    orphaned sending rows (-> uncertain, when recover_sending=True), and missing settle audit."""
    init_all_dbs(workspace_db, lifelint_db)
    report = RecoveryReport()
    if not _has_pending_recovery_work(workspace_db, lifelint_db, recover_sending=recover_sending):
        return report

    sys_clock = system_clock if system_clock is not None else get_system_clock()
    scen_clock = scenario_clock if scenario_clock is not None else sys_clock

    async with get_inproc_executor_lock(lifelint_db):
        if not _has_pending_recovery_work(
            workspace_db, lifelint_db, recover_sending=recover_sending
        ):
            return report
        try:
            lease = acquire_lease(lifelint_db, workspace_db, clock=sys_clock)
        except ExecutorBusyError:
            if skip_if_busy:
                report.skipped_due_to_busy_lease = True
                return report
            raise

        token = issue_write_token("recovery")
        try:
            with connect(lifelint_db) as lconn:
                patch_rows = lconn.execute(
                    "SELECT id, status FROM patches WHERE status IN ('merging', 'reverting') "
                    "ORDER BY id ASC"
                ).fetchall()

            for row in patch_rows:
                pid = str(row["id"])
                status = str(row["status"])
                if status == "merging":
                    final_status = await _recover_merging_patch(
                        workspace_db=workspace_db,
                        lifelint_db=lifelint_db,
                        patch_id=pid,
                        gateway=gateway,
                        token=token,
                        lease=lease,
                        sys_clock=sys_clock,
                        scen_clock=scen_clock,
                        app_mode=app_mode,
                    )
                else:
                    final_status = await _recover_reverting_patch(
                        workspace_db=workspace_db,
                        lifelint_db=lifelint_db,
                        patch_id=pid,
                        gateway=gateway,
                        token=token,
                        lease=lease,
                        sys_clock=sys_clock,
                        scen_clock=scen_clock,
                        app_mode=app_mode,
                    )
                if final_status == "needs_attention":
                    report.needs_attention_patches.append(pid)
                else:
                    report.recovered_patches.append(pid)

            _recover_sends_and_reconcile_audit(
                workspace_db=workspace_db,
                lifelint_db=lifelint_db,
                sys_clock=sys_clock,
                lease=lease,
                report=report,
                recover_sending=recover_sending,
            )
            return report
        finally:
            release_lease(lifelint_db, lease)


async def _recover_merging_patch(
    *,
    workspace_db: Path,
    lifelint_db: Path,
    patch_id: str,
    gateway: McpGateway,
    token: object,
    lease: ExecutorLease,
    sys_clock: Clock,
    scen_clock: Clock,
    app_mode: str,
) -> str:
    patch = load_patch(lifelint_db, patch_id)
    if patch is None:
        return "interrupted"

    def _log_start(conn: sqlite3.Connection) -> None:
        assert_lease_epoch_in_tx(conn, epoch=lease.epoch, owner_id=lease.owner_id)
        audit.append_in_tx(
            conn,
            actor="executor",
            event="recovery.started",
            payload={"patch_id": patch_id, "operation": "merge"},
            ts=sys_clock.now_utc_iso(),
        )

    run_sqlite_write(
        lifelint_db, _log_start, operation="sqlite.recovery_start", clock=sys_clock, immediate=True
    )

    with connect(lifelint_db) as conn:
        journal_rows = conn.execute(
            "SELECT action_id, seq, tool, idempotency_key, state, result_json, compensation_json "
            "FROM merge_journal WHERE patch_id = ? AND operation = 'merge' ORDER BY seq ASC",
            (patch_id,),
        ).fetchall()

    actions_by_id: dict[str, PatchAction] = {a.id: a for a in patch.actions}
    applied_steps: list[tuple[PatchAction, CompensationRef, dict[str, Any]]] = []

    for jrow in journal_rows:
        action_id = str(jrow["action_id"])
        act = actions_by_id.get(action_id)
        if act is None:
            continue
        jstate = str(jrow["state"])
        fkey = str(jrow["idempotency_key"])
        result_dict: dict[str, Any] | None = None

        if jstate == "intent":
            outcome, resolved_res = resolve_or_abort_idempotency(
                workspace_db,
                fkey,
                lease_epoch=lease.epoch,
            )
            if outcome == "aborted":

                def _mark_aborted(conn: sqlite3.Connection, *, key: str = fkey) -> None:
                    assert_lease_epoch_in_tx(conn, epoch=lease.epoch, owner_id=lease.owner_id)
                    conn.execute(
                        "UPDATE merge_journal SET state = 'aborted', updated_at = ? "
                        "WHERE idempotency_key = ?",
                        (sys_clock.now_utc_iso(), key),
                    )

                run_sqlite_write(
                    lifelint_db,
                    _mark_aborted,
                    operation="sqlite.recovery_mark_aborted",
                    clock=sys_clock,
                    immediate=True,
                )
                continue

            result_dict = resolved_res or {}
            resolved_comp = build_resolved_compensation(act, result_dict)
            resolved_comp_json = (
                json.dumps(resolved_comp.model_dump(by_alias=True))
                if resolved_comp is not None
                else None
            )
            result_json = json.dumps(result_dict)

            def _mark_resolved(
                conn: sqlite3.Connection,
                *,
                key: str = fkey,
                aid: str = action_id,
                cjson: str | None = resolved_comp_json,
                rjson: str = result_json,
                a: PatchAction = act,
                res: dict[str, Any] = result_dict,
            ) -> None:
                assert_lease_epoch_in_tx(conn, epoch=lease.epoch, owner_id=lease.owner_id)
                conn.execute(
                    "UPDATE merge_journal SET state = 'applied', result_json = ?, "
                    "compensation_json = ?, updated_at = ? WHERE idempotency_key = ?",
                    (rjson, cjson, sys_clock.now_utc_iso(), key),
                )
                conn.execute(
                    "UPDATE patch_actions SET status = 'done', compensation = ?, result = ? "
                    "WHERE id = ?",
                    (cjson, rjson, aid),
                )
                audit.append_once_in_tx(
                    conn,
                    actor="executor",
                    event="executor.step",
                    payload={"patch_id": patch_id, "action_id": a.id, "tool": a.tool},
                    ts=scen_clock.now_utc_iso(),
                    dedupe_key="$.action_id",
                    dedupe_value=a.id,
                )
                if a.tool == "mail_schedule_send" and res.get("send_id"):
                    audit.append_once_in_tx(
                        conn,
                        actor="system",
                        event="settle.scheduled",
                        payload={
                            "patch_id": patch_id,
                            "send_id": res.get("send_id"),
                            "due_at": res.get("due_at"),
                        },
                        ts=sys_clock.now_utc_iso(),
                        dedupe_key="$.send_id",
                        dedupe_value=str(res["send_id"]),
                    )

            run_sqlite_write(
                lifelint_db,
                _mark_resolved,
                operation="sqlite.recovery_mark_applied",
                clock=sys_clock,
                immediate=True,
            )
            if resolved_comp is not None:
                applied_steps.append((act, resolved_comp, result_dict))
        elif jstate == "applied":
            result_dict = (
                cast(dict[str, Any], json.loads(str(jrow["result_json"])))
                if jrow["result_json"]
                else {}
            )
            raw_comp = jrow["compensation_json"]
            if raw_comp:
                comp_ref = CompensationRef.model_validate(json.loads(str(raw_comp)))
            else:
                comp_ref = build_resolved_compensation(act, result_dict)
            if comp_ref is not None:
                applied_steps.append((act, comp_ref, result_dict))

    # Compensate all applied steps in reverse LIFO order with the canonical :comp key.
    comp_status = await _run_recovery_compensations(
        lifelint_db=lifelint_db,
        patch=patch,
        steps=list(reversed(applied_steps)),
        gateway=gateway,
        token=token,
        lease=lease,
        sys_clock=sys_clock,
        app_mode=app_mode,
    )
    if comp_status == "needs_attention":
        return "needs_attention"

    def _finish_interrupted(conn: sqlite3.Connection) -> None:
        assert_lease_epoch_in_tx(conn, epoch=lease.epoch, owner_id=lease.owner_id)
        conn.execute(
            "UPDATE patches SET status = 'interrupted', interrupted_reason = ? WHERE id = ?",
            (INTERRUPTED_REASON, patch_id),
        )
        audit.append_in_tx(
            conn,
            actor="executor",
            event="recovery.interrupted",
            payload={"patch_id": patch_id, "reason": INTERRUPTED_REASON},
            ts=sys_clock.now_utc_iso(),
        )

    run_sqlite_write(
        lifelint_db,
        _finish_interrupted,
        operation="sqlite.recovery_finish_interrupted",
        clock=sys_clock,
        immediate=True,
    )
    return "interrupted"


async def _recover_reverting_patch(
    *,
    workspace_db: Path,
    lifelint_db: Path,
    patch_id: str,
    gateway: McpGateway,
    token: object,
    lease: ExecutorLease,
    sys_clock: Clock,
    scen_clock: Clock,
    app_mode: str,
) -> str:
    _ = workspace_db, scen_clock
    patch = load_patch(lifelint_db, patch_id)
    if patch is None:
        return "reverted"

    def _log_start(conn: sqlite3.Connection) -> None:
        assert_lease_epoch_in_tx(conn, epoch=lease.epoch, owner_id=lease.owner_id)
        audit.append_in_tx(
            conn,
            actor="executor",
            event="recovery.started",
            payload={"patch_id": patch_id, "operation": "revert"},
            ts=sys_clock.now_utc_iso(),
        )

    run_sqlite_write(
        lifelint_db, _log_start, operation="sqlite.recovery_start", clock=sys_clock, immediate=True
    )

    remaining_steps: list[tuple[PatchAction, CompensationRef, dict[str, Any]]] = []
    for act in sorted(patch.actions, key=lambda a: a.seq, reverse=True):
        if act.status == "done" and act.compensation is not None:
            remaining_steps.append((act, act.compensation, {}))

    comp_status = await _run_recovery_compensations(
        lifelint_db=lifelint_db,
        patch=patch,
        steps=remaining_steps,
        gateway=gateway,
        token=token,
        lease=lease,
        sys_clock=sys_clock,
        app_mode=app_mode,
    )
    if comp_status == "needs_attention":
        return "needs_attention"

    now_iso = sys_clock.now_utc_iso()

    def _finish_reverted(conn: sqlite3.Connection) -> None:
        assert_lease_epoch_in_tx(conn, epoch=lease.epoch, owner_id=lease.owner_id)
        conn.execute(
            "UPDATE patches SET status = 'reverted', reverted_at = ? WHERE id = ?",
            (now_iso, patch_id),
        )
        scan_row = conn.execute(
            "SELECT id FROM scans ORDER BY graph_version DESC LIMIT 1"
        ).fetchone()
        if scan_row is not None:
            scan_id = str(scan_row["id"])
            for vid in patch.violation_ids:
                conn.execute(
                    "UPDATE violations SET status = 'open' WHERE id = ? AND scan_id = ?",
                    (vid, scan_id),
                )
        conn.execute("UPDATE graph_state SET graph_version = graph_version + 1 WHERE id = 1")
        gv_row = conn.execute("SELECT graph_version FROM graph_state WHERE id = 1").fetchone()
        new_gv = int(gv_row["graph_version"]) if gv_row is not None else 1
        audit.append_in_tx(
            conn,
            actor="executor",
            event="recovery.completed",
            payload={"patch_id": patch_id, "operation": "revert", "graph_version": new_gv},
            ts=now_iso,
        )
        audit.append_once_in_tx(
            conn,
            actor="user",
            event="patch.reverted",
            payload={"patch_id": patch_id, "graph_version": new_gv},
            ts=now_iso,
            dedupe_key="$.patch_id",
            dedupe_value=patch_id,
        )

    run_sqlite_write(
        lifelint_db,
        _finish_reverted,
        operation="sqlite.recovery_finish_reverted",
        clock=sys_clock,
        immediate=True,
    )
    return "reverted"


async def _run_recovery_compensations(
    *,
    lifelint_db: Path,
    patch: Any,
    steps: list[tuple[PatchAction, CompensationRef, dict[str, Any]]],
    gateway: McpGateway,
    token: object,
    lease: ExecutorLease,
    sys_clock: Clock,
    app_mode: str,
) -> str:
    patch_id = str(patch.id)
    for act, comp, _ in steps:
        comp_key = compensation_idempotency_key(patch_id, act.id)
        with connect(lifelint_db) as conn:
            jrow = conn.execute(
                "SELECT state FROM merge_journal WHERE idempotency_key = ?",
                (comp_key,),
            ).fetchone()
        if jrow is not None and str(jrow["state"]) == "applied":
            # Ensure patch_actions status matches cleanly.
            def _sync_comp(conn: sqlite3.Connection, *, aid: str = act.id) -> None:
                assert_lease_epoch_in_tx(conn, epoch=lease.epoch, owner_id=lease.owner_id)
                conn.execute(
                    "UPDATE patch_actions SET status = 'compensated' "
                    "WHERE id = ? AND status = 'done'",
                    (aid,),
                )

            run_sqlite_write(
                lifelint_db, _sync_comp, operation="sqlite.recovery_sync_comp", immediate=True
            )
            continue

        comp_ts = sys_clock.now_utc_iso()
        comp_jid = new_ulid(clock=sys_clock)
        comp_hash = canonical_args_hash(comp.args)

        def _write_intent(
            conn: sqlite3.Connection,
            *,
            jid: str = comp_jid,
            a: PatchAction = act,
            ckey: str = comp_key,
            chash: str = comp_hash,
            c: CompensationRef = comp,
            cts: str = comp_ts,
        ) -> None:
            assert_lease_epoch_in_tx(conn, epoch=lease.epoch, owner_id=lease.owner_id)
            conn.execute(
                "INSERT INTO merge_journal "
                "(id, patch_id, operation, action_id, seq, tool, idempotency_key, "
                "args_hash, lease_epoch, state, result_json, compensation_json, error, "
                "created_at, updated_at) "
                "VALUES (?, ?, 'compensate', ?, ?, ?, ?, ?, ?, 'intent', NULL, ?, NULL, ?, ?) "
                "ON CONFLICT(idempotency_key) DO UPDATE SET "
                "lease_epoch = excluded.lease_epoch, updated_at = excluded.updated_at",
                (
                    jid,
                    patch_id,
                    a.id,
                    a.seq,
                    c.tool,
                    ckey,
                    chash,
                    lease.epoch,
                    json.dumps(c.model_dump(by_alias=True)),
                    cts,
                    cts,
                ),
            )

        run_sqlite_write(
            lifelint_db, _write_intent, operation="sqlite.recovery_comp_intent", immediate=True
        )

        comp_args: dict[str, Any] = {
            **comp.args,
            "idempotency_key": comp_key,
            "lease_epoch": lease.epoch,
        }
        try:
            if should_fail_compensation(act.seq, app_mode=app_mode):
                raise McpToolError(f"Injected compensation failure at step {act.seq}")
            await gateway.call_write_tool(comp.tool, comp_args, token=token)
        except Exception as exc:

            def _mark_attention(
                conn: sqlite3.Connection,
                *,
                ckey: str = comp_key,
                err: Exception = exc,
            ) -> None:
                record_needs_attention_in_tx(
                    conn,
                    patch_id=patch_id,
                    actions=list(patch.actions),
                    lease_epoch=lease.epoch,
                    owner_id=lease.owner_id,
                    comp_key=ckey,
                    error_text=str(err),
                    ts=sys_clock.now_utc_iso(),
                )

            run_sqlite_write(
                lifelint_db,
                _mark_attention,
                operation="sqlite.recovery_needs_attention",
                immediate=True,
            )
            return "needs_attention"

        def _mark_applied(
            conn: sqlite3.Connection,
            *,
            a: PatchAction = act,
            c: CompensationRef = comp,
            ckey: str = comp_key,
        ) -> None:
            assert_lease_epoch_in_tx(conn, epoch=lease.epoch, owner_id=lease.owner_id)
            conn.execute(
                "UPDATE merge_journal SET state = 'applied', updated_at = ? "
                "WHERE idempotency_key = ?",
                (sys_clock.now_utc_iso(), ckey),
            )
            conn.execute(
                "UPDATE patch_actions SET status = 'compensated' WHERE id = ?",
                (a.id,),
            )
            audit.append_in_tx(
                conn,
                actor="executor",
                event="executor.compensate",
                payload={"patch_id": patch_id, "action_id": a.id, "tool": c.tool},
                ts=sys_clock.now_utc_iso(),
            )

        run_sqlite_write(
            lifelint_db, _mark_applied, operation="sqlite.recovery_comp_done", immediate=True
        )
    return "ok"


def _recover_sends_and_reconcile_audit(
    *,
    workspace_db: Path,
    lifelint_db: Path,
    sys_clock: Clock,
    lease: ExecutorLease,
    report: RecoveryReport,
    recover_sending: bool = True,
) -> None:
    now_iso = sys_clock.now_utc_iso()

    if recover_sending:

        def _mark_sending_uncertain(wconn: sqlite3.Connection) -> list[str]:
            rows = wconn.execute("SELECT id FROM sends WHERE state = 'sending'").fetchall()
            ids = [str(r["id"]) for r in rows]
            for send_id in ids:
                wconn.execute(
                    "UPDATE sends SET state = 'uncertain', finalized_at = ?, last_error = ? "
                    "WHERE id = ? AND state = 'sending'",
                    (
                        now_iso,
                        "Process stopped while sending; delivery could not be confirmed.",
                        send_id,
                    ),
                )
            return ids

        uncertain_ids = run_sqlite_write(
            workspace_db,
            _mark_sending_uncertain,
            operation="sqlite.recovery_sends_uncertain",
            clock=sys_clock,
            immediate=True,
        )
        report.marked_uncertain_sends.extend(uncertain_ids)

    with connect(workspace_db) as wconn:
        final_sends = wconn.execute(
            "SELECT id, state FROM sends WHERE state IN ('sent', 'expired', 'uncertain') "
            "ORDER BY id ASC"
        ).fetchall()

    event_map = {
        "sent": "settle.sent",
        "expired": "settle.expired",
        "uncertain": "settle.uncertain",
    }

    if final_sends:

        def _reconcile_audit(lconn: sqlite3.Connection) -> int:
            assert_lease_epoch_in_tx(lconn, epoch=lease.epoch, owner_id=lease.owner_id)
            added = 0
            for row in final_sends:
                send_id = str(row["id"])
                event = event_map[str(row["state"])]
                inserted = audit.append_once_in_tx(
                    lconn,
                    actor="system",
                    event=event,
                    payload={"send_id": send_id},
                    ts=now_iso,
                    dedupe_key="$.send_id",
                    dedupe_value=send_id,
                )
                if inserted is not None:
                    added += 1
            return added

        report.reconciled_audit_events += run_sqlite_write(
            lifelint_db,
            _reconcile_audit,
            operation="sqlite.recovery_audit_reconcile",
            clock=sys_clock,
            immediate=True,
        )
