"""Shadow-world verification applying candidate patch actions to a deep copy."""

from __future__ import annotations

import copy
from datetime import datetime, timedelta

from app.graph.builder import compute_edges
from app.graph.world import DraftRecord, EventRecord, WorldSnapshot
from app.invariants.registry import run_invariants
from app.models import PatchAction, VerificationResult, Violation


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
            at_iso = str(args["at"])
            end_iso = (datetime.fromisoformat(at_iso) + timedelta(minutes=15)).isoformat()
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


def verify_actions(
    world: WorldSnapshot,
    actions: list[PatchAction],
    *,
    include_focus_floor: bool = False,
    patch_prefix: str = "shadow",
    id_by_signature: dict[tuple[str, tuple[str, ...]], str] | None = None,
) -> tuple[VerificationResult, WorldSnapshot]:
    """Verify candidate actions by applying them to a shadow copy and re-running invariants."""
    before_violations, score_before = run_invariants(
        world, include_focus_floor=include_focus_floor
    )
    shadow = apply_actions_to_shadow(world, actions, patch_prefix=patch_prefix)
    after_violations, score_after = run_invariants(
        shadow, include_focus_floor=include_focus_floor
    )

    sig_to_id = id_by_signature or {violation_signature(v): v.id for v in before_violations}
    before_sigs = {violation_signature(v) for v in before_violations}
    after_sigs = {violation_signature(v) for v in after_violations}

    resolves = [
        sig_to_id.get(sig, sig[0])
        for sig in before_sigs
        if sig not in after_sigs
    ]
    resolves.sort()
    introduces = [
        f"{v.invariant}:{','.join(v.entity_ids)}"
        for v in after_violations
        if violation_signature(v) not in before_sigs
    ]

    return (
        VerificationResult(
            resolves=resolves,
            introduces=introduces,
            score_before=score_before,
            score_after=score_after,
        ),
        shadow,
    )
