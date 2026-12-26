"""Patch planning, grouping (<= 5 actions), and cumulative shadow verification."""

from __future__ import annotations

import copy
import json
from datetime import UTC, datetime, timedelta
from pathlib import Path

from app.clock import to_utc_iso
from app.db import connect, init_lifelint_db
from app.fixer.drafts import build_structured_draft, draft_topic_from_fact
from app.fixer.shadow import map_violations_to_persisted_ids, verify_actions
from app.fixer.solver import NewBlockRequest, ReservedInterval, solve_schedule
from app.graph.queries import list_persisted_violations
from app.graph.world import EventRecord, FactRecord, WorldSnapshot
from app.invariants.registry import run_invariants
from app.llm.provider import LLMProvider
from app.models import ChangeSet, CompensationRef, PatchAction, PolicyResult, Violation
from app.safety import audit
from app.safety.policy import evaluate_action
from app.settings_store import UserSettings, get_user_settings, parse_hhmm_to_minutes

MAX_ACTIONS_PER_PATCH = 5


def _chunk_actions(
    actions: list[PatchAction], size: int = MAX_ACTIONS_PER_PATCH
) -> list[list[PatchAction]]:
    if not actions:
        return []
    return [actions[i : i + size] for i in range(0, len(actions), size)]


def _fact_by_id(world: WorldSnapshot) -> dict[str, FactRecord]:
    return {f.id: f for f in world.facts}


def _event_by_id(world: WorldSnapshot) -> dict[str, EventRecord]:
    return {e.id: e for e in world.events}


def _build_policy_action(
    *,
    action_id: str,
    seq: int,
    tool: str,
    args: dict[str, object],
    risk: str,
    rationale: str,
    compensation: CompensationRef | None,
    world: WorldSnapshot,
) -> PatchAction:
    candidate = PatchAction(
        id=action_id,
        seq=seq,
        tool=tool,
        args=args,
        risk=risk,  # type: ignore[arg-type]
        rationale=rationale,
        compensation=compensation,
        policy=PolicyResult(decision="allow", reason="pending"),
        status="pending",
    )
    policy_res = evaluate_action(candidate, world)
    return candidate.model_copy(update={"policy": policy_res})


def _plan_commitments_group(
    *,
    violations: list[Violation],
    world: WorldSnapshot,
    llm: LLMProvider,
    reserved: list[ReservedInterval],
    user_settings: UserSettings,
) -> list[PatchAction]:
    fact_map = _fact_by_id(world)
    requests: list[NewBlockRequest] = []
    req_facts: list[FactRecord] = []
    runway_min = user_settings.thresholds.deadline_runway_hours * 60
    promise_buf_min = user_settings.thresholds.promise_buffer_minutes

    for v in violations:
        for fid in v.entity_ids:
            fact = fact_map.get(fid)
            if fact and fact.due_at:
                runway = runway_min if v.invariant == "DEADLINE_RUNWAY" else promise_buf_min
                dur = fact.effort_min if fact.effort_min is not None else 60
                requests.append(
                    NewBlockRequest(
                        fact_id=fact.id,
                        title=f"Focus: {fact.text[:48]}",
                        duration_min=dur,
                        due_at=fact.due_at,
                        min_runway_min=runway,
                    )
                )
                req_facts.append(fact)

    if not requests:
        return []

    solved = solve_schedule(
        now_iso=world.now,
        events=world.events,
        new_blocks=requests,
        reserved=reserved,
        user_settings=user_settings,
    )

    actions: list[PatchAction] = []
    tz = user_settings.zone_info()
    if solved.feasible:
        for idx, block in enumerate(solved.new_blocks, start=1):
            start_dt = datetime.fromisoformat(block.start).astimezone(tz)
            end_dt = datetime.fromisoformat(block.end).astimezone(tz)
            dur_h = (end_dt - start_dt).total_seconds() / 3600.0
            actions.append(
                _build_policy_action(
                    action_id=f"a_{idx}",
                    seq=idx,
                    tool="calendar_create_event",
                    args={
                        "title": block.title,
                        "start": block.start,
                        "end": block.end,
                        "kind": "work",
                        "linked_fact_id": block.fact_id,
                    },
                    risk="reversible",
                    rationale=(
                        f"Schedules {dur_h:.1f}h free weekday block on "
                        f"{start_dt.strftime('%a %d %b %H:%M')}-{end_dt.strftime('%H:%M')}."
                    ),
                    compensation=CompensationRef(
                        tool="calendar_delete_event",
                        args={"event_id": "$result.event_id"},
                    ),
                    world=world,
                )
            )
        return actions

    # Infeasible ("no_slot"): create extension request drafts for trusted counterparties.
    for idx, fact in enumerate(req_facts, start=1):
        person = world.people.get(fact.counterparty_id) if fact.counterparty_id else None
        if person is None or not person.trusted:
            continue
        draft = build_structured_draft(
            llm=llm,
            person=person,
            topic=draft_topic_from_fact(fact),
            kind="reschedule",
            proposed_time="early next week",
        )
        actions.append(
            _build_policy_action(
                action_id=f"a_{idx}",
                seq=idx,
                tool="mail_create_draft",
                args={
                    "to_person_id": person.id,
                    "subject": draft["subject"],
                    "body": draft["body"],
                },
                risk="draft",
                rationale="No weekday slot fits before due time; drafted extension proposal.",
                compensation=CompensationRef(
                    tool="mail_delete_draft",
                    args={"draft_id": "$result.draft_id"},
                ),
                world=world,
            )
        )
    return actions


