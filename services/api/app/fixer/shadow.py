"""Shadow-world verification applying candidate patch actions to a deep copy."""

from __future__ import annotations

import copy
from datetime import UTC, datetime, timedelta
from typing import Any

from app.graph.builder import compute_edges
from app.graph.queries import to_cal_events, week_days_for
from app.graph.world import DraftRecord, EventRecord, WorldSnapshot
from app.invariants.registry import run_invariants
from app.models import (
    ChangeSet,
    PatchAction,
    PatchPreviewDiff,
    PatchPreviewResponse,
    PolicyResult,
    PreviewWorldState,
    VerificationResult,
    Violation,
)
from app.safety.policy import evaluate_action
from app.safety.trust import Tagged
from app.settings_store import UserSettings


def apply_actions_to_shadow(
    world: WorldSnapshot,
    actions: list[PatchAction],
    *,
    patch_prefix: str = "shadow",
) -> WorldSnapshot:
    """Return a deep-copied WorldSnapshot with candidate PatchActions applied in memory."""
    shadow = copy.deepcopy(world)

    for idx, action in enumerate(actions, start=1):
        tool = action.tool
        args = action.args

        if tool == "calendar_create_event":
            shadow.events.append(
                EventRecord(
                    id=f"{patch_prefix}_ev_{idx}",
                    title=str(args["title"]),
                    start=str(args["start"]),
                    end=str(args["end"]),
                    location=args.get("location"),
                    attendees=[],
                    movable=True,
                    kind=str(args.get("kind", "work")),
                    created_by="lifelint",
                    linked_fact_id=args.get("linked_fact_id"),
                )
            )
        elif tool == "calendar_move_event":
            event_id = str(args["event_id"])
            for ev in shadow.events:
                if ev.id == event_id:
                    ev.start = str(args["start"])
                    ev.end = str(args["end"])
                    break
        elif tool == "calendar_create_reminder":
            at_dt = datetime.fromisoformat(str(args["at"])).astimezone(UTC)
            at_iso = at_dt.isoformat()
            end_iso = (at_dt + timedelta(minutes=15)).isoformat()
            shadow.events.append(
                EventRecord(
                    id=f"{patch_prefix}_rem_{idx}",
                    title=str(args["title"]),
                    start=at_iso,
                    end=end_iso,
                    location=None,
                    attendees=[],
                    movable=True,
                    kind="reminder",
                    created_by="lifelint",
                    linked_fact_id=args.get("linked_fact_id"),
                )
            )
        elif tool == "calendar_delete_event":
            event_id = str(args["event_id"])
            shadow.events = [ev for ev in shadow.events if ev.id != event_id]
        elif tool == "mail_create_draft":
            shadow.drafts.append(
                DraftRecord(
                    id=f"{patch_prefix}_draft_{idx}",
                    to_person_id=str(args["to_person_id"]),
                    subject=str(args["subject"]),
                    body=str(args["body"]),
                    created_at=shadow.now,
                )
            )
        elif tool == "mail_delete_draft":
            draft_id = str(args["draft_id"])
            shadow.drafts = [d for d in shadow.drafts if d.id != draft_id]

    shadow.edges = compute_edges(shadow.facts, shadow.events)
    return shadow


def violation_signature(v: Violation) -> tuple[str, tuple[str, ...]]:
    return (v.invariant, tuple(v.entity_ids))


def map_violations_to_persisted_ids(
    live_violations: list[Violation],
    persisted_violations: list[Violation],
) -> tuple[list[Violation], dict[tuple[str, tuple[str, ...]], str]]:
    """Map live invariant results onto persisted scan violation IDs by signature."""
    persisted_by_sig = {violation_signature(v): v for v in persisted_violations}
    id_by_sig = {sig: v.id for sig, v in persisted_by_sig.items()}

    max_num = 0
    for pv in persisted_violations:
        if pv.id.startswith("v_") and pv.id[2:].isdigit():
            max_num = max(max_num, int(pv.id[2:]))

    mapped: list[Violation] = []
    for item in live_violations:
        sig = violation_signature(item)
        existing_id = id_by_sig.get(sig)
        if existing_id is None:
            max_num += 1
            existing_id = f"v_{max_num:03d}"
            id_by_sig[sig] = existing_id
        mapped.append(item.model_copy(update={"id": existing_id}))
    return mapped, id_by_sig


