"""SagaExecutor: policy-gated forward execution, LIFO compensation, and revert."""

from __future__ import annotations

import asyncio
import json
import os
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, cast
from weakref import WeakKeyDictionary

from app.clock import Clock, get_system_clock, to_utc_iso
from app.db import bump_graph_version, connect, get_graph_version
from app.executor.guard import issue_write_token
from app.executor.settle import finalize_due_sends
from app.fixer.edits import EditValidationError, validate_and_apply_patch_edits
from app.fixer.shadow import (
    map_violations_to_persisted_ids,
    verify_actions_detailed,
    violation_signature,
)
from app.graph.queries import list_persisted_violations, load_patch, load_world_snapshot
from app.graph.world import WorldSnapshot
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


_REVERT_LOCKS: WeakKeyDictionary[asyncio.AbstractEventLoop, dict[tuple[str, str], asyncio.Lock]] = (
    WeakKeyDictionary()
)


def _get_revert_lock(lifelint_db: Path, patch_id: str) -> asyncio.Lock:
    loop = asyncio.get_running_loop()
    locks = _REVERT_LOCKS.setdefault(loop, {})
    key = (str(lifelint_db.resolve()), patch_id)
    lock = locks.get(key)
    if lock is None:
        lock = asyncio.Lock()
        locks[key] = lock
    return lock


def _parse_utc(iso_str: str) -> datetime:
    dt = datetime.fromisoformat(iso_str)
    if dt.tzinfo is None:
        return dt.replace(tzinfo=UTC)
    return dt.astimezone(UTC)


def _resolve_placeholders(value: Any, result: dict[str, Any]) -> Any:
    if isinstance(value, str) and value.startswith("$result."):
        field = value[len("$result.") :]
        return result.get(field, value)
    if isinstance(value, dict):
        mapping = cast(dict[Any, Any], value)
        return {k: _resolve_placeholders(v, result) for k, v in mapping.items()}
    if isinstance(value, list):
        items = cast(list[Any], value)
        return [_resolve_placeholders(v, result) for v in items]
    return value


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
            payload=json.loads(str(r["payload"])),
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