def _plan_calendar_collisions_group(
    *,
    violations: list[Violation],
    world: WorldSnapshot,
    llm: LLMProvider,
    reserved: list[ReservedInterval],
    user_settings: UserSettings,
) -> list[PatchAction]:
    ev_map = _event_by_id(world)
    movable_ids: set[str] = set()
    fixed_pairs: list[tuple[EventRecord, EventRecord]] = []

    for v in violations:
        pair = [ev_map[eid] for eid in v.entity_ids if eid in ev_map]
        if len(pair) < 2:
            continue
        ev_a, ev_b = pair[0], pair[1]
        if ev_b.movable:
            movable_ids.add(ev_b.id)
        elif ev_a.movable:
            movable_ids.add(ev_a.id)
        else:
            fixed_pairs.append((ev_a, ev_b))

    actions: list[PatchAction] = []
    seq = 1
    if movable_ids:
        solved = solve_schedule(
            now_iso=world.now,
            events=world.events,
            movable_ids=movable_ids,
            reserved=reserved,
            user_settings=user_settings,
        )
        if solved.feasible:
            tz = user_settings.zone_info()
            for mv in solved.moved_events:
                new_s = datetime.fromisoformat(mv.new_start).astimezone(tz)
                new_e = datetime.fromisoformat(mv.new_end).astimezone(tz)
                actions.append(
                    _build_policy_action(
                        action_id=f"a_{seq}",
                        seq=seq,
                        tool="calendar_move_event",
                        args={
                            "event_id": mv.event_id,
                            "start": mv.new_start,
                            "end": mv.new_end,
                        },
                        risk="reversible",
                        rationale=(
                            f"Shifts movable '{mv.title}' to "
                            f"{new_s.strftime('%a %H:%M')}-{new_e.strftime('%H:%M')} "
                            "with minimal displacement."
                        ),
                        compensation=CompensationRef(
                            tool="calendar_move_event",
                            args={
                                "event_id": mv.event_id,
                                "start": mv.old_start,
                                "end": mv.old_end,
                            },
                        ),
                        world=world,
                    )
                )
                seq += 1

    for ev_a, ev_b in fixed_pairs:
        attendees = [*ev_a.attendees, *ev_b.attendees]
        person = next(
            (
                world.people[pid]
                for pid in attendees
                if pid in world.people and world.people[pid].trusted
            ),
            None,
        )
        if person is None:
            continue
        draft = build_structured_draft(
            llm=llm,
            person=person,
            topic=f"{ev_a.title} / {ev_b.title}",
            kind="reschedule",
            proposed_time="an alternate weekday slot",
        )
        actions.append(
            _build_policy_action(
                action_id=f"a_{seq}",
                seq=seq,
                tool="mail_create_draft",
                args={
                    "to_person_id": person.id,
                    "subject": draft["subject"],
                    "body": draft["body"],
                },
                risk="draft",
                rationale="Both conflicting events are immovable; drafted reschedule note.",
                compensation=CompensationRef(
                    tool="mail_delete_draft",
                    args={"draft_id": "$result.draft_id"},
                ),
                world=world,
            )
        )
        seq += 1

    return actions


