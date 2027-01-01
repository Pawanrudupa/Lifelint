"""SagaExecutor: journaled, lease-fenced execution, LIFO compensation, and safe revert."""

from __future__ import annotations

import asyncio
import contextlib
import json
import sqlite3
from collections.abc import AsyncGenerator
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, cast

from app.clock import Clock, get_system_clock, to_utc_iso
from app.config import get_settings
from app.db import connect, get_graph_version, run_sqlite_write
from app.executor.guard import issue_write_token
from app.executor.hooks import get_fail_at_action_seq, maybe_crash, should_fail_compensation
from app.executor.idempotency import (
    canonical_args_hash,
    compensation_idempotency_key,
    forward_idempotency_key,
)
from app.executor.leases import (
    HEARTBEAT_INTERVAL_SECONDS,
    ExecutorLease,
    acquire_lease,
    assert_lease_epoch_in_tx,
    get_inproc_executor_lock,
    heartbeat_lease,
    release_lease,
)
from app.executor.settle import finalize_due_sends
from app.fixer.edits import EditValidationError, validate_and_apply_patch_edits
from app.fixer.shadow import (
    map_violations_to_persisted_ids,
    verify_actions_detailed,
    violation_signature,
)
from app.graph.queries import list_persisted_violations, load_patch, load_world_snapshot
from app.graph.world import WorldSnapshot
from app.ids import new_ulid
from app.mcp_gateway import McpGateway, McpToolError
from app.models import (
    AuditEntry,
    ChangeSet,
    CompensationRef,
    PatchAction,
    VerificationResult,
    Violation,
)
from app.safety import audit
from app.safety.policy import count_writes_today, evaluate_action, redact_emails
from app.settings_store import get_user_settings

NEEDS_ATTENTION_MESSAGE = (
    "We couldn't finish undoing this fix. Check your calendar before doing anything else."
)


class PatchNotFoundError(LookupError):
    """Raised when a patch id does not exist."""


class StaleGraphError(RuntimeError):
    """Raised when a patch's graph_version no longer matches current graph_version (P7)."""


class InvalidPatchStateError(RuntimeError):
    """Raised when a patch transition is invalid (e.g., double merge or revert before merge)."""


class PolicyBlockedError(PermissionError):
    """Raised when PolicyGate denies an action."""


class ApprovalRequiredError(PermissionError):
    """Raised when an action marked 'ask' lacks explicit user approval."""


class MergeVerificationError(RuntimeError):
    """Raised when shadow-world re-verification fails before merge execution."""


class IrreversibleSettledError(RuntimeError):
    """Raised when attempting to revert a send that already finalized past its settle window."""


class NeedsAttentionLockError(RuntimeError):
    """Raised when a write touches items locked by a failed compensation (needs_attention)."""


class SendInProgressError(RuntimeError):
    """Raised when attempting to undo a send that is currently being delivered."""


class SendUncertainError(RuntimeError):
    """Raised when attempting to undo a send whose delivery outcome could not be confirmed."""


def _parse_utc(iso_str: str) -> datetime:
    dt = datetime.fromisoformat(iso_str)
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def resolve_placeholders(value: Any, result: dict[str, Any]) -> Any:
    """Resolve ``$result.<field>`` placeholders in compensation args using a tool result."""
    if isinstance(value, str) and value.startswith("$result."):
        field = value[len("$result.") :]
        return result.get(field, value)
    if isinstance(value, dict):
        mapping = cast(dict[Any, Any], value)
        return {str(k): resolve_placeholders(v, result) for k, v in mapping.items()}
    if isinstance(value, list):
        items = cast(list[Any], value)
        return [resolve_placeholders(v, result) for v in items]
    return value


def build_resolved_compensation(
    act: PatchAction,
    result: dict[str, Any],
) -> CompensationRef | None:
    """Build a resolved CompensationRef, adding move preconditions for calendar_move_event."""
    if act.compensation is None:
        return None
    resolved_args = cast(dict[str, Any], resolve_placeholders(act.compensation.args, result))
    if act.tool == "calendar_move_event":
        if "start" in result and "end" in result:
            resolved_args["expected_start"] = str(result["start"])
            resolved_args["expected_end"] = str(result["end"])
    return CompensationRef(tool=act.compensation.tool, args=resolved_args)


def extract_entity_ids_from_actions(actions: list[PatchAction]) -> set[str]:
    """Collect target workspace entity IDs (event_id, draft_id, send_id) touched by actions."""
    entities: set[str] = set()
    for act in actions:
        for source in (act.args, act.compensation.args if act.compensation is not None else {}):
            for key in ("event_id", "draft_id", "send_id"):
                val = source.get(key)
                if isinstance(val, str) and val.strip() and not val.startswith("$"):
                    entities.add(val.strip())
    return entities


def get_locked_entities_map(lifelint_db: Path) -> dict[str, str]:
    """Return ``{entity_id: patch_id}`` for every patch currently in ``needs_attention``."""
    locked: dict[str, str] = {}
    with connect(lifelint_db) as conn:
        rows = conn.execute(
            "SELECT id, locked_entity_ids FROM patches WHERE status = 'needs_attention'"
        ).fetchall()
    for row in rows:
        pid = str(row["id"])
        raw = row["locked_entity_ids"]
        if not raw:
            continue
        items = cast(list[Any], json.loads(str(raw)))
        for item in items:
            if isinstance(item, str) and item.strip():
                locked[item.strip()] = pid
    return locked


