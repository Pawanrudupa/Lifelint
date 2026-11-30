"""SagaExecutor: policy-gated forward execution, LIFO compensation, and revert."""

from __future__ import annotations

import json
import os
from pathlib import Path
from typing import Any, cast

from app.db import bump_graph_version, connect, get_graph_version
from app.executor.guard import issue_write_token
from app.executor.settle import finalize_due_sends
from app.graph.queries import load_patch, load_world_snapshot
from app.mcp_gateway import McpGateway, McpToolError
from app.models import AuditEntry, CompensationRef, PatchAction
from app.safety import audit
from app.safety.policy import count_writes_today, evaluate_action

SAFE_EDIT_FIELDS = frozenset({"subject", "body", "title", "start", "end", "location", "at"})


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


class IrreversibleSettledError(RuntimeError):
    """Raised when attempting to revert a send that already finalized past its settle window."""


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


def _apply_safe_edits(
    action: PatchAction,
    edits: dict[str, dict[str, Any]] | None,
) -> tuple[PatchAction, dict[str, Any] | None]:
    if not edits or action.id not in edits:
        return action, None
    raw_patch = edits[action.id]
    applied: dict[str, Any] = {}
    new_args = dict(action.args)
    for key, val in raw_patch.items():
        if key not in SAFE_EDIT_FIELDS:
            raise PolicyBlockedError(
                f"Denied: field '{key}' cannot be edited on action {action.id}."
            )
        new_args[key] = val
        applied[key] = val
    return action.model_copy(update={"args": new_args}), applied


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