def _plan_date_disagreement_group(
    *,
    violations: list[Violation],
    world: WorldSnapshot,
    user_settings: UserSettings,
) -> list[PatchAction]:
    ev_map = _event_by_id(world)
    fact_map = _fact_by_id(world)
    tz = user_settings.zone_info()
    actions: list[PatchAction] = []

    for idx, v in enumerate(violations, start=1):
        ev = next((ev_map[eid] for eid in v.entity_ids if eid in ev_map), None)
        fact = next((fact_map[fid] for fid in v.entity_ids if fid in fact_map), None)
        if ev is None or fact is None or not fact.new_start:
            continue
        dur = datetime.fromisoformat(ev.end) - datetime.fromisoformat(ev.start)
        new_start_dt = datetime.fromisoformat(fact.new_start).astimezone(UTC)
        new_end_dt = new_start_dt + dur
        new_start_local = new_start_dt.astimezone(tz)
        actions.append(
            _build_policy_action(
                action_id=f"a_{idx}",
                seq=idx,
                tool="calendar_move_event",
                args={
                    "event_id": ev.id,
                    "start": new_start_dt.isoformat(),
                    "end": new_end_dt.isoformat(),
                },
                risk="reversible",
                rationale=(
                    f"Updates '{ev.title}' to {new_start_local.strftime('%a %d %b %H:%M')} "
                    "to match the email."
                ),
                compensation=CompensationRef(
                    tool="calendar_move_event",
                    args={
                        "event_id": ev.id,
                        "start": ev.start,
                        "end": ev.end,
                    },
                ),
                world=world,
            )
        )
    return actions


def _plan_renewal_and_deadline_group(
    *,
    violations: list[Violation],
    world: WorldSnapshot,
    llm: LLMProvider,
    reserved: list[ReservedInterval],
    user_settings: UserSettings,
) -> list[PatchAction]:
    fact_map = _fact_by_id(world)
    actions: list[PatchAction] = []
    seq = 1
    tz = user_settings.zone_info()
    now_dt = datetime.fromisoformat(world.now).astimezone(tz)
    lead_days = user_settings.thresholds.renewal_reminder_lead_days
    short_lead = min(2, lead_days)

    deadline_violations = [v for v in violations if v.invariant == "DEADLINE_RUNWAY"]
    renewal_violations = [v for v in violations if v.invariant == "RENEWAL_REMINDER"]

    for v in renewal_violations:
        fact = next((fact_map[fid] for fid in v.entity_ids if fid in fact_map), None)
        if fact is None or not fact.due_at:
            continue
        due_dt = datetime.fromisoformat(fact.due_at).astimezone(tz)
        lead = (
            timedelta(days=lead_days)
            if (due_dt - now_dt) >= timedelta(days=lead_days)
            else timedelta(days=short_lead)
        )
        target_dt = max(now_dt + timedelta(minutes=15), due_dt - lead)
        # Place reminder at the configured weekday start time if on a future day.
        if target_dt.date() > now_dt.date():
            wh = user_settings.working_hours_for_weekday(target_dt.weekday())
            start_min = parse_hhmm_to_minutes(wh.start) or (9 * 60)
            target_dt = target_dt.replace(
                hour=start_min // 60, minute=start_min % 60, second=0, microsecond=0
            )
        actions.append(
            _build_policy_action(
                action_id=f"a_{seq}",
                seq=seq,
                tool="calendar_create_reminder",
                args={
                    "title": f"Reminder: {fact.text[:48]}",
                    "at": target_dt.astimezone(UTC).isoformat(),
                    "linked_fact_id": fact.id,
                },
                risk="reversible",
                rationale=f"Sets renewal reminder on {target_dt.strftime('%a %d %b %H:%M')}.",
                compensation=CompensationRef(
                    tool="calendar_delete_event",
                    args={"event_id": "$result.event_id"},
                ),
                world=world,
            )
        )
        seq += 1

    if deadline_violations:
        dl_actions = _plan_commitments_group(
            violations=deadline_violations,
            world=world,
            llm=llm,
            reserved=reserved,
            user_settings=user_settings,
        )
        for act in dl_actions:
            actions.append(act.model_copy(update={"id": f"a_{seq}", "seq": seq}))
            seq += 1

    return actions