def _compare_violations(
    before_violations: list[Violation],
    score_before: int,
    after_violations: list[Violation],
    score_after: int,
    id_by_signature: dict[tuple[str, tuple[str, ...]], str] | None = None,
) -> VerificationResult:
    sig_to_id = id_by_signature or {violation_signature(v): v.id for v in before_violations}
    before_sigs = {violation_signature(v) for v in before_violations}
    after_sigs = {violation_signature(v) for v in after_violations}

    resolves = [sig_to_id.get(sig, sig[0]) for sig in before_sigs if sig not in after_sigs]
    resolves.sort()
    introduces = [
        f"{v.invariant}:{','.join(v.entity_ids)}"
        for v in after_violations
        if violation_signature(v) not in before_sigs
    ]

    return VerificationResult(
        resolves=resolves,
        introduces=introduces,
        score_before=score_before,
        score_after=score_after,
    )


def verify_actions_detailed(
    world: WorldSnapshot,
    actions: list[PatchAction],
    *,
    include_focus_floor: bool = False,
    user_settings: UserSettings | None = None,
    patch_prefix: str = "shadow",
    id_by_signature: dict[tuple[str, tuple[str, ...]], str] | None = None,
) -> tuple[VerificationResult, WorldSnapshot, list[Violation], list[Violation]]:
    """Verify candidate actions on a shadow copy and also return before/after violations."""
    before_violations, score_before = run_invariants(
        world, include_focus_floor=include_focus_floor, user_settings=user_settings
    )
    shadow = apply_actions_to_shadow(world, actions, patch_prefix=patch_prefix)
    after_violations, score_after = run_invariants(
        shadow, include_focus_floor=include_focus_floor, user_settings=user_settings
    )

    return (
        _compare_violations(
            before_violations,
            score_before,
            after_violations,
            score_after,
            id_by_signature=id_by_signature,
        ),
        shadow,
        before_violations,
        after_violations,
    )


def verify_actions(
    world: WorldSnapshot,
    actions: list[PatchAction],
    *,
    include_focus_floor: bool = False,
    user_settings: UserSettings | None = None,
    patch_prefix: str = "shadow",
    id_by_signature: dict[tuple[str, tuple[str, ...]], str] | None = None,
) -> tuple[VerificationResult, WorldSnapshot]:
    """Verify candidate actions by applying them to a shadow copy and re-running invariants."""
    verification, shadow, _, _ = verify_actions_detailed(
        world,
        actions,
        include_focus_floor=include_focus_floor,
        user_settings=user_settings,
        patch_prefix=patch_prefix,
        id_by_signature=id_by_signature,
    )
    return verification, shadow


def _preserve_persisted_violations(
    violations: list[Violation],
    persisted_by_sig: dict[tuple[str, tuple[str, ...]], Violation],
    *,
    synthetic_prefix: str,
) -> list[Violation]:
    mapped: list[Violation] = []
    extra_idx = 1
    for item in violations:
        sig = violation_signature(item)
        matched = persisted_by_sig.get(sig)
        if matched is not None:
            mapped.append(matched.model_copy(update={"status": "open"}))
        else:
            mapped.append(item.model_copy(update={"id": f"{synthetic_prefix}_{extra_idx}"}))
            extra_idx += 1
    return mapped