class SagaExecutor:
    """Executes policy-cleared patches sequentially and unwinds via LIFO compensations."""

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
    ) -> None:
        self._workspace_db = workspace_db
        self._lifelint_db = lifelint_db
        self._gateway = gateway
        self._now_iso = to_utc_iso(now_iso)
        self._settle_clock = settle_clock if settle_clock is not None else get_system_clock()
        self._daily_write_budget = daily_write_budget
        self._include_focus_floor = include_focus_floor
        self._token = issue_write_token("saga_executor")

    async def merge_patch(
        self,
        patch_id: str,
        *,
        approved_action_ids: list[str] | None = None,
        edits: dict[str, dict[str, Any]] | None = None,
    ) -> tuple[str, list[PatchAction], list[AuditEntry]]:
        """Validate edits/policy/shadow/approvals, then execute or compensate LIFO."""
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

        # Step 1: validate every edit with the shared per-tool preview validator.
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

        edited_fields_by_action: dict[str, list[str]] = {}
        if edits:
            for act in patch.actions:
                raw_patch = edits.get(act.id)
                if raw_patch:
                    edited_fields_by_action[act.id] = list(raw_patch.keys())
        has_edits = bool(edited_fields_by_action)

        # Step 2: run PolicyGate (P1-P8) on every action using TRUSTED_USER provenance for edits.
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

        # Step 3: re-verify on a fresh shadow world (Safety Rule 6).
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

        # Step 4: verify explicit approval for every 'ask' action.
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

        # Step 5: atomic state claim ('proposed' -> 'merging') and persist edited action state.
        claimed = False
        with connect(self._lifelint_db) as conn:
            cur = conn.execute(
                "UPDATE patches SET status = 'merging' WHERE id = ? AND status = 'proposed'",
                (patch_id,),
            )
            claimed = cur.rowcount == 1
            if claimed:
                for act in prepared_actions:
                    conn.execute(
                        "UPDATE patch_actions SET args = ?, policy = ? WHERE id = ?",
                        (
                            json.dumps(act.args),
                            json.dumps(act.policy.model_dump(by_alias=True)),
                            act.id,
                        ),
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

        for act in prepared_actions:
            edited_fields = edited_fields_by_action.get(act.id)
            if edited_fields:
                audit.append(
                    self._lifelint_db,
                    actor="user",
                    event="user.edit",
                    payload={
                        "patch_id": patch_id,
                        "action_id": act.id,
                        "fields": edited_fields,
                    },
                    ts=self._now_iso,
                )
            audit.append(
                self._lifelint_db,
                actor="policy",
                event=f"policy.{act.policy.decision}",
                payload={
                    "patch_id": patch_id,
                    "action_id": act.id,
                    "tool": act.tool,
                    "reason": act.policy.reason,
                },
                ts=self._now_iso,
            )
            if act.policy.decision == "ask" or act.id in approved_set:
                audit.append(
                    self._lifelint_db,
                    actor="user",
                    event="user.approve",
                    payload={"patch_id": patch_id, "action_id": act.id, "tool": act.tool},
                    ts=self._now_iso,
                )

        audit.append(
            self._lifelint_db,
            actor="executor",
            event="merge.started",
            payload={
                "patch_id": patch_id,
                "action_count": len(prepared_actions),
                "edited": has_edits,
            },
            ts=self._now_iso,
        )
        audit.append(
            self._lifelint_db,
            actor="executor",
            event="executor.start",
            payload={"patch_id": patch_id, "action_count": len(prepared_actions)},
            ts=self._now_iso,
        )

        fail_at_raw = os.environ.get("FAIL_AT_ACTION", "").strip()
        fail_at_seq = int(fail_at_raw) if fail_at_raw.isdigit() else None

        comp_stack: list[tuple[PatchAction, CompensationRef]] = []
        updated_actions: list[PatchAction] = list(prepared_actions)

        try:
            for pos, act in enumerate(prepared_actions):
                if fail_at_seq is not None and act.seq == fail_at_seq:
                    raise RuntimeError(f"Injected fault before action {act.seq} ({act.tool})")

                tool_args = {**act.args, "idempotency_key": f"{patch_id}:{act.id}"}
                result = await self._gateway.call_write_tool(
                    act.tool,
                    tool_args,
                    token=self._token,
                )

                resolved_comp: CompensationRef | None = None
                if act.compensation is not None:
                    resolved_args = _resolve_placeholders(act.compensation.args, result)
                    resolved_comp = CompensationRef(
                        tool=act.compensation.tool,
                        args=resolved_args,
                    )
                    comp_stack.append((act, resolved_comp))

                done_act = act.model_copy(update={"status": "done", "compensation": resolved_comp})
                updated_actions[pos] = done_act

                with connect(self._lifelint_db) as conn:
                    conn.execute(
                        "UPDATE patch_actions SET status = 'done', compensation = ?, result = ? "
                        "WHERE id = ?",
                        (
                            json.dumps(resolved_comp.model_dump(by_alias=True))
                            if resolved_comp
                            else None,
                            json.dumps(result),
                            act.id,
                        ),
                    )

                audit.append(
                    self._lifelint_db,
                    actor="executor",
                    event="executor.step",
                    payload=_build_action_audit_payload(patch_id, act, act.tool),
                    ts=self._now_iso,
                )
                if act.tool == "mail_schedule_send":
                    audit.append(
                        self._lifelint_db,
                        actor="system",
                        event="settle.scheduled",
                        payload={
                            "patch_id": patch_id,
                            "send_id": result.get("send_id"),
                            "due_at": result.get("due_at"),
                        },
                        ts=self._settle_clock.now_utc_iso(),
                    )

        except Exception as exc:
            audit.append(
                self._lifelint_db,
                actor="executor",
                event="executor.fail",
                payload={"patch_id": patch_id, "error": redact_emails(str(exc))},
                ts=self._now_iso,
            )
            # Mark failed action if not yet done.
            for idx, act in enumerate(updated_actions):
                if act.status == "pending":
                    updated_actions[idx] = act.model_copy(update={"status": "failed"})
                    with connect(self._lifelint_db) as conn:
                        conn.execute(
                            "UPDATE patch_actions SET status = 'failed' WHERE id = ?",
                            (act.id,),
                        )
                    break

            # Unwind compensations in reverse (LIFO) order.
            for done_act, comp in reversed(comp_stack):
                comp_args = {**comp.args, "idempotency_key": f"{patch_id}:{done_act.id}:comp"}
                await self._gateway.call_write_tool(
                    comp.tool,
                    comp_args,
                    token=self._token,
                )
                for idx, item in enumerate(updated_actions):
                    if item.id == done_act.id:
                        updated_actions[idx] = item.model_copy(update={"status": "compensated"})
                with connect(self._lifelint_db) as conn:
                    conn.execute(
                        "UPDATE patch_actions SET status = 'compensated' WHERE id = ?",
                        (done_act.id,),
                    )
                audit.append(
                    self._lifelint_db,
                    actor="executor",
                    event="executor.compensate",
                    payload=_build_action_audit_payload(patch_id, done_act, comp.tool),
                    ts=self._now_iso,
                )

            with connect(self._lifelint_db) as conn:
                conn.execute(
                    "UPDATE patches SET status = 'failed' WHERE id = ?",
                    (patch_id,),
                )
            return "failed", updated_actions, _audit_since(self._lifelint_db, start_seq)

        with connect(self._lifelint_db) as conn:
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
            for vid in patch.violation_ids:
                conn.execute(
                    "UPDATE violations SET status = 'merged' WHERE id = ? AND scan_id = ?",
                    (vid, world.scan_id),
                )

        new_gv = bump_graph_version(self._lifelint_db)
        audit.append(
            self._lifelint_db,
            actor="executor",
            event="patch.merged",
            payload={"patch_id": patch_id, "graph_version": new_gv},
            ts=self._now_iso,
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
        """Run compensations in reverse order for a merged patch."""
        async with _get_revert_lock(self._lifelint_db, patch_id):
            patch = load_patch(self._lifelint_db, patch_id)
            if patch is None:
                raise PatchNotFoundError(f"Patch not found: {patch_id}")
            if patch.status != "merged":
                raise InvalidPatchStateError(
                    f"Patch {patch_id} is '{patch.status}' and cannot be reverted."
                )

            now = (
                current_time_iso
                if current_time_iso is not None
                else self._settle_clock.now_utc_iso()
            )
            finalize_due_sends(self._workspace_db, self._lifelint_db, current_time_iso=now)

            done_with_comp = [
                act
                for act in sorted(patch.actions, key=lambda a: a.seq, reverse=True)
                if act.status == "done" and act.compensation is not None
            ]
            self._ensure_sends_cancellable(done_with_comp, now_iso=now)

            for act in done_with_comp:
                comp = act.compensation
                assert comp is not None
                comp_args = {**comp.args, "idempotency_key": f"{patch_id}:{act.id}:revert"}
                try:
                    await self._gateway.call_write_tool(
                        comp.tool,
                        comp_args,
                        token=self._token,
                    )
                except McpToolError as exc:
                    audit.append(
                        self._lifelint_db,
                        actor="executor",
                        event="executor.fail",
                        payload={
                            "patch_id": patch_id,
                            "action_id": act.id,
                            "error": redact_emails(str(exc)),
                        },
                        ts=now,
                    )
                    raise IrreversibleSettledError(
                        "It was already sent. The settle window has closed and this message "
                        "can no longer be undone."
                    ) from exc

                with connect(self._lifelint_db) as conn:
                    conn.execute(
                        "UPDATE patch_actions SET status = 'compensated' "
                        "WHERE id = ? AND status = 'done'",
                        (act.id,),
                    )
                audit.append(
                    self._lifelint_db,
                    actor="executor",
                    event="executor.compensate",
                    payload=_build_action_audit_payload(patch_id, act, comp.tool),
                    ts=now,
                )
                if comp.tool == "mail_cancel_send":
                    audit.append(
                        self._lifelint_db,
                        actor="system",
                        event="settle.cancelled",
                        payload={"patch_id": patch_id, "send_id": comp.args.get("send_id")},
                        ts=now,
                    )

            with connect(self._lifelint_db) as conn:
                cur = conn.execute(
                    "UPDATE patches SET status = 'reverted', reverted_at = ? "
                    "WHERE id = ? AND status = 'merged'",
                    (now, patch_id),
                )
                if cur.rowcount != 1:
                    raise InvalidPatchStateError(
                        f"Patch {patch_id} is no longer merged and cannot be reverted."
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

            new_gv = bump_graph_version(self._lifelint_db)
            audit.append(
                self._lifelint_db,
                actor="user",
                event="patch.reverted",
                payload={"patch_id": patch_id, "graph_version": new_gv},
                ts=now,
            )
            return "reverted"
