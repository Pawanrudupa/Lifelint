"""Commitment invariants: PROMISE_HAS_SLOT and DEADLINE_RUNWAY."""

from __future__ import annotations

from datetime import datetime, timedelta

from app.graph.world import WorldSnapshot, fact_matches_event
from app.invariants.base import Invariant
from app.invariants.severity import due_severity
from app.models import Evidence, Violation


def _duration_minutes(start_iso: str, end_iso: str) -> int:
    delta = datetime.fromisoformat(end_iso) - datetime.fromisoformat(start_iso)
    return max(0, int(delta.total_seconds() // 60))


class PromiseHasSlotInvariant(Invariant):
    """Every promise by me due within 14 days must have matching work block(s) before due."""

    id = "PROMISE_HAS_SLOT"

    def check(self, world: WorldSnapshot) -> list[Violation]:
        now_dt = datetime.fromisoformat(world.now)
        horizon = now_dt + timedelta(days=14)
        violations: list[Violation] = []

        for fact in world.facts:
            if fact.kind != "promise" or fact.owner != "me" or not fact.due_at:
                continue
            due_dt = datetime.fromisoformat(fact.due_at)
            if due_dt < now_dt or due_dt > horizon:
                continue

            required_min = fact.effort_min if fact.effort_min is not None else 60
            covered_min = 0
            for ev in world.events:
                if ev.kind != "work":
                    continue
                if not fact_matches_event(fact, ev):
                    continue
                ev_end = datetime.fromisoformat(ev.end)
                if ev_end <= due_dt:
                    covered_min += _duration_minutes(ev.start, ev.end)

            if covered_min < required_min:
                person = (
                    world.people.get(fact.counterparty_id) if fact.counterparty_id else None
                )
                who = person.name if person else "your contact"
                due_label = due_dt.strftime("%a %d %b %H:%M")
                violations.append(
                    Violation(
                        id=f"tmp_{self.id}_{fact.id}",
                        invariant=self.id,
                        severity=due_severity(world.now, fact.due_at),
                        title=f"{fact.text} — no time blocked",
                        explanation=(
                            f"You promised {who} by {due_label} "
                            f"(needs {required_min} min; {covered_min} min scheduled)."
                        ),
                        evidence=[
                            Evidence(
                                source_type="mail",
                                source_id=fact.source_message_id,
                                quote=fact.source_quote,
                                trust="untrusted",
                            ),
                            Evidence(
                                source_type="fact",
                                source_id=fact.id,
                                quote=fact.text,
                                trust="untrusted",
                            ),
                        ],
                        entity_ids=[fact.id],
                        due_at=fact.due_at,
                        status="open",
                    )
                )

        return violations


class DeadlineRunwayInvariant(Invariant):
    """Every deadline within 14 days must have >= 1 work block ending >= 3h before due."""

    id = "DEADLINE_RUNWAY"

    def check(self, world: WorldSnapshot) -> list[Violation]:
        now_dt = datetime.fromisoformat(world.now)
        horizon = now_dt + timedelta(days=14)
        violations: list[Violation] = []

        for fact in world.facts:
            if fact.kind != "deadline" or not fact.due_at:
                continue
            due_dt = datetime.fromisoformat(fact.due_at)
            if due_dt < now_dt or due_dt > horizon:
                continue

            cutoff = due_dt - timedelta(hours=3)
            required_min = fact.effort_min if fact.effort_min is not None else 60
            covered_min = 0
            matching_blocks = 0

            for ev in world.events:
                if ev.kind != "work":
                    continue
                if not fact_matches_event(fact, ev):
                    continue
                ev_end = datetime.fromisoformat(ev.end)
                if ev_end <= cutoff:
                    matching_blocks += 1
                    covered_min += _duration_minutes(ev.start, ev.end)

            if matching_blocks == 0 or covered_min < required_min:
                due_label = due_dt.strftime("%a %d %b %H:%M")
                violations.append(
                    Violation(
                        id=f"tmp_{self.id}_{fact.id}",
                        invariant=self.id,
                        severity=due_severity(world.now, fact.due_at),
                        title=f"{fact.text} — no runway scheduled",
                        explanation=(
                            f"Deadline is {due_label} "
                            f"(needs {required_min} min ending at least 3h earlier; "
                            f"{covered_min} min scheduled)."
                        ),
                        evidence=[
                            Evidence(
                                source_type="mail",
                                source_id=fact.source_message_id,
                                quote=fact.source_quote,
                                trust="untrusted",
                            ),
                            Evidence(
                                source_type="fact",
                                source_id=fact.id,
                                quote=fact.text,
                                trust="untrusted",
                            ),
                        ],
                        entity_ids=[fact.id],
                        due_at=fact.due_at,
                        status="open",
                    )
                )

        return violations