def _plan_unanswered_group(
    *,
    violations: list[Violation],
    world: WorldSnapshot,
    llm: LLMProvider,
) -> list[PatchAction]:
    fact_map = _fact_by_id(world)
    actions: list[PatchAction] = []

    for idx, v in enumerate(violations, start=1):
        fact = next((fact_map[fid] for fid in v.entity_ids if fid in fact_map), None)
        if fact is None or not fact.counterparty_id:
            continue
        person = world.people.get(fact.counterparty_id)
        if person is None:
            continue
        draft = build_structured_draft(
            llm=llm,
            person=person,
            topic=draft_topic_from_fact(fact),
            kind="reply",
        )
        actions.append(
            _build_policy_action(
                action_id=f"a_{idx}",
                seq=idx,
                tool="mail_create_draft",
                args={
                    "to_person_id": person.id,
                    "subject": draft["subject"],
                    "body": draft["body"],
                },
                risk="draft",
                rationale=f"Prepares a reply draft to {person.name} without sending.",
                compensation=CompensationRef(
                    tool="mail_delete_draft",
                    args={"draft_id": "$result.draft_id"},
                ),
                world=world,
            )
        )
    return actions


def _reserved_date_changes(
    violations: list[Violation],
    world: WorldSnapshot,
) -> list[ReservedInterval]:
    ev_map = _event_by_id(world)
    fact_map = _fact_by_id(world)
    reserved: list[ReservedInterval] = []
    for v in violations:
        if v.invariant != "DATE_DISAGREEMENT":
            continue
        ev = next((ev_map[eid] for eid in v.entity_ids if eid in ev_map), None)
        fact = next((fact_map[fid] for fid in v.entity_ids if fid in fact_map), None)
        if ev and fact and fact.new_start:
            dur = datetime.fromisoformat(ev.end) - datetime.fromisoformat(ev.start)
            new_s = datetime.fromisoformat(fact.new_start).astimezone(UTC)
            reserved.append(
                ReservedInterval(
                    start=new_s.isoformat(),
                    end=(new_s + dur).isoformat(),
                    location=ev.location,
                )
            )
    return reserved


def _build_groups(violations: list[Violation]) -> list[tuple[str, str, str, list[Violation]]]:
    groups: list[tuple[str, str, str, list[Violation]]] = []

    promises = [v for v in violations if v.invariant == "PROMISE_HAS_SLOT"]
    if promises:
        groups.append(
            (
                "promises",
                "Block time for promised deliverables",
                "Adds focus work blocks before each promised deadline without moving fixed events.",
                promises,
            )
        )

    collisions = [
        v for v in violations if v.invariant in ("NO_OVERLAP", "TRAVEL_BUFFER", "FOCUS_FLOOR")
    ]
    if collisions:
        groups.append(
            (
                "collisions",
                "Resolve Wednesday schedule and travel collisions",
                (
                    "Shifts movable events with minimal displacement to clear overlaps "
                    "and travel gaps."
                ),
                collisions,
            )
        )

    date_changes = [v for v in violations if v.invariant == "DATE_DISAGREEMENT"]
    if date_changes:
        groups.append(
            (
                "date_changes",
                "Sync rescheduled project review with email",
                "Moves the calendar event to the date stated in Prof. Mehta's email.",
                date_changes,
            )
        )

    runway = [v for v in violations if v.invariant in ("RENEWAL_REMINDER", "DEADLINE_RUNWAY")]
    if runway:
        groups.append(
            (
                "runway",
                "Set broadband reminder and scholarship work block",
                (
                    "Adds a 7-day renewal reminder and a 90-minute block before "
                    "the scholarship cutoff."
                ),
                runway,
            )
        )

    requests = [v for v in violations if v.invariant == "UNANSWERED_REQUEST"]
    if requests:
        groups.append(
            (
                "requests",
                "Draft reply to Neha's portfolio request",
                "Creates a reply draft from structured facts; nothing is sent automatically.",
                requests,
            )
        )

    return groups


