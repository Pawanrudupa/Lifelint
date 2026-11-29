"""Deterministic severity classification, travel matrix, and health score computation."""

from __future__ import annotations

from datetime import datetime

from app.models import Severity, Violation

TRAVEL_MINUTES: dict[tuple[str, str], int] = {
    ("Indiranagar Studio", "Koramangala Cafe"): 40,
    ("Koramangala Cafe", "Indiranagar Studio"): 40,
    ("Indiranagar Studio", "Campus"): 60,
    ("Campus", "Indiranagar Studio"): 60,
    ("Koramangala Cafe", "Campus"): 45,
    ("Campus", "Koramangala Cafe"): 45,
}

_SEVERITY_WEIGHTS: dict[Severity, int] = {
    "high": 12,
    "medium": 6,
    "low": 3,
}


def travel_minutes(loc_a: str | None, loc_b: str | None) -> int:
    """Return required travel time in minutes between two known locations.

    Online, None, identical, or unknown locations require 0 travel time.
    """
    if not loc_a or not loc_b:
        return 0
    a = loc_a.strip()
    b = loc_b.strip()
    if not a or not b or a == b or a.lower() == "online" or b.lower() == "online":
        return 0
    return TRAVEL_MINUTES.get((a, b), 0)


def due_severity(now_iso: str, due_iso: str | None) -> Severity:
    """Severity for promise, deadline, and renewal rules based on hours until due."""
    if due_iso is None:
        return "low"
    hours = (
        datetime.fromisoformat(due_iso) - datetime.fromisoformat(now_iso)
    ).total_seconds() / 3600.0
    if hours <= 96.0:
        return "high"
    if hours <= 144.0:
        return "medium"
    return "low"


def overlap_severity(now_iso: str, overlap_start_iso: str, any_fixed: bool) -> Severity:
    """Overlap is high when <= 48h away and includes at least one fixed event, else medium."""
    hours = (
        datetime.fromisoformat(overlap_start_iso) - datetime.fromisoformat(now_iso)
    ).total_seconds() / 3600.0
    if hours <= 48.0 and any_fixed:
        return "high"
    return "medium"


def travel_severity() -> Severity:
    return "medium"


def date_disagreement_severity() -> Severity:
    return "medium"


def unanswered_severity() -> Severity:
    return "low"


def focus_floor_severity() -> Severity:
    return "medium"


def count_by_severity(
    violations: list[Violation],
    *,
    open_only: bool = True,
) -> tuple[int, int, int]:
    """Return (high, medium, low) counts."""
    high = 0
    medium = 0
    low = 0
    for v in violations:
        if open_only and v.status not in ("open", "patched"):
            continue
        if v.severity == "high":
            high += 1
        elif v.severity == "medium":
            medium += 1
        else:
            low += 1
    return high, medium, low


def compute_score(violations: list[Violation], *, open_only: bool = True) -> int:
    """Compute health score: 100 - (12*high + 6*medium + 3*low), floored at 0."""
    high, medium, low = count_by_severity(violations, open_only=open_only)
    penalty = (
        _SEVERITY_WEIGHTS["high"] * high
        + _SEVERITY_WEIGHTS["medium"] * medium
        + _SEVERITY_WEIGHTS["low"] * low
    )
    return max(0, 100 - penalty)