def build_patch_preview(
    *,
    world: WorldSnapshot,
    patch: ChangeSet,
    all_patches: list[ChangeSet],
    persisted_violations: list[Violation],
    include_focus_floor: bool = False,
    user_settings: UserSettings | None = None,
    edited_actions: list[PatchAction] | None = None,
    provenance_by_action: dict[str, dict[str, Tagged[Any]]] | None = None,
    daily_write_budget: int = 12,
    writes_used_today: int = 0,
) -> PatchPreviewResponse:
    """Compute a read-only before/after week projection for `patch` on `world`."""
    persisted_by_sig = {violation_signature(v): v for v in persisted_violations}
    id_by_sig = {sig: v.id for sig, v in persisted_by_sig.items()}

    source_actions = edited_actions if edited_actions is not None else patch.actions
    evaluated_actions: list[PatchAction] = []
    action_policies: dict[str, PolicyResult] = {}
    for idx, raw_action in enumerate(source_actions):
        policy_res = evaluate_action(
            raw_action,
            world,
            patch_graph_version=patch.graph_version,
            current_graph_version=world.graph_version,
            daily_write_budget=daily_write_budget,
            writes_used_today=writes_used_today + idx,
            arg_provenance=(provenance_by_action or {}).get(raw_action.id),
            prior_actions=evaluated_actions,
        )
        checked = raw_action.model_copy(update={"policy": policy_res})
        evaluated_actions.append(checked)
        action_policies[checked.id] = policy_res

    raw_before_violations, score_before = run_invariants(
        world, include_focus_floor=include_focus_floor, user_settings=user_settings
    )
    shadow = apply_actions_to_shadow(world, evaluated_actions, patch_prefix=f"preview_{patch.id}")
    raw_after_violations, score_after = run_invariants(
        shadow, include_focus_floor=include_focus_floor, user_settings=user_settings
    )

    verification = _compare_violations(
        raw_before_violations,
        score_before,
        raw_after_violations,
        score_after,
        id_by_signature=id_by_sig,
    )

    before_violations = _preserve_persisted_violations(
        raw_before_violations,
        persisted_by_sig,
        synthetic_prefix=f"before_{patch.id}",
    )
    after_violations = _preserve_persisted_violations(
        raw_after_violations,
        persisted_by_sig,
        synthetic_prefix=f"preview_{patch.id}_v",
    )

    before_by_id = {ev.id: ev for ev in world.events}
    after_by_id = {ev.id: ev for ev in shadow.events}
    added_event_ids = [ev.id for ev in shadow.events if ev.id not in before_by_id]
    removed_event_ids = [ev.id for ev in world.events if ev.id not in after_by_id]
    moved_event_ids = [
        ev.id
        for ev in shadow.events
        if ev.id in before_by_id
        and (
            ev.start != before_by_id[ev.id].start
            or ev.end != before_by_id[ev.id].end
            or ev.location != before_by_id[ev.id].location
        )
    ]
    draft_count_added = max(0, len(shadow.drafts) - len(world.drafts))

    prior_proposed_patch_ids = [
        candidate.id
        for candidate in all_patches
        if candidate.status == "proposed"
        and candidate.graph_version == world.graph_version
        and candidate.id < patch.id
    ]
    active_tz = user_settings.timezone if user_settings is not None else None
    days = week_days_for(world.now, tz_name=active_tz)

    return PatchPreviewResponse(
        patch_id=patch.id,
        now=world.now,
        graph_version=world.graph_version,
        assumes_independent_world=True,
        prior_proposed_patch_ids=prior_proposed_patch_ids,
        before=PreviewWorldState(
            days=days,
            events=to_cal_events(world.events),
            score=score_before,
            violations=before_violations,
        ),
        after=PreviewWorldState(
            days=days,
            events=to_cal_events(shadow.events),
            score=score_after,
            violations=after_violations,
        ),
        verification=verification,
        diff=PatchPreviewDiff(
            added_event_ids=added_event_ids,
            moved_event_ids=moved_event_ids,
            removed_event_ids=removed_event_ids,
            draft_count_added=draft_count_added,
        ),
        actions=evaluated_actions,
        action_policies=action_policies,
    )
