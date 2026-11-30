"""OR-Tools CP-SAT minimal-change calendar solver on weekday 15-minute slots."""

# OR-Tools CpModel ships no Python type stubs.
# pyright: reportAttributeAccessIssue=false

from __future__ import annotations

import math
from dataclasses import dataclass, field
from datetime import date, datetime, time, timedelta

from ortools.sat.python import cp_model

from app.graph.world import EventRecord
from app.invariants.severity import travel_minutes

WORK_START_HOUR = 9
WORK_END_HOUR = 20
SLOT_MINUTES = 15
SLOTS_PER_DAY = (WORK_END_HOUR - WORK_START_HOUR) * 60 // SLOT_MINUTES  # 44


@dataclass(frozen=True)
class NewBlockRequest:
    """A commitment or deadline needing a new calendar work block."""

    fact_id: str
    title: str
    duration_min: int
    due_at: str
    min_runway_min: int = 60
    location: str | None = None


@dataclass(frozen=True)
class ReservedInterval:
    """An external interval (e.g., pending DATE_DISAGREEMENT move) to keep clear."""

    start: str
    end: str
    location: str | None = None


@dataclass
class ScheduledBlock:
    fact_id: str
    title: str
    start: str
    end: str
    location: str | None = None


@dataclass
class MovedEvent:
    event_id: str
    title: str
    old_start: str
    old_end: str
    new_start: str
    new_end: str


@dataclass
class SolveResult:
    feasible: bool
    reason: str = "ok"
    new_blocks: list[ScheduledBlock] = field(default_factory=list)
    moved_events: list[MovedEvent] = field(default_factory=list)
    displacement_slots: int = 0
    objective_value: int = 0


def travel_slots(loc_a: str | None, loc_b: str | None) -> int:
    """Round travel minutes UP to 15-minute slot units."""
    mins = travel_minutes(loc_a, loc_b)
    if mins <= 0:
        return 0
    return math.ceil(mins / SLOT_MINUTES)


def _build_weekday_grid(
    now_dt: datetime,
    events: list[EventRecord],
    new_blocks: list[NewBlockRequest],
    reserved: list[ReservedInterval],
) -> list[date]:
    dates: list[date] = [now_dt.date()]
    for ev in events:
        dates.append(datetime.fromisoformat(ev.start).date())
        dates.append(datetime.fromisoformat(ev.end).date())
    for nb in new_blocks:
        dates.append(datetime.fromisoformat(nb.due_at).date())
    for res in reserved:
        dates.append(datetime.fromisoformat(res.start).date())

    min_d = min(dates)
    max_d = max(max(dates), now_dt.date() + timedelta(days=10))
    weekdays: list[date] = []
    cur = min_d
    while cur <= max_d:
        if cur.weekday() < 5:
            weekdays.append(cur)
        cur += timedelta(days=1)
    return weekdays