def _next_patch_counter(lifelint_db: Path, *, delete_proposed: bool) -> int:
    with connect(lifelint_db) as conn:
        if delete_proposed:
            rows = conn.execute("SELECT id FROM patches WHERE status != 'proposed'").fetchall()
        else:
            rows = conn.execute("SELECT id FROM patches").fetchall()
    max_num = 0
    for row in rows:
        pid = str(row["id"])
        if pid.startswith("p_") and pid[2:].isdigit():
            max_num = max(max_num, int(pid[2:]))
    return max_num + 1


def _plan_group(
    *,
    kind: str,
    group_violations: list[Violation],
    world: WorldSnapshot,
    llm: LLMProvider,
    reserved: list[ReservedInterval],
    user_settings: UserSettings,
) -> list[PatchAction]:
    if kind == "promises":
        return _plan_commitments_group(
            violations=group_violations,
            world=world,
            llm=llm,
            reserved=reserved,
            user_settings=user_settings,
        )
    if kind == "collisions":
        return _plan_calendar_collisions_group(
            violations=group_violations,
            world=world,
            llm=llm,
            reserved=reserved,
            user_settings=user_settings,
        )
    if kind == "date_changes":
        return _plan_date_disagreement_group(
            violations=group_violations,
            world=world,
            user_settings=user_settings,
        )
    if kind == "runway":
        return _plan_renewal_and_deadline_group(
            violations=group_violations,
            world=world,
            llm=llm,
            reserved=reserved,
            user_settings=user_settings,
        )
    return _plan_unanswered_group(
        violations=group_violations,
        world=world,
        llm=llm,
    )


def plan_patches(
    *,
    world: WorldSnapshot,
    llm: LLMProvider,
    lifelint_db: Path,
    target_violation_ids: list[str] | None = None,
    include_focus_floor: bool = False,
    user_settings: UserSettings | None = None,
    replace_proposed: bool = True,
    supersede_proposed: bool = False,
) -> list[ChangeSet]:
    """Plan, cumulatively shadow-verify, and persist ChangeSets for open violations."""
    init_lifelint_db(lifelint_db)
    active_settings = (
        user_settings
        if user_settings is not None
        else get_user_settings(lifelint_db, fallback_focus_floor=include_focus_floor)
    )
    raw_open, _ = run_invariants(world, user_settings=active_settings)
    persisted_violations = list_persisted_violations(lifelint_db, scan_id=world.scan_id)
    all_open, id_by_sig = map_violations_to_persisted_ids(raw_open, persisted_violations)
    if target_violation_ids:
        wanted = set(target_violation_ids)
        selected = [v for v in all_open if v.id in wanted]
    else:
        selected = all_open

    groups = _build_groups(selected)
    reserved_for_date_moves = _reserved_date_changes(selected, world)

    cumulative_world = copy.deepcopy(world)
    patches: list[ChangeSet] = []
    delete_old = replace_proposed and not supersede_proposed
    patch_counter = _next_patch_counter(lifelint_db, delete_proposed=delete_old)

    for kind, title, summary, group_violations in groups:
        # Reserve DATE_DISAGREEMENT slots only before date_changes runs.
        active_reserved = reserved_for_date_moves if kind in ("promises", "collisions") else []
        actions = _plan_group(
            kind=kind,
            group_violations=group_violations,
            world=cumulative_world,
            llm=llm,
            reserved=active_reserved,
            user_settings=active_settings,
        )

        for chunk in _chunk_actions(actions, MAX_ACTIONS_PER_PATCH):
            patch_id = f"p_{patch_counter:03d}"
            normalized_chunk = [
                act.model_copy(update={"id": f"{patch_id}_a_{i}", "seq": i})
                for i, act in enumerate(chunk, start=1)
            ]
            verification, next_world = verify_actions(
                cumulative_world,
                normalized_chunk,
                user_settings=active_settings,
                patch_prefix=patch_id,
                id_by_signature=id_by_sig,
            )

            if verification.introduces:
                # Re-plan once holding newly touched windows aside before discarding.
                blocked = [
                    ReservedInterval(
                        start=str(a.args["start"]),
                        end=str(a.args["end"]),
                        location=(
                            a.args.get("location")
                            if isinstance(a.args.get("location"), str)
                            else None
                        ),
                    )
                    for a in normalized_chunk
                    if "start" in a.args and "end" in a.args
                ]
                replanned = _plan_group(
                    kind=kind,
                    group_violations=group_violations,
                    world=cumulative_world,
                    llm=llm,
                    reserved=[*active_reserved, *blocked],
                    user_settings=active_settings,
                )
                rechunk = replanned[:MAX_ACTIONS_PER_PATCH]
                normalized_chunk = [
                    act.model_copy(update={"id": f"{patch_id}_a_{i}", "seq": i})
                    for i, act in enumerate(rechunk, start=1)
                ]
                verification, next_world = verify_actions(
                    cumulative_world,
                    normalized_chunk,
                    user_settings=active_settings,
                    patch_prefix=patch_id,
                    id_by_signature=id_by_sig,
                )

            if verification.introduces or not normalized_chunk:
                audit.append(
                    lifelint_db,
                    actor="system",
                    event="patch.discarded",
                    payload={
                        "patch_id": patch_id,
                        "reason": "introduced_violations",
                        "introduces": verification.introduces,
                    },
                    ts=world.now,
                )
                continue

            cs = ChangeSet(
                id=patch_id,
                title=title,
                summary=summary,
                violation_ids=[v.id for v in group_violations],
                actions=normalized_chunk,
                verification=verification,
                graph_version=world.graph_version,
                status="proposed",
            )
            patches.append(cs)
            cumulative_world = next_world
            patch_counter += 1

    _persist_patches(
        lifelint_db,
        patches,
        world.now,
        graph_version=world.graph_version,
        replace_proposed=replace_proposed and not supersede_proposed,
        supersede_proposed=supersede_proposed,
    )
    return patches


