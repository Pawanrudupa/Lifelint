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
from app.settings_store import UserSettings

_SEVERITY_ORDER: dict[Severity, int] = {"high": 0, "medium": 1, "low": 2}

_ALL_INVARIANTS: tuple[Invariant, ...] = (
    PromiseHasSlotInvariant(),
    DeadlineRunwayInvariant(),
    NoOverlapInvariant(),
    TravelBufferInvariant(),
    DateDisagreementInvariant(),
    RenewalReminderInvariant(),
    UnansweredRequestInvariant(),
    FocusFloorInvariant(),
)


def _resolve_settings(
    user_settings: UserSettings | None,
    include_focus_floor: bool | None,
) -> UserSettings:
    if user_settings is not None:
        return user_settings
    if include_focus_floor:
        rules = dict(UserSettings().rules)
        rules["FOCUS_FLOOR"] = True
        return UserSettings(rules=rules)
    return UserSettings()


def get_invariants(
    *,
    include_focus_floor: bool = False,
    user_settings: UserSettings | None = None,
) -> list[Invariant]:
    """Return all active invariant instances in deterministic order."""
    active = _resolve_settings(user_settings, include_focus_floor)
    return [rule for rule in _ALL_INVARIANTS if active.rules.get(rule.id, True)]


def run_invariants(
    world: WorldSnapshot,
    *,
    include_focus_floor: bool = False,
    user_settings: UserSettings | None = None,
) -> tuple[list[Violation], int]:
    """Run enabled invariants against world, assign deterministic IDs, and score."""
    active = _resolve_settings(user_settings, include_focus_floor)
    raw: list[Violation] = []
    for rule in get_invariants(user_settings=active):
        raw.extend(rule.check(world, user_settings=active))

    raw.sort(
        key=lambda v: (
            _SEVERITY_ORDER[v.severity],
            v.due_at or "9999-12-31T23:59:59+00:00",
            v.invariant,
            tuple(v.entity_ids),
        )
    )
    numbered = [v.model_copy(update={"id": f"v_{idx:03d}"}) for idx, v in enumerate(raw, start=1)]
    score = compute_score(numbered, open_only=True)
    return numbered, score