class SagaExecutor:
    """Executes policy-cleared patches sequentially and unwinds via LIFO compensations."""

    def __init__(
        self,
        *,
        workspace_db: Path,
        lifelint_db: Path,
        gateway: McpGateway,
        now_iso: str,
        daily_write_budget: int = 12,
    ) -> None:
        self._workspace_db = workspace_db
        self._lifelint_db = lifelint_db
        self._gateway = gateway
        self._now_iso = now_iso
        self._daily_write_budget = daily_write_budget
        self._token = issue_write_token("saga_executor")

    async def merge_patch(
        self,
        patch_id: str,
        *,
        approved_action_ids: list[str] | None = None,
        edits: dict[str, dict[str, Any]] | None = None,
    ) -> tuple[str, list[PatchAction], list[AuditEntry]]:
        """Validate policy & approvals, execute patch actions in order, or compensate LIFO."""
        approved_set = set(approved_action_ids or [])
        start_seq = _max_audit_seq(self._lifelint_db)

        patch = load_patch(self._lifelint_db, patch_id)
        if patch is None:
            raise PatchNotFoundError(f"Patch not found: {patch_id}")
        if patch.status != "proposed":
            raise InvalidPatchStateError(
                f"Patch {patch_id} is '{patch.status}' and cannot be merged."
            )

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
            raise StaleGraphError(
                f"Patch {patch_id} is stale (graphVersion {patch.graph_version} != {current_gv}). "
                "Re-plan before merging."
            )

        world = await load_world_snapshot(
            workspace_db=self._workspace_db,
            lifelint_db=self._lifelint_db,
            now_iso=self._now_iso,
            gateway=self._gateway,
        )
        if world is None:
            raise InvalidPatchStateError("Cannot merge patch before running a scan.")

        # Pre-flight edits + full PolicyGate evaluation (P1-P8) before any mutation.
        used_today = count_writes_today(self._lifelint_db, self._now_iso)
        prepared_actions: list[PatchAction] = []
        for idx, raw_action in enumerate(patch.actions):
            edited_action, applied_edit = _apply_safe_edits(raw_action, edits)
            if applied_edit:
                audit.append(
                    self._lifelint_db,
                    actor="user",
                    event="user.edit",
                    payload={
                        "patch_id": patch_id,
                        "action_id": edited_action.id,
                        "fields": list(applied_edit.keys()),
                    },
                    ts=self._now_iso,
                )

            policy_res = evaluate_action(
                edited_action,
                world,
                patch_graph_version=patch.graph_version,
                current_graph_version=current_gv,
                daily_write_budget=self._daily_write_budget,
                writes_used_today=used_today + idx,
                prior_actions=prepared_actions,
                lifelint_db=self._lifelint_db,
            )
            checked = edited_action.model_copy(update={"policy": policy_res})
            prepared_actions.append(checked)

            audit.append(
                self._lifelint_db,
                actor="policy",
                event=f"policy.{policy_res.decision}",
                payload={
                    "patch_id": patch_id,
                    "action_id": checked.id,
                    "tool": checked.tool,
                    "reason": policy_res.reason,
                },
                ts=self._now_iso,
            )

            if policy_res.decision == "deny":
                raise PolicyBlockedError(policy_res.reason)
            if policy_res.decision == "ask" and checked.id not in approved_set:
                raise ApprovalRequiredError(policy_res.reason)

        for act in prepared_actions:
            if act.policy.decision == "ask" or act.id in approved_set:
                audit.append(
                    self._lifelint_db,
                    actor="user",
                    event="user.approve",
                    payload={"patch_id": patch_id, "action_id": act.id, "tool": act.tool},
                    ts=self._now_iso,
                )

        # Persist any user edits and transition patch to 'merging'.
        with connect(self._lifelint_db) as conn:
            conn.execute(
                "UPDATE patches SET status = 'merging' WHERE id = ?",
                (patch_id,),
            )
            for act in prepared_actions:
                conn.execute(
                    "UPDATE patch_actions SET args = ?, policy = ? WHERE id = ?",
                    (
                        json.dumps(act.args),
                        json.dumps(act.policy.model_dump(by_alias=True)),
                        act.id,
                    ),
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
                    payload={"patch_id": patch_id, "action_id": act.id, "tool": act.tool},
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
                        ts=self._now_iso,
                    )

        except Exception as exc:
            audit.append(
                self._lifelint_db,
                actor="executor",
                event="executor.fail",
                payload={"patch_id": patch_id, "error": str(exc)},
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
                    payload={
                        "patch_id": patch_id,
                        "action_id": done_act.id,
                        "tool": comp.tool,
                    },
                    ts=self._now_iso,
                )

            with connect(self._lifelint_db) as conn:
                conn.execute(
                    "UPDATE patches SET status = 'failed' WHERE id = ?",
                    (patch_id,),
                )
            return "failed", updated_actions, _audit_since(self._lifelint_db, start_seq)

        with connect(self._lifelint_db) as conn:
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

    async def revert_patch(
        self,
        patch_id: str,
        *,
        current_time_iso: str | None = None,
    ) -> str:
        """Run compensations in reverse order for a merged patch."""
        now = current_time_iso or self._now_iso
        finalize_due_sends(self._workspace_db, self._lifelint_db, current_time_iso=now)

        patch = load_patch(self._lifelint_db, patch_id)
        if patch is None:
            raise PatchNotFoundError(f"Patch not found: {patch_id}")
        if patch.status != "merged":
            raise InvalidPatchStateError(
                f"Patch {patch_id} is '{patch.status}' and cannot be reverted."
            )

        done_with_comp = [
            act
            for act in sorted(patch.actions, key=lambda a: a.seq, reverse=True)
            if act.status == "done" and act.compensation is not None
        ]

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
                    payload={"patch_id": patch_id, "action_id": act.id, "error": str(exc)},
                    ts=now,
                )
                raise IrreversibleSettledError(
                    "Sent mail can no longer be undone after the settle window."
                ) from exc

            with connect(self._lifelint_db) as conn:
                conn.execute(
                    "UPDATE patch_actions SET status = 'compensated' WHERE id = ?",
                    (act.id,),
                )
            audit.append(
                self._lifelint_db,
                actor="executor",
                event="executor.compensate",
                payload={"patch_id": patch_id, "action_id": act.id, "tool": comp.tool},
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
            conn.execute(
                "UPDATE patches SET status = 'reverted', reverted_at = ? WHERE id = ?",
                (now, patch_id),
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