def _assert_not_locked_by_needs_attention(
    lifelint_db: Path,
    patch: ChangeSet,
    actions: list[PatchAction],
    *,
    ts: str,
    log_merge_rejected: bool,
) -> None:
    locked = get_locked_entities_map(lifelint_db)
    if not locked:
        return
    # A patch that itself is in needs_attention cannot be retried either.
    if patch.status == "needs_attention":
        if log_merge_rejected:
            _record_merge_rejected(
                lifelint_db,
                patch_id=patch.id,
                stage="needs_attention_lock",
                reason=NEEDS_ATTENTION_MESSAGE,
                ts=ts,
            )
        raise NeedsAttentionLockError(NEEDS_ATTENTION_MESSAGE)

    touched = extract_entity_ids_from_actions(actions)
    conflicts = sorted(eid for eid in touched if eid in locked)
    if conflicts:
        reason = (
            "We couldn't finish undoing an earlier fix for this item. "
            "Check your calendar before doing anything else."
        )
        if log_merge_rejected:
            _record_merge_rejected(
                lifelint_db,
                patch_id=patch.id,
                stage="needs_attention_lock",
                reason=reason,
                ts=ts,
            )
        raise NeedsAttentionLockError(reason)


def _build_action_audit_payload(patch_id: str, act: PatchAction, tool: str) -> dict[str, Any]:
    """Build non-PII executor audit payload, attributing draft actions by person_id."""
    payload: dict[str, Any] = {"patch_id": patch_id, "action_id": act.id, "tool": tool}
    if act.tool == "mail_create_draft":
        person_id = str(act.args.get("to_person_id") or "").strip()
        if person_id and "@" not in person_id:
            payload["to_person_id"] = person_id
    return payload


def _record_merge_rejected(
    lifelint_db: Path,
    *,
    patch_id: str,
    stage: str,
    reason: str,
    ts: str,
) -> None:
    audit.append(
        lifelint_db,
        actor="executor",
        event="merge.rejected",
        payload={"patch_id": patch_id, "stage": stage, "reason": redact_emails(reason)},
        ts=ts,
    )


def _max_audit_seq(lifelint_db: Path) -> int:
    with connect(lifelint_db) as conn:
        row = conn.execute("SELECT COALESCE(MAX(seq), 0) AS m FROM audit_log").fetchone()
    return int(row["m"]) if row is not None else 0


def _audit_since(lifelint_db: Path, min_seq: int) -> list[AuditEntry]:
    with connect(lifelint_db) as conn:
        rows = conn.execute(
            "SELECT seq, ts, actor, event, payload, prev_hash, hash "
            "FROM audit_log WHERE seq > ? ORDER BY seq ASC",
            (min_seq,),
        ).fetchall()
    return [
        AuditEntry(
            seq=int(r["seq"]),
            ts=str(r["ts"]),
            actor=r["actor"],
            event=str(r["event"]),
            payload=cast(dict[str, Any], json.loads(str(r["payload"]))),
            hash=str(r["hash"]),
            prev_hash=str(r["prev_hash"]),
        )
        for r in rows
    ]


def _state_rejection_message(patch_id: str, status: str) -> str:
    if status == "superseded":
        return f"Patch {patch_id} has been superseded by a new plan and cannot be merged."
    if status == "merged":
        return f"Patch {patch_id} has already been merged and cannot be merged twice."
    if status == "needs_attention":
        return NEEDS_ATTENTION_MESSAGE
    return f"Patch {patch_id} is '{status}' and cannot be merged."


def _format_verification_failure(
    patch: ChangeSet,
    verification: VerificationResult,
    before_violations: list[Violation],
    after_violations: list[Violation],
) -> str | None:
    before_sigs = {violation_signature(item) for item in before_violations}
    introduced = [item for item in after_violations if violation_signature(item) not in before_sigs]
    if introduced:
        noun = "problem" if len(introduced) == 1 else "problems"
        titles = "; ".join(item.title for item in introduced[:2])
        return (
            f"Edited fix creates {len(introduced)} new schedule {noun}: "
            f"{titles}. Adjust and test again before merging."
        )
    missing = [vid for vid in patch.violation_ids if vid not in verification.resolves]
    if missing:
        return (
            f"Edited fix no longer resolves the original snag ({len(missing)} unresolved). "
            "Adjust and test again before merging."
        )
    return None


@contextlib.asynccontextmanager
async def _lease_heartbeat_context(
    lifelint_db: Path,
    lease: ExecutorLease,
    *,
    clock: Clock,
) -> AsyncGenerator[None]:
    stop = asyncio.Event()
    current = lease

    async def _beat() -> None:
        nonlocal current
        while not stop.is_set():
            with contextlib.suppress(TimeoutError):
                await asyncio.wait_for(stop.wait(), timeout=HEARTBEAT_INTERVAL_SECONDS)
            if stop.is_set():
                break
            current = heartbeat_lease(lifelint_db, current, clock=clock)

    task = asyncio.create_task(_beat(), name="lifelint-lease-heartbeat")
    try:
        yield
    finally:
        stop.set()
        task.cancel()
        with contextlib.suppress(asyncio.CancelledError, Exception):
            await task


def record_needs_attention_in_tx(
    conn: sqlite3.Connection,
    *,
    patch_id: str,
    actions: list[PatchAction],
    lease_epoch: int,
    owner_id: str,
    comp_key: str,
    error_text: str,
    ts: str,
) -> None:
    """Mark patch needs_attention, lock affected items, and audit recovery.failed in one TX."""
    assert_lease_epoch_in_tx(conn, epoch=lease_epoch, owner_id=owner_id)
    safe_error = redact_emails(error_text)[:240]
    locked_ids = sorted(extract_entity_ids_from_actions(actions))
    conn.execute(
        "UPDATE merge_journal SET state = 'failed', error = ?, updated_at = ? "
        "WHERE idempotency_key = ?",
        (safe_error, ts, comp_key),
    )
    conn.execute(
        "UPDATE patches SET status = 'needs_attention', interrupted_reason = ?, "
        "locked_entity_ids = ? WHERE id = ?",
        (NEEDS_ATTENTION_MESSAGE, json.dumps(locked_ids), patch_id),
    )
    audit.append_in_tx(
        conn,
        actor="executor",
        event="recovery.failed",
        payload={
            "patch_id": patch_id,
            "reason": NEEDS_ATTENTION_MESSAGE,
            "error": safe_error,
        },
        ts=ts,
    )