def _dt_to_slot(
    dt: datetime,
    weekdays: list[date],
    *,
    is_upper_bound: bool = False,
    ceil_mode: bool = False,
) -> int:
    d = dt.date()
    if d in weekdays:
        day_idx = weekdays.index(d)
        mins = (dt.hour - WORK_START_HOUR) * 60 + dt.minute + (1 if dt.second > 0 else 0)
        if mins <= 0:
            return day_idx * SLOTS_PER_DAY
        if mins >= SLOTS_PER_DAY * SLOT_MINUTES:
            return (day_idx + 1) * SLOTS_PER_DAY
        slot_in_day = math.ceil(mins / SLOT_MINUTES) if ceil_mode else (mins // SLOT_MINUTES)
        return day_idx * SLOTS_PER_DAY + max(0, min(SLOTS_PER_DAY, slot_in_day))

    if is_upper_bound:
        # Weekend deadline/cutoff snaps back to the end of the preceding weekday (Friday 20:00).
        prior = [idx for idx, wd in enumerate(weekdays) if wd < d]
        if not prior:
            return 0
        return (prior[-1] + 1) * SLOTS_PER_DAY

    # Weekend lower bound snaps forward to the start of the next weekday (Monday 09:00).
    following = [idx for idx, wd in enumerate(weekdays) if wd > d]
    if not following:
        return len(weekdays) * SLOTS_PER_DAY
    return following[0] * SLOTS_PER_DAY


def _slot_range_to_iso(
    start_slot: int,
    duration_slots: int,
    weekdays: list[date],
    tzinfo: object,
) -> tuple[str, str]:
    day_idx = start_slot // SLOTS_PER_DAY
    slot_in_day = start_slot % SLOTS_PER_DAY
    day_date = weekdays[day_idx]
    day_origin = datetime.combine(day_date, time(WORK_START_HOUR, 0), tzinfo=tzinfo)  # type: ignore[arg-type]
    start_dt = day_origin + timedelta(minutes=slot_in_day * SLOT_MINUTES)
    end_dt = start_dt + timedelta(minutes=duration_slots * SLOT_MINUTES)
    return start_dt.isoformat(), end_dt.isoformat()


def solve_schedule(
    *,
    now_iso: str,
    events: list[EventRecord],
    new_blocks: list[NewBlockRequest] | None = None,
    movable_ids: set[str] | None = None,
    reserved: list[ReservedInterval] | None = None,
) -> SolveResult:
    """Solve minimal-displacement weekday schedule with OR-Tools CP-SAT."""
    new_blocks = new_blocks or []
    movable_ids = movable_ids or set()
    reserved = reserved or []

    now_dt = datetime.fromisoformat(now_iso)
    weekdays = _build_weekday_grid(now_dt, events, new_blocks, reserved)
    if not weekdays:
        return SolveResult(feasible=False, reason="no_slot")

    total_slots = len(weekdays) * SLOTS_PER_DAY
    now_slot = _dt_to_slot(now_dt, weekdays, is_upper_bound=False, ceil_mode=True)

    model = cp_model.CpModel()
    interval_nodes: list[
        tuple[str, cp_model.IntVar, cp_model.IntVar, cp_model.IntVar, str | None, bool]
    ] = []
    # Tuple fields: (id, start_var, end_var, day_var, location, is_fixed_constant)
    all_flexible_intervals: list[cp_model.IntervalVar] = []
    fixed_intervals: list[cp_model.IntervalVar] = []
    penalty_terms: list[cp_model.LinearExpr] = []
    displacement_vars: list[cp_model.IntVar] = []

    movable_specs: list[tuple[EventRecord, cp_model.IntVar, int]] = []
    new_specs: list[tuple[NewBlockRequest, cp_model.IntVar, int]] = []

    active_events = [ev for ev in events if ev.kind != "reminder"]

    for idx, ev in enumerate(active_events):
        ev_start_dt = datetime.fromisoformat(ev.start)
        ev_end_dt = datetime.fromisoformat(ev.end)
        dur_slots = max(
            1,
            math.ceil((ev_end_dt - ev_start_dt).total_seconds() / (60 * SLOT_MINUTES)),
        )
        orig_start_slot = _dt_to_slot(ev_start_dt, weekdays, is_upper_bound=False)
        orig_day = min(len(weekdays) - 1, orig_start_slot // SLOTS_PER_DAY)

        if ev.id in movable_ids and ev.movable:
            s_var = model.NewIntVar(now_slot, total_slots - dur_slots, f"mv_s_{idx}")
            e_var = model.NewIntVar(now_slot + dur_slots, total_slots, f"mv_e_{idx}")
            d_var = model.NewIntVar(0, len(weekdays) - 1, f"mv_d_{idx}")
            iv = model.NewIntervalVar(s_var, dur_slots, e_var, f"mv_iv_{idx}")

            model.Add(s_var >= d_var * SLOTS_PER_DAY)
            model.Add(e_var <= (d_var + 1) * SLOTS_PER_DAY)

            disp = model.NewIntVar(0, total_slots, f"disp_{idx}")
            model.AddAbsEquality(disp, s_var - orig_start_slot)
            displacement_vars.append(disp)
            penalty_terms.append(10 * disp)

            all_flexible_intervals.append(iv)
            interval_nodes.append((ev.id, s_var, e_var, d_var, ev.location, False))
            movable_specs.append((ev, s_var, dur_slots))
        else:
            s_const = orig_start_slot
            e_const = min(total_slots, orig_start_slot + dur_slots)
            actual_dur = max(1, e_const - s_const)
            s_var = model.NewConstant(s_const)
            e_var = model.NewConstant(s_const + actual_dur)
            d_var = model.NewConstant(orig_day)
            iv = model.NewFixedSizeIntervalVar(s_const, actual_dur, f"fx_iv_{idx}")
            fixed_intervals.append(iv)
            interval_nodes.append((ev.id, s_var, e_var, d_var, ev.location, True))

    for idx, res in enumerate(reserved):
        rs = _dt_to_slot(datetime.fromisoformat(res.start), weekdays, is_upper_bound=False)
        re_ = _dt_to_slot(
            datetime.fromisoformat(res.end),
            weekdays,
            is_upper_bound=True,
            ceil_mode=True,
        )
        rd = max(1, re_ - rs)
        r_day = min(len(weekdays) - 1, rs // SLOTS_PER_DAY)
        s_var = model.NewConstant(rs)
        e_var = model.NewConstant(rs + rd)
        d_var = model.NewConstant(r_day)
        iv = model.NewFixedSizeIntervalVar(rs, rd, f"res_iv_{idx}")
        fixed_intervals.append(iv)
        interval_nodes.append((f"reserved_{idx}", s_var, e_var, d_var, res.location, True))

    for idx, nb in enumerate(new_blocks):
        dur_slots = max(1, math.ceil(nb.duration_min / SLOT_MINUTES))
        due_dt = datetime.fromisoformat(nb.due_at)
        cutoff_dt = due_dt - timedelta(minutes=nb.min_runway_min)
        max_end_slot = _dt_to_slot(cutoff_dt, weekdays, is_upper_bound=True)

        if max_end_slot - dur_slots < now_slot:
            return SolveResult(feasible=False, reason="no_slot")

        s_var = model.NewIntVar(now_slot, max_end_slot - dur_slots, f"nb_s_{idx}")
        e_var = model.NewIntVar(now_slot + dur_slots, max_end_slot, f"nb_e_{idx}")
        d_var = model.NewIntVar(0, len(weekdays) - 1, f"nb_d_{idx}")
        iv = model.NewIntervalVar(s_var, dur_slots, e_var, f"nb_iv_{idx}")

        model.Add(s_var >= d_var * SLOTS_PER_DAY)
        model.Add(e_var <= (d_var + 1) * SLOTS_PER_DAY)

        # Lateness defined as distance from (due - 24h).
        target_end_dt = due_dt - timedelta(hours=24)
        target_end_slot = max(
            now_slot + dur_slots,
            min(max_end_slot, _dt_to_slot(target_end_dt, weekdays, is_upper_bound=True)),
        )
        lateness = model.NewIntVar(0, total_slots, f"late_{idx}")
        model.AddAbsEquality(lateness, e_var - target_end_slot)
        penalty_terms.append(2 * lateness)

        # Gentle preference against afternoon deep-work slots (12:00+ -> slot_in_day >= 12).
        slot_in_day = model.NewIntVar(0, SLOTS_PER_DAY - 1, f"sid_{idx}")
        model.Add(slot_in_day == s_var - d_var * SLOTS_PER_DAY)
        is_afternoon = model.NewBoolVar(f"aft_{idx}")
        model.Add(slot_in_day >= 12).OnlyEnforceIf(is_afternoon)
        model.Add(slot_in_day < 12).OnlyEnforceIf(is_afternoon.Not())
        penalty_terms.append(is_afternoon)

        all_flexible_intervals.append(iv)
        interval_nodes.append((f"new_{nb.fact_id}", s_var, e_var, d_var, nb.location, False))
        new_specs.append((nb, s_var, dur_slots))

    # Flexible intervals must not overlap each other or any fixed/reserved interval,
    # while ignoring any pre-existing overlap between two already-fixed events.
    if len(all_flexible_intervals) > 1:
        model.AddNoOverlap(all_flexible_intervals)
    for flex_iv in all_flexible_intervals:
        for fixed_iv in fixed_intervals:
            model.AddNoOverlap([flex_iv, fixed_iv])

    # Hard travel buffer constraints for every same-day pair involving >=1 flexible interval.
    for i in range(len(interval_nodes)):
        id_a, s_a, e_a, d_a, loc_a, fixed_a = interval_nodes[i]
        for j in range(i + 1, len(interval_nodes)):
            id_b, s_b, e_b, d_b, loc_b, fixed_b = interval_nodes[j]
            if fixed_a and fixed_b:
                continue
            buf = travel_slots(loc_a, loc_b)
            if buf <= 0:
                continue

            same_day = model.NewBoolVar(f"sd_{i}_{j}")
            a_before_b = model.NewBoolVar(f"ab_{i}_{j}")
            model.Add(d_a == d_b).OnlyEnforceIf(same_day)
            model.Add(d_a != d_b).OnlyEnforceIf(same_day.Not())
            model.Add(e_a + buf <= s_b).OnlyEnforceIf([same_day, a_before_b])
            model.Add(e_b + buf <= s_a).OnlyEnforceIf([same_day, a_before_b.Not()])

    if penalty_terms:
        model.Minimize(sum(penalty_terms))

    solver = cp_model.CpSolver()
    solver.parameters.num_search_workers = 1
    solver.parameters.random_seed = 42
    status = solver.Solve(model)

    if status not in (cp_model.OPTIMAL, cp_model.FEASIBLE):
        return SolveResult(feasible=False, reason="no_slot")

    moved: list[MovedEvent] = []
    for ev, s_var, dur_slots in movable_specs:
        solved_start = solver.Value(s_var)
        new_start, new_end = _slot_range_to_iso(solved_start, dur_slots, weekdays, now_dt.tzinfo)
        if new_start != ev.start or new_end != ev.end:
            moved.append(
                MovedEvent(
                    event_id=ev.id,
                    title=ev.title,
                    old_start=ev.start,
                    old_end=ev.end,
                    new_start=new_start,
                    new_end=new_end,
                )
            )

    scheduled: list[ScheduledBlock] = []
    for nb, s_var, dur_slots in new_specs:
        solved_start = solver.Value(s_var)
        start_iso, end_iso = _slot_range_to_iso(solved_start, dur_slots, weekdays, now_dt.tzinfo)
        scheduled.append(
            ScheduledBlock(
                fact_id=nb.fact_id,
                title=nb.title,
                start=start_iso,
                end=end_iso,
                location=nb.location,
            )
        )

    total_disp = sum(solver.Value(dv) for dv in displacement_vars)
    return SolveResult(
        feasible=True,
        reason="ok",
        new_blocks=scheduled,
        moved_events=moved,
        displacement_slots=total_disp,
        objective_value=int(solver.ObjectiveValue()) if penalty_terms else 0,
    )
