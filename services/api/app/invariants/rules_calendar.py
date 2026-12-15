"""Calendar invariants: NO_OVERLAP, TRAVEL_BUFFER, and FOCUS_FLOOR."""

from __future__ import annotations

from collections import defaultdict
from datetime import datetime, timedelta

from app.graph.world import EventRecord, WorldSnapshot
from app.invariants.base import Invariant
from app.invariants.severity import (
    focus_floor_severity,
    overlap_severity,
    travel_minutes,
    travel_severity,
)
from app.models import Evidence, Violation
from app.settings_store import UserSettings


def _is_all_day(ev: EventRecord) -> bool:
    start_dt = datetime.fromisoformat(ev.start)
    end_dt = datetime.fromisoformat(ev.end)
    return (end_dt - start_dt) >= timedelta(hours=23)


class NoOverlapInvariant(Invariant):
    """No two non-all-day, non-reminder events may overlap in time."""

    id = "NO_OVERLAP"

    def check(
        self,
        world: WorldSnapshot,
        *,
        user_settings: UserSettings | None = None,
    ) -> list[Violation]:
        active = user_settings or UserSettings()
        tz = active.zone_info()
        timed = [ev for ev in world.events if ev.kind != "reminder" and not _is_all_day(ev)]
        timed.sort(key=lambda e: (e.start, e.end, e.id))
        violations: list[Violation] = []

        for i, ev_a in enumerate(timed):
            start_a = datetime.fromisoformat(ev_a.start)
            end_a = datetime.fromisoformat(ev_a.end)
            for ev_b in timed[i + 1 :]:
                start_b = datetime.fromisoformat(ev_b.start)
                end_b = datetime.fromisoformat(ev_b.end)
                if start_a < end_b and start_b < end_a:
                    overlap_start = max(start_a, start_b)
                    overlap_end = min(end_a, end_b)
                    overlap_min = int((overlap_end - overlap_start).total_seconds() // 60)
                    any_fixed = (not ev_a.movable) or (not ev_b.movable)
                    sa_disp = start_a.astimezone(tz)
                    ea_disp = end_a.astimezone(tz)
                    sb_disp = start_b.astimezone(tz)
                    eb_disp = end_b.astimezone(tz)
                    violations.append(
                        Violation(
                            id=f"tmp_{self.id}_{ev_a.id}_{ev_b.id}",
                            invariant=self.id,
                            severity=overlap_severity(
                                world.now, overlap_start.isoformat(), any_fixed
                            ),
                            title=f"{ev_a.title} overlaps {ev_b.title}",
                            explanation=(
                                f"{ev_a.title} ({sa_disp.strftime('%H:%M')}-"
                                f"{ea_disp.strftime('%H:%M')}) and {ev_b.title} "
                                f"({sb_disp.strftime('%H:%M')}-{eb_disp.strftime('%H:%M')}) "
                                f"overlap by {overlap_min} minutes."
                            ),
                            evidence=[
                                Evidence(
                                    source_type="event",
                                    source_id=ev_a.id,
                                    trust="untrusted",
                                ),
                                Evidence(
                                    source_type="event",
                                    source_id=ev_b.id,
                                    trust="untrusted",
                                ),
                            ],
                            entity_ids=[ev_a.id, ev_b.id],
                            due_at=overlap_start.isoformat(),
                            status="open",
                        )
                    )

        return violations


class TravelBufferInvariant(Invariant):
    """Non-overlapping same-day events in different places need sufficient travel buffer."""

    id = "TRAVEL_BUFFER"

    def check(
        self,
        world: WorldSnapshot,
        *,
        user_settings: UserSettings | None = None,
    ) -> list[Violation]:
        active = user_settings or UserSettings()
        tz = active.zone_info()
        by_day: dict[str, list[EventRecord]] = defaultdict(list)
        for ev in world.events:
            if ev.kind == "reminder" or _is_all_day(ev):
                continue
            day_key = datetime.fromisoformat(ev.start).astimezone(tz).date().isoformat()
            by_day[day_key].append(ev)

        violations: list[Violation] = []
        for day_key in sorted(by_day.keys()):
            day_events = sorted(by_day[day_key], key=lambda e: (e.start, e.end, e.id))
            for i in range(len(day_events) - 1):
                ev_a = day_events[i]
                ev_b = day_events[i + 1]
                start_a = datetime.fromisoformat(ev_a.start)
                end_a = datetime.fromisoformat(ev_a.end)
                start_b = datetime.fromisoformat(ev_b.start)
                end_b = datetime.fromisoformat(ev_b.end)

                # Skip travel check for overlapping pairs (handled by NO_OVERLAP).
                if start_a < end_b and start_b < end_a:
                    continue

                req_min = travel_minutes(ev_a.location, ev_b.location)
                if req_min <= 0:
                    continue

                gap_min = int((start_b - end_a).total_seconds() // 60)
                if gap_min < req_min:
                    ea_disp = end_a.astimezone(tz)
                    sb_disp = start_b.astimezone(tz)
                    violations.append(
                        Violation(
                            id=f"tmp_{self.id}_{ev_a.id}_{ev_b.id}",
                            invariant=self.id,
                            severity=travel_severity(),
                            title=(
                                f"Not enough travel time from {ev_a.location} to {ev_b.location}"
                            ),
                            explanation=(
                                f"{ev_a.title} ends at {ea_disp.strftime('%H:%M')} "
                                f"({ev_a.location}) and {ev_b.title} starts at "
                                f"{sb_disp.strftime('%H:%M')} ({ev_b.location}). "
                                f"Gap is {gap_min} min; travel takes {req_min} min."
                            ),
                            evidence=[
                                Evidence(
                                    source_type="event",
                                    source_id=ev_a.id,
                                    trust="untrusted",
                                ),
                                Evidence(
                                    source_type="event",
                                    source_id=ev_b.id,
                                    trust="untrusted",
                                ),
                            ],
                            entity_ids=[ev_a.id, ev_b.id],
                            due_at=ev_b.start,
                            status="open",
                        )
                    )

        return violations


class FocusFloorInvariant(Invariant):
    """Meetings on a single day should not exceed the configured focus-floor meeting limit."""

    id = "FOCUS_FLOOR"

    def check(
        self,
        world: WorldSnapshot,
        *,
        user_settings: UserSettings | None = None,
    ) -> list[Violation]:
        active = user_settings or UserSettings()
        tz = active.zone_info()
        limit_hours = active.thresholds.focus_floor_meeting_hours
        limit_min = limit_hours * 60

        by_day: dict[str, list[EventRecord]] = defaultdict(list)
        for ev in world.events:
            if ev.kind != "meeting" or _is_all_day(ev):
                continue
            day_key = datetime.fromisoformat(ev.start).astimezone(tz).date().isoformat()
            by_day[day_key].append(ev)

        violations: list[Violation] = []
        for day_key in sorted(by_day.keys()):
            day_meetings = sorted(by_day[day_key], key=lambda e: (e.start, e.id))
            total_min = sum(
                int(
                    (
                        datetime.fromisoformat(ev.end) - datetime.fromisoformat(ev.start)
                    ).total_seconds()
                    // 60
                )
                for ev in day_meetings
            )
            if total_min > limit_min:
                first_start = day_meetings[0].start
                hour_word = "hour" if limit_hours == 1 else "hours"
                violations.append(
                    Violation(
                        id=f"tmp_{self.id}_{day_key}",
                        invariant=self.id,
                        severity=focus_floor_severity(),
                        title=f"Over {limit_hours} {hour_word} of meetings on {day_key}",
                        explanation=(
                            f"{total_min} minutes of meetings scheduled on {day_key} "
                            f"(limit is {limit_min} minutes)."
                        ),
                        evidence=[
                            Evidence(source_type="event", source_id=ev.id, trust="untrusted")
                            for ev in day_meetings
                        ],
                        entity_ids=[ev.id for ev in day_meetings],
                        due_at=first_start,
                        status="open",
                    )
                )

        return violations