class SagaExecutor:
    """Executes policy-cleared patches with WAL journal, fenced leases, and LIFO rollback."""

    def __init__(
        self,
        *,
        workspace_db: Path,
        lifelint_db: Path,
        gateway: McpGateway,
        now_iso: str,
        settle_clock: Clock | None = None,
        daily_write_budget: int = 12,
        include_focus_floor: bool = False,
        app_mode: str | None = None,
        send_late_tolerance_seconds: int | None = None,
    ) -> None:
        cfg = get_settings()
        self._workspace_db = workspace_db
        self._lifelint_db = lifelint_db
        self._gateway = gateway
        self._now_iso = to_utc_iso(now_iso)
        self._settle_clock = settle_clock if settle_clock is not None else get_system_clock()
        self._daily_write_budget = daily_write_budget
        self._include_focus_floor = include_focus_floor
        self._app_mode = app_mode if app_mode is not None else cfg.app_mode
        self._late_tolerance_seconds = (
            send_late_tolerance_seconds
            if send_late_tolerance_seconds is not None
            else cfg.send_late_tolerance_seconds
        )
        self._token = issue_write_token("saga_executor")

    async def merge_patch(
        self,
        patch_id: str,
        *,
        approved_action_ids: list[str] | None = None,
        edits: dict[str, dict[str, Any]] | None = None,
    ) -> tuple[str, list[PatchAction], list[AuditEntry]]:
        """Validate edits/policy/shadow/approvals, then execute with journal or compensate LIFO."""
        async with get_inproc_executor_lock(self._lifelint_db):
            return await self._merge_patch_locked(
                patch_id,
                approved_action_ids=approved_action_ids,
                edits=edits,
            )

    async def _merge_patch_locked(
        self,
        patch_id: str,
        *,
        approved_action_ids: list[str] | None,
        edits: dict[str, dict[str, Any]] | None,
    ) -> tuple[str, list[PatchAction], list[AuditEntry]]:
        approved_set = set(approved_action_ids or [])
        start_seq = _max_audit_seq(self._lifelint_db)

        patch = load_patch(self._lifelint_db, patch_id)
        if patch is None:
            reason = f"Patch not found: {patch_id}"
            _record_merge_rejected(
                self._lifelint_db,
                patch_id=patch_id,
                stage="lookup",
                reason=reason,
                ts=self._now_iso,
            )
            raise PatchNotFoundError(reason)

        if patch.status == "needs_attention":
            _record_merge_rejected(
                self._lifelint_db,
                patch_id=patch_id,
                stage="needs_attention_lock",
                reason=NEEDS_ATTENTION_MESSAGE,
                ts=self._now_iso,
            )
            raise NeedsAttentionLockError(NEEDS_ATTENTION_MESSAGE)

        if patch.status != "proposed":
            reason = _state_rejection_message(patch_id, patch.status)
            _record_merge_rejected(
                self._lifelint_db,
                patch_id=patch_id,
                stage="status",
                reason=reason,
                ts=self._now_iso,
            )
            raise InvalidPatchStateError(reason)

        current_gv = get_graph_version(self._lifelint_db)
        if patch.graph_version != current_gv:
            audit.append(
                self._lifelint_db,
                actor="policy",
                event="policy.deny",
                payload={
                    "patch_id": patch_id,
                    "rule": "P7",
                    "patch_graph_version": patch.graph_version,
                    "current_graph_version": current_gv,
                },
                ts=self._now_iso,
            )
            reason = (
                f"Patch {patch_id} is stale (graphVersion {patch.graph_version} != {current_gv}). "
                "Re-plan before merging."
            )
            _record_merge_rejected(
                self._lifelint_db,
                patch_id=patch_id,
                stage="policy_p7",
                reason=reason,
                ts=self._now_iso,
            )
            raise StaleGraphError(reason)

        world: WorldSnapshot | None = await load_world_snapshot(
            workspace_db=self._workspace_db,
            lifelint_db=self._lifelint_db,
            now_iso=self._now_iso,
            gateway=self._gateway,
        )
        if world is None:
            reason = "Cannot merge patch before running a scan."
            _record_merge_rejected(
                self._lifelint_db,
                patch_id=patch_id,
                stage="world",
                reason=reason,
                ts=self._now_iso,
            )
            raise InvalidPatchStateError(reason)

        try:
            edited_actions, provenance_by_action = validate_and_apply_patch_edits(patch, edits)
        except EditValidationError as exc:
            _record_merge_rejected(
                self._lifelint_db,
                patch_id=patch_id,
                stage="validation",
                reason=str(exc),
                ts=self._now_iso,
            )
            raise

        _assert_not_locked_by_needs_attention(
            self._lifelint_db,
            patch,
            edited_actions,
            ts=self._now_iso,
            log_merge_rejected=True,
        )

        edited_fields_by_action: dict[str, list[str]] = {}
        if edits:
            for act in patch.actions:
                raw_patch = edits.get(act.id)
                if raw_patch:
                    edited_fields_by_action[act.id] = list(raw_patch.keys())
        has_edits = bool(edited_fields_by_action)

        used_today = count_writes_today(self._lifelint_db, self._now_iso)
        prepared_actions: list[PatchAction] = []
        for idx, edited_action in enumerate(edited_actions):
            policy_res = evaluate_action(
                edited_action,
                world,
                patch_graph_version=patch.graph_version,
                current_graph_version=current_gv,
                daily_write_budget=self._daily_write_budget,
                writes_used_today=used_today + idx,
                arg_provenance=provenance_by_action.get(edited_action.id),
                prior_actions=prepared_actions,
                lifelint_db=self._lifelint_db,
            )
            checked = edited_action.model_copy(update={"policy": policy_res})
            prepared_actions.append(checked)
            if policy_res.decision == "deny":
                audit.append(
                    self._lifelint_db,
                    actor="policy",
                    event="policy.deny",
                    payload={
                        "patch_id": patch_id,
                        "action_id": checked.id,
                        "tool": checked.tool,
                        "reason": redact_emails(policy_res.reason),
                    },
                    ts=self._now_iso,
                )
                _record_merge_rejected(
                    self._lifelint_db,
                    patch_id=patch_id,
                    stage="policy",
                    reason=policy_res.reason,
                    ts=self._now_iso,
                )
                raise PolicyBlockedError(policy_res.reason)

        persisted_violations = list_persisted_violations(self._lifelint_db, scan_id=world.scan_id)
        _, id_by_sig = map_violations_to_persisted_ids([], persisted_violations)
        user_settings = get_user_settings(
            self._lifelint_db,
            fallback_focus_floor=self._include_focus_floor,
        )
        verification, _, before_violations, after_violations = verify_actions_detailed(
            world,
            prepared_actions,
            user_settings=user_settings,
            patch_prefix=f"merge_{patch_id}",
            id_by_signature=id_by_sig,
        )
        verify_err = _format_verification_failure(
            patch, verification, before_violations, after_violations
        )
        if verify_err is not None:
            _record_merge_rejected(
                self._lifelint_db,
                patch_id=patch_id,
                stage="verification",
                reason=verify_err,
                ts=self._now_iso,
            )
            raise MergeVerificationError(verify_err)

        for act in prepared_actions:
            if act.policy.decision == "ask" and act.id not in approved_set:
                reason = f"Approval required for step {act.seq} ({act.id}): {act.policy.reason}"
                _record_merge_rejected(
                    self._lifelint_db,
                    patch_id=patch_id,
                    stage="approval",
                    reason=reason,
                    ts=self._now_iso,
                )
                raise ApprovalRequiredError(reason)

        lease = acquire_lease(
            self._lifelint_db,
            self._workspace_db,
            clock=self._settle_clock,
        )
        try:
            async with _lease_heartbeat_context(self._lifelint_db, lease, clock=self._settle_clock):
                return await self._execute_merge_with_lease(
                    patch_id=patch_id,
                    world=world,
                    prepared_actions=prepared_actions,
                    edited_fields_by_action=edited_fields_by_action,
                    approved_set=approved_set,
                    has_edits=has_edits,
                    verification=verification,
                    patch_violation_ids=list(patch.violation_ids),
                    start_seq=start_seq,
                    lease=lease,
                )
        finally:
            release_lease(self._lifelint_db, lease)

    async def _execute_merge_with_lease(
        self,
        *,
        patch_id: str,
        world: WorldSnapshot,
        prepared_actions: list[PatchAction],
        edited_fields_by_action: dict[str, list[str]],
        approved_set: set[str],
        has_edits: bool,
        verification: VerificationResult,
        patch_violation_ids: list[str],
        start_seq: int,
        lease: ExecutorLease,
    ) -> tuple[str, list[PatchAction], list[AuditEntry]]:
        def _claim_and_audit(conn: sqlite3.Connection) -> bool:
            assert_lease_epoch_in_tx(conn, epoch=lease.epoch, owner_id=lease.owner_id)
            cur = conn.execute(
                "UPDATE patches SET status = 'merging', lease_epoch = ? "
                "WHERE id = ? AND status = 'proposed'",
                (lease.epoch, patch_id),
            )
            if cur.rowcount != 1:
                return False
            for act in prepared_actions:
                conn.execute(
                    "UPDATE patch_actions SET args = ?, policy = ? WHERE id = ?",
                    (
                        json.dumps(act.args),
                        json.dumps(act.policy.model_dump(by_alias=True)),
                        act.id,
                    ),
                )
                edited_fields = edited_fields_by_action.get(act.id)
                if edited_fields:
                    audit.append_in_tx(
                        conn,
                        actor="user",
                        event="user.edit",
                        payload={
                            "patch_id": patch_id,
                            "action_id": act.id,
                            "fields": edited_fields,
                        },
                        ts=self._now_iso,
                    )
                audit.append_in_tx(
                    conn,
                    actor="policy",
                    event=f"policy.{act.policy.decision}",
                    payload={
                        "patch_id": patch_id,
                        "action_id": act.id,
                        "tool": act.tool,
                        "reason": redact_emails(act.policy.reason),
                    },
                    ts=self._now_iso,
                )
                if act.policy.decision == "ask" or act.id in approved_set:
                    audit.append_in_tx(
                        conn,
                        actor="user",
                        event="user.approve",
                        payload={"patch_id": patch_id, "action_id": act.id, "tool": act.tool},
                        ts=self._now_iso,
                    )
            audit.append_in_tx(
                conn,
                actor="executor",
                event="merge.started",
                payload={
                    "patch_id": patch_id,
                    "action_count": len(prepared_actions),
                    "edited": has_edits,
                },
                ts=self._now_iso,
            )
            audit.append_in_tx(
                conn,
                actor="executor",
                event="executor.start",
                payload={"patch_id": patch_id, "action_count": len(prepared_actions)},
                ts=self._now_iso,
            )
            return True

        claimed = run_sqlite_write(
            self._lifelint_db,
            _claim_and_audit,
            operation="sqlite.merge_claim",
            clock=self._settle_clock,
            immediate=True,
        )
        if not claimed:
            reason = f"Patch {patch_id} is no longer proposed and cannot be merged twice."
            _record_merge_rejected(
                self._lifelint_db,
                patch_id=patch_id,
                stage="concurrency",
                reason=reason,
                ts=self._now_iso,
            )
            raise InvalidPatchStateError(reason)

        maybe_crash("merge_after_claim", app_mode=self._app_mode)

        fail_at_seq = get_fail_at_action_seq(app_mode=self._app_mode)
        comp_stack: list[tuple[PatchAction, CompensationRef]] = []
        updated_actions: list[PatchAction] = list(prepared_actions)

        try:
            for pos, act in enumerate(prepared_actions):
                if fail_at_seq is not None and act.seq == fail_at_seq:
                    raise RuntimeError(f"Injected fault before action {act.seq} ({act.tool})")

                fwd_key = forward_idempotency_key(patch_id, act.id)
                tool_args: dict[str, Any] = {
                    **act.args,
                    "idempotency_key": fwd_key,
                    "lease_epoch": lease.epoch,
                }
                args_hash = canonical_args_hash(act.args)
                journal_ts = self._settle_clock.now_utc_iso()
                journal_id = new_ulid(clock=self._settle_clock)
                unresolved_comp_json = (
                    json.dumps(act.compensation.model_dump(by_alias=True))
                    if act.compensation is not None
                    else None
                )

                def _write_intent(
                    conn: sqlite3.Connection,
                    *,
                    jid: str = journal_id,
                    a: PatchAction = act,
                    fkey: str = fwd_key,
                    ahash: str = args_hash,
                    cjson: str | None = unresolved_comp_json,
                    jts: str = journal_ts,
                ) -> None:
                    assert_lease_epoch_in_tx(conn, epoch=lease.epoch, owner_id=lease.owner_id)
                    conn.execute(
                        "INSERT INTO merge_journal "
                        "(id, patch_id, operation, action_id, seq, tool, idempotency_key, "
                        "args_hash, lease_epoch, state, result_json, compensation_json, error, "
                        "created_at, updated_at) "
                        "VALUES (?, ?, 'merge', ?, ?, ?, ?, ?, ?, 'intent', NULL, ?, NULL, ?, ?)",
                        (
                            jid,
                            patch_id,
                            a.id,
                            a.seq,
                            a.tool,
                            fkey,
                            ahash,
                            lease.epoch,
                            cjson,
                            jts,
                            jts,
                        ),
                    )

                run_sqlite_write(
                    self._lifelint_db,
                    _write_intent,
                    operation="sqlite.journal_merge_intent",
                    clock=self._settle_clock,
                    immediate=True,
                )
                maybe_crash(f"merge_after_intent:{act.seq}", app_mode=self._app_mode)

                result = await self._gateway.call_write_tool(
                    act.tool,
                    tool_args,
                    token=self._token,
                )
                maybe_crash(f"merge_after_mcp:{act.seq}", app_mode=self._app_mode)

                resolved_comp = build_resolved_compensation(act, result)
                if resolved_comp is not None:
                    comp_stack.append((act, resolved_comp))

                done_act = act.model_copy(update={"status": "done", "compensation": resolved_comp})
                updated_actions[pos] = done_act
                resolved_comp_json = (
                    json.dumps(resolved_comp.model_dump(by_alias=True))
                    if resolved_comp is not None
                    else None
                )
                result_json = json.dumps(result)
                applied_ts = self._settle_clock.now_utc_iso()

                def _mark_applied(
                    conn: sqlite3.Connection,
                    *,
                    a: PatchAction = act,
                    fkey: str = fwd_key,
                    cjson: str | None = resolved_comp_json,
                    rjson: str = result_json,
                    ats: str = applied_ts,
                    res: dict[str, Any] = result,
                ) -> None:
                    assert_lease_epoch_in_tx(conn, epoch=lease.epoch, owner_id=lease.owner_id)
                    conn.execute(
                        "UPDATE merge_journal SET state = 'applied', result_json = ?, "
                        "compensation_json = ?, updated_at = ? WHERE idempotency_key = ?",
                        (rjson, cjson, ats, fkey),
                    )
                    conn.execute(
                        "UPDATE patch_actions SET status = 'done', compensation = ?, result = ? "
                        "WHERE id = ?",
                        (cjson, rjson, a.id),
                    )
                    audit.append_in_tx(
                        conn,
                        actor="executor",
                        event="executor.step",
                        payload=_build_action_audit_payload(patch_id, a, a.tool),
                        ts=self._now_iso,
                    )
                    if a.tool == "mail_schedule_send":
                        audit.append_in_tx(
                            conn,
                            actor="system",
                            event="settle.scheduled",
                            payload={
                                "patch_id": patch_id,
                                "send_id": res.get("send_id"),
                                "due_at": res.get("due_at"),
                            },
                            ts=self._settle_clock.now_utc_iso(),
                        )

                run_sqlite_write(
                    self._lifelint_db,
                    _mark_applied,
                    operation="sqlite.journal_merge_applied",
                    clock=self._settle_clock,
                    immediate=True,
                )
                maybe_crash(f"merge_after_action_done:{act.seq}", app_mode=self._app_mode)

        except Exception as exc:
            err_msg = redact_emails(str(exc))

            def _record_fail(conn: sqlite3.Connection) -> None:
                assert_lease_epoch_in_tx(conn, epoch=lease.epoch, owner_id=lease.owner_id)
                audit.append_in_tx(
                    conn,
                    actor="executor",
                    event="executor.fail",
                    payload={"patch_id": patch_id, "error": err_msg},
                    ts=self._now_iso,
                )
                for idx, act in enumerate(updated_actions):
                    if act.status == "pending":
                        updated_actions[idx] = act.model_copy(update={"status": "failed"})
                        conn.execute(
                            "UPDATE patch_actions SET status = 'failed' WHERE id = ?",
                            (act.id,),
                        )
                        break

            run_sqlite_write(
                self._lifelint_db,
                _record_fail,
                operation="sqlite.merge_fail",
                clock=self._settle_clock,
                immediate=True,
            )

            # Unwind compensations in reverse (LIFO) order using canonical :comp key.
            for done_act, comp in reversed(comp_stack):
                comp_key = compensation_idempotency_key(patch_id, done_act.id)
                comp_args: dict[str, Any] = {
                    **comp.args,
                    "idempotency_key": comp_key,
                    "lease_epoch": lease.epoch,
                }
                comp_ts = self._settle_clock.now_utc_iso()
                comp_jid = new_ulid(clock=self._settle_clock)
                comp_hash = canonical_args_hash(comp.args)

                def _write_comp_intent(
                    conn: sqlite3.Connection,
                    *,
                    jid: str = comp_jid,
                    da: PatchAction = done_act,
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
                        "VALUES (?, ?, 'compensate', ?, ?, ?, ?, ?, ?, 'intent', NULL, ?, "
                        "NULL, ?, ?) "
                        "ON CONFLICT(idempotency_key) DO UPDATE SET "
                        "lease_epoch = excluded.lease_epoch, updated_at = excluded.updated_at",
                        (
                            jid,
                            patch_id,
                            da.id,
                            da.seq,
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
                    self._lifelint_db,
                    _write_comp_intent,
                    operation="sqlite.journal_comp_intent",
                    clock=self._settle_clock,
                    immediate=True,
                )
                maybe_crash(f"merge_during_compensate:{done_act.seq}", app_mode=self._app_mode)

                try:
                    if should_fail_compensation(done_act.seq, app_mode=self._app_mode):
                        raise McpToolError(f"Injected compensation failure at step {done_act.seq}")
                    await self._gateway.call_write_tool(
                        comp.tool,
                        comp_args,
                        token=self._token,
                    )
                except Exception as comp_exc:
                    # No retry loop: mark needs_attention and lock touched items.
                    def _mark_attention(
                        conn: sqlite3.Connection,
                        *,
                        ckey: str = comp_key,
                        cexc: Exception = comp_exc,
                    ) -> None:
                        record_needs_attention_in_tx(
                            conn,
                            patch_id=patch_id,
                            actions=updated_actions,
                            lease_epoch=lease.epoch,
                            owner_id=lease.owner_id,
                            comp_key=ckey,
                            error_text=str(cexc),
                            ts=self._settle_clock.now_utc_iso(),
                        )

                    run_sqlite_write(
                        self._lifelint_db,
                        _mark_attention,
                        operation="sqlite.merge_needs_attention",
                        clock=self._settle_clock,
                        immediate=True,
                    )
                    return (
                        "needs_attention",
                        updated_actions,
                        _audit_since(self._lifelint_db, start_seq),
                    )

                for idx, item in enumerate(updated_actions):
                    if item.id == done_act.id:
                        updated_actions[idx] = item.model_copy(update={"status": "compensated"})

                def _mark_comp_done(
                    conn: sqlite3.Connection,
                    *,
                    da: PatchAction = done_act,
                    c: CompensationRef = comp,
                    ckey: str = comp_key,
                ) -> None:
                    assert_lease_epoch_in_tx(conn, epoch=lease.epoch, owner_id=lease.owner_id)
                    conn.execute(
                        "UPDATE merge_journal SET state = 'applied', updated_at = ? "
                        "WHERE idempotency_key = ?",
                        (self._settle_clock.now_utc_iso(), ckey),
                    )
                    conn.execute(
                        "UPDATE patch_actions SET status = 'compensated' WHERE id = ?",
                        (da.id,),
                    )
                    audit.append_in_tx(
                        conn,
                        actor="executor",
                        event="executor.compensate",
                        payload=_build_action_audit_payload(patch_id, da, c.tool),
                        ts=self._now_iso,
                    )

                run_sqlite_write(
                    self._lifelint_db,
                    _mark_comp_done,
                    operation="sqlite.journal_comp_done",
                    clock=self._settle_clock,
                    immediate=True,
                )

            def _mark_failed(conn: sqlite3.Connection) -> None:
                assert_lease_epoch_in_tx(conn, epoch=lease.epoch, owner_id=lease.owner_id)
                conn.execute(
                    "UPDATE patches SET status = 'failed' WHERE id = ?",
                    (patch_id,),
                )

            run_sqlite_write(
                self._lifelint_db,
                _mark_failed,
                operation="sqlite.merge_mark_failed",
                clock=self._settle_clock,
                immediate=True,
            )
            return "failed", updated_actions, _audit_since(self._lifelint_db, start_seq)

        maybe_crash("merge_before_finalize", app_mode=self._app_mode)

        def _finalize_merged(conn: sqlite3.Connection) -> None:
            assert_lease_epoch_in_tx(conn, epoch=lease.epoch, owner_id=lease.owner_id)
            if has_edits:
                conn.execute(
                    "UPDATE patches SET status = 'merged', merged_at = ?, verification = ? "
                    "WHERE id = ?",
                    (
                        self._now_iso,
                        json.dumps(verification.model_dump(by_alias=True)),
                        patch_id,
                    ),
                )
            else:
                conn.execute(
                    "UPDATE patches SET status = 'merged', merged_at = ? WHERE id = ?",
                    (self._now_iso, patch_id),
                )
            for vid in patch_violation_ids:
                conn.execute(
                    "UPDATE violations SET status = 'merged' WHERE id = ? AND scan_id = ?",
                    (vid, world.scan_id),
                )
            conn.execute("UPDATE graph_state SET graph_version = graph_version + 1 WHERE id = 1")
            gv_row = conn.execute("SELECT graph_version FROM graph_state WHERE id = 1").fetchone()
            new_gv = int(gv_row["graph_version"]) if gv_row is not None else 1
            audit.append_in_tx(
                conn,
                actor="executor",
                event="patch.merged",
                payload={"patch_id": patch_id, "graph_version": new_gv},
                ts=self._now_iso,
            )

        run_sqlite_write(
            self._lifelint_db,
            _finalize_merged,
            operation="sqlite.merge_finalize",
            clock=self._settle_clock,
            immediate=True,
        )
        return "merged", updated_actions, _audit_since(self._lifelint_db, start_seq)

    def _ensure_sends_cancellable(
        self,
        actions: list[PatchAction],
        *,
        now_iso: str,
    ) -> None:
        send_ids = [
            str(act.compensation.args["send_id"])
            for act in actions
            if act.compensation is not None
            and act.compensation.tool == "mail_cancel_send"
            and "send_id" in act.compensation.args
        ]
        draft_ids = [
            str(act.compensation.args["draft_id"])
            for act in actions
            if act.compensation is not None
            and act.compensation.tool == "mail_delete_draft"
            and "draft_id" in act.compensation.args
        ]
        if not send_ids and not draft_ids:
            return
        now_dt = _parse_utc(now_iso)
        with connect(self._workspace_db) as wconn:
            for send_id in send_ids:
                row = wconn.execute(
                    "SELECT state, due_at FROM sends WHERE id = ?",
                    (send_id,),
                ).fetchone()
                if row is None:
                    continue
                state = str(row["state"])
                if state == "sent":
                    raise IrreversibleSettledError(
                        "It was already sent. The settle window has closed and this message "
                        "can no longer be undone."
                    )
                if state == "sending":
                    raise SendInProgressError(
                        "This message is being sent right now and cannot be undone."
                    )
                if state == "uncertain":
                    raise SendUncertainError(
                        "We couldn't confirm whether this message was sent, so it cannot be "
                        "undone. Check your Sent folder before trying again."
                    )
                if state == "expired":
                    continue
                if state == "scheduled" and row["due_at"] is not None:
                    due_dt = _parse_utc(str(row["due_at"]))
                    if due_dt <= now_dt:
                        raise IrreversibleSettledError(
                            "It was already sent. The settle window has closed and this message "
                            "can no longer be undone."
                        )
            for draft_id in draft_ids:
                send_rows = wconn.execute(
                    "SELECT state, due_at FROM sends WHERE draft_id = ?",
                    (draft_id,),
                ).fetchall()
                for row in send_rows:
                    state = str(row["state"])
                    if state == "sent":
                        raise IrreversibleSettledError(
                            "It was already sent. A reply using this draft passed the settle "
                            "window and can no longer be undone."
                        )
                    if state == "sending":
                        raise SendInProgressError(
                            "A reply using this draft is being sent right now and cannot be undone."
                        )
                    if state == "uncertain":
                        raise SendUncertainError(
                            "We couldn't confirm whether a reply using this draft was sent, so "
                            "it cannot be undone. Check your Sent folder before trying again."
                        )
                    if state in ("expired", "cancelled"):
                        continue
                    if state == "scheduled":
                        if row["due_at"] is not None and _parse_utc(str(row["due_at"])) <= now_dt:
                            raise IrreversibleSettledError(
                                "It was already sent. A reply using this draft passed the settle "
                                "window and can no longer be undone."
                            )
                        raise InvalidPatchStateError(
                            "This draft is queued in a settle window. Cancel the scheduled send "
                            "before undoing the draft."
                        )

    async def revert_patch(
        self,
        patch_id: str,
        *,
        current_time_iso: str | None = None,
    ) -> str:
        """Run compensations in reverse order for a merged patch with journal and lease fencing."""
        async with get_inproc_executor_lock(self._lifelint_db):
            patch = load_patch(self._lifelint_db, patch_id)
            if patch is None:
                raise PatchNotFoundError(f"Patch not found: {patch_id}")
            if patch.status == "needs_attention":
                raise NeedsAttentionLockError(NEEDS_ATTENTION_MESSAGE)
            if patch.status != "merged":
                raise InvalidPatchStateError(
                    f"Patch {patch_id} is '{patch.status}' and cannot be reverted."
                )

            now = (
                current_time_iso
                if current_time_iso is not None
                else self._settle_clock.now_utc_iso()
            )
            finalize_due_sends(
                self._workspace_db,
                self._lifelint_db,
                current_time_iso=now,
                settle_clock=self._settle_clock,
                late_tolerance_seconds=self._late_tolerance_seconds,
                app_mode=self._app_mode,
            )

            done_with_comp = [
                act
                for act in sorted(patch.actions, key=lambda a: a.seq, reverse=True)
                if act.status == "done" and act.compensation is not None
            ]
            self._ensure_sends_cancellable(done_with_comp, now_iso=now)

            lease = acquire_lease(
                self._lifelint_db,
                self._workspace_db,
                clock=self._settle_clock,
            )
            try:
                async with _lease_heartbeat_context(
                    self._lifelint_db, lease, clock=self._settle_clock
                ):
                    return await self._execute_revert_with_lease(
                        patch=patch,
                        done_with_comp=done_with_comp,
                        now=now,
                        lease=lease,
                    )
            finally:
                release_lease(self._lifelint_db, lease)

    async def _execute_revert_with_lease(
        self,
        *,
        patch: ChangeSet,
        done_with_comp: list[PatchAction],
        now: str,
        lease: ExecutorLease,
    ) -> str:
        patch_id = patch.id

        def _claim_reverting(conn: sqlite3.Connection) -> bool:
            assert_lease_epoch_in_tx(conn, epoch=lease.epoch, owner_id=lease.owner_id)
            cur = conn.execute(
                "UPDATE patches SET status = 'reverting', lease_epoch = ? "
                "WHERE id = ? AND status = 'merged'",
                (lease.epoch, patch_id),
            )
            return cur.rowcount == 1

        if not run_sqlite_write(
            self._lifelint_db,
            _claim_reverting,
            operation="sqlite.revert_claim",
            clock=self._settle_clock,
            immediate=True,
        ):
            raise InvalidPatchStateError(
                f"Patch {patch_id} is no longer merged and cannot be reverted."
            )

        maybe_crash("revert_after_claim", app_mode=self._app_mode)

        for act in done_with_comp:
            comp = act.compensation
            assert comp is not None
            comp_key = compensation_idempotency_key(patch_id, act.id)
            comp_args: dict[str, Any] = {
                **comp.args,
                "idempotency_key": comp_key,
                "lease_epoch": lease.epoch,
            }
            comp_ts = self._settle_clock.now_utc_iso()
            comp_jid = new_ulid(clock=self._settle_clock)
            comp_hash = canonical_args_hash(comp.args)

            def _write_comp_intent(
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
                self._lifelint_db,
                _write_comp_intent,
                operation="sqlite.journal_revert_intent",
                clock=self._settle_clock,
                immediate=True,
            )
            maybe_crash(f"revert_after_intent:{act.seq}", app_mode=self._app_mode)

            try:
                if should_fail_compensation(act.seq, app_mode=self._app_mode):
                    raise McpToolError(f"Injected compensation failure at step {act.seq}")
                comp_result = await self._gateway.call_write_tool(
                    comp.tool,
                    comp_args,
                    token=self._token,
                )
            except McpToolError as exc:
                err_str = str(exc)
                if "SEND_IN_PROGRESS" in err_str:
                    raise SendInProgressError(
                        "This message is being sent right now and cannot be undone."
                    ) from exc
                if "SEND_UNCERTAIN" in err_str:
                    raise SendUncertainError(
                        "We couldn't confirm whether this message was sent, so it cannot be "
                        "undone. Check your Sent folder before trying again."
                    ) from exc
                if (
                    comp.tool == "mail_cancel_send"
                    and len(done_with_comp) == 1
                    and "EVENT_MODIFIED" not in err_str
                ):
                    # Restore merged status and raise SETTLE_ALREADY_SENT before any step changed.
                    def _restore_merged_and_audit(
                        conn: sqlite3.Connection,
                        *,
                        aid: str = act.id,
                        emsg: str = err_str,
                    ) -> None:
                        assert_lease_epoch_in_tx(conn, epoch=lease.epoch, owner_id=lease.owner_id)
                        conn.execute(
                            "UPDATE patches SET status = 'merged' "
                            "WHERE id = ? AND status = 'reverting'",
                            (patch_id,),
                        )
                        audit.append_in_tx(
                            conn,
                            actor="executor",
                            event="executor.fail",
                            payload={
                                "patch_id": patch_id,
                                "action_id": aid,
                                "error": redact_emails(emsg),
                            },
                            ts=now,
                        )

                    run_sqlite_write(
                        self._lifelint_db,
                        _restore_merged_and_audit,
                        operation="sqlite.revert_settled_restore",
                        clock=self._settle_clock,
                        immediate=True,
                    )
                    raise IrreversibleSettledError(
                        "It was already sent. The settle window has closed and this message "
                        "can no longer be undone."
                    ) from exc

                # Any other compensation failure (including EVENT_MODIFIED): needs_attention!
                def _mark_revert_attention(
                    conn: sqlite3.Connection,
                    *,
                    ckey: str = comp_key,
                    emsg: str = err_str,
                ) -> None:
                    record_needs_attention_in_tx(
                        conn,
                        patch_id=patch_id,
                        actions=patch.actions,
                        lease_epoch=lease.epoch,
                        owner_id=lease.owner_id,
                        comp_key=ckey,
                        error_text=emsg,
                        ts=self._settle_clock.now_utc_iso(),
                    )

                run_sqlite_write(
                    self._lifelint_db,
                    _mark_revert_attention,
                    operation="sqlite.revert_needs_attention",
                    clock=self._settle_clock,
                    immediate=True,
                )
                return "needs_attention"

            maybe_crash(f"revert_after_mcp:{act.seq}", app_mode=self._app_mode)
            was_expired = bool(comp_result.get("was_expired"))

            def _mark_action_comp(
                conn: sqlite3.Connection,
                *,
                a: PatchAction = act,
                c: CompensationRef = comp,
                ckey: str = comp_key,
                expired_flag: bool = was_expired,
            ) -> None:
                assert_lease_epoch_in_tx(conn, epoch=lease.epoch, owner_id=lease.owner_id)
                conn.execute(
                    "UPDATE merge_journal SET state = 'applied', updated_at = ? "
                    "WHERE idempotency_key = ?",
                    (self._settle_clock.now_utc_iso(), ckey),
                )
                conn.execute(
                    "UPDATE patch_actions SET status = 'compensated' "
                    "WHERE id = ? AND status = 'done'",
                    (a.id,),
                )
                audit.append_in_tx(
                    conn,
                    actor="executor",
                    event="executor.compensate",
                    payload=_build_action_audit_payload(patch_id, a, c.tool),
                    ts=now,
                )
                if c.tool == "mail_cancel_send" and not expired_flag:
                    audit.append_in_tx(
                        conn,
                        actor="system",
                        event="settle.cancelled",
                        payload={"patch_id": patch_id, "send_id": c.args.get("send_id")},
                        ts=now,
                    )

            run_sqlite_write(
                self._lifelint_db,
                _mark_action_comp,
                operation="sqlite.journal_revert_step_done",
                clock=self._settle_clock,
                immediate=True,
            )
            maybe_crash(f"revert_after_action_comp:{act.seq}", app_mode=self._app_mode)

        maybe_crash("revert_before_finalize", app_mode=self._app_mode)

        def _finalize_reverted(conn: sqlite3.Connection) -> None:
            assert_lease_epoch_in_tx(conn, epoch=lease.epoch, owner_id=lease.owner_id)
            cur = conn.execute(
                "UPDATE patches SET status = 'reverted', reverted_at = ? "
                "WHERE id = ? AND status = 'reverting'",
                (now, patch_id),
            )
            if cur.rowcount != 1:
                raise InvalidPatchStateError(
                    f"Patch {patch_id} is no longer reverting and cannot be finalized."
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
                actor="user",
                event="patch.reverted",
                payload={"patch_id": patch_id, "graph_version": new_gv},
                ts=now,
            )

        run_sqlite_write(
            self._lifelint_db,
            _finalize_reverted,
            operation="sqlite.revert_finalize",
            clock=self._settle_clock,
            immediate=True,
        )
        return "reverted"