def _persist_patches(
    lifelint_db: Path,
    patches: list[ChangeSet],
    now_iso: str,
    *,
    graph_version: int = 0,
    replace_proposed: bool = True,
    supersede_proposed: bool = False,
) -> None:
    superseded_ids: list[str] = []
    with connect(lifelint_db) as conn:
        if supersede_proposed:
            rows = conn.execute(
                "SELECT id FROM patches WHERE status = 'proposed' ORDER BY id ASC"
            ).fetchall()
            superseded_ids = [str(r["id"]) for r in rows]
            if superseded_ids:
                conn.execute("UPDATE patches SET status = 'superseded' WHERE status = 'proposed'")
        elif replace_proposed:
            conn.execute(
                "DELETE FROM patch_actions WHERE patch_id IN "
                "(SELECT id FROM patches WHERE status = 'proposed')"
            )
            conn.execute("DELETE FROM patches WHERE status = 'proposed'")
        for cs in patches:
            conn.execute(
                "INSERT INTO patches (id, violation_ids, title, summary, status, "
                "graph_version, verification, created_at, merged_at, reverted_at) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)",
                (
                    cs.id,
                    json.dumps(cs.violation_ids),
                    cs.title,
                    cs.summary,
                    cs.status,
                    cs.graph_version,
                    json.dumps(cs.verification.model_dump(by_alias=True)),
                    to_utc_iso(now_iso),
                ),
            )
            for act in cs.actions:
                conn.execute(
                    "INSERT INTO patch_actions (id, patch_id, seq, tool, args, risk, "
                    "rationale, compensation, policy, status, result) "
                    "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)",
                    (
                        act.id,
                        cs.id,
                        act.seq,
                        act.tool,
                        json.dumps(act.args),
                        act.risk,
                        act.rationale,
                        json.dumps(act.compensation.model_dump(by_alias=True))
                        if act.compensation
                        else None,
                        json.dumps(act.policy.model_dump(by_alias=True)),
                        act.status,
                    ),
                )

    for cs in patches:
        audit.append(
            lifelint_db,
            actor="system",
            event="patch.proposed",
            payload={
                "patch_id": cs.id,
                "violation_ids": cs.violation_ids,
                "action_count": len(cs.actions),
            },
            ts=now_iso,
        )
        audit.append(
            lifelint_db,
            actor="system",
            event="patch.verified",
            payload={
                "patch_id": cs.id,
                "resolves": cs.verification.resolves,
                "introduces": cs.verification.introduces,
                "score_before": cs.verification.score_before,
                "score_after": cs.verification.score_after,
            },
            ts=now_iso,
        )

    if supersede_proposed:
        audit.append(
            lifelint_db,
            actor="system",
            event="patches.replanned",
            payload={
                "graph_version": graph_version,
                "superseded_ids": superseded_ids,
                "patch_ids": [cs.id for cs in patches],
            },
            ts=now_iso,
        )
