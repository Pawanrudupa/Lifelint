"""Invariant registry executing enabled rules deterministically."""

from __future__ import annotations

from app.graph.world import WorldSnapshot
from app.invariants.base import Invariant
from app.invariants.rules_calendar import (
    FocusFloorInvariant,
    NoOverlapInvariant,
    TravelBufferInvariant,
)
from app.invariants.rules_commitments import (
    DeadlineRunwayInvariant,
    PromiseHasSlotInvariant,
)
from app.invariants.rules_mail_calendar import (
    DateDisagreementInvariant,
    RenewalReminderInvariant,
    UnansweredRequestInvariant,
)
from app.invariants.severity import compute_score
from app.models import Severity, Violation

_SEVERITY_ORDER: dict[Severity, int] = {"high": 0, "medium": 1, "low": 2}


def get_invariants(*, include_focus_floor: bool = False) -> list[Invariant]:
    """Return all active invariant instances in deterministic order."""
    rules: list[Invariant] = [
        PromiseHasSlotInvariant(),
        DeadlineRunwayInvariant(),
        NoOverlapInvariant(),
        TravelBufferInvariant(),
        DateDisagreementInvariant(),
        RenewalReminderInvariant(),
        UnansweredRequestInvariant(),
    ]
    if include_focus_floor:
        rules.append(FocusFloorInvariant())
    return rules


def run_invariants(
    world: WorldSnapshot,
    *,
    include_focus_floor: bool = False,
) -> tuple[list[Violation], int]:
    """Run enabled invariants against world, assign deterministic IDs, and score."""
    raw: list[Violation] = []
    for rule in get_invariants(include_focus_floor=include_focus_floor):
        raw.extend(rule.check(world))

    raw.sort(
        key=lambda v: (
            _SEVERITY_ORDER[v.severity],
            v.due_at or "9999-12-31T23:59:59+05:30",
            v.invariant,
            tuple(v.entity_ids),
        )
    )
    numbered = [
        v.model_copy(update={"id": f"v_{idx:03d}"})
        for idx, v in enumerate(raw, start=1)
    ]
    score = compute_score(numbered, open_only=True)
    return numbered, score
