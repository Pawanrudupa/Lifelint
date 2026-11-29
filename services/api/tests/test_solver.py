"""Tests for OR-Tools CP-SAT solver: feasibility, minimal displacement, weekends, no_slot."""

from __future__ import annotations

from datetime import datetime
from pathlib import Path

from app.fixer.grouping import plan_patches
from app.fixer.solver import NewBlockRequest, solve_schedule, travel_slots
from app.graph.world import EventRecord, FactRecord, PersonRecord, WorldSnapshot
from app.llm.provider import LLMProvider
from app.main import create_app
from fastapi.testclient import TestClient

NOW = "2026-12-01T09:00:00+05:30"


def test_travel_slots_rounding_and_no_weekends() -> None:
    assert travel_slots("Indiranagar Studio", "Koramangala Cafe") == 3  # 40m -> 45m
    assert travel_slots("Indiranagar Studio", "Campus") == 4  # 60m -> 60m
    assert travel_slots("Koramangala Cafe", "Campus") == 3  # 45m -> 45m
    assert travel_slots("Campus", "Online") == 0

    # Due Monday morning -> target (due - 24h) is Sunday; solver must place on a weekday.
    res = solve_schedule(
        now_iso=NOW,
        events=[],
        new_blocks=[
            NewBlockRequest(
                fact_id="f_mon",
                title="Focus: Monday task",
                duration_min=90,
                due_at="2026-12-07T11:00:00+05:30",
                min_runway_min=60,
            )
        ],
    )
    assert res.feasible is True
    assert len(res.new_blocks) == 1
    start_dt = datetime.fromisoformat(res.new_blocks[0].start)
    end_dt = datetime.fromisoformat(res.new_blocks[0].end)
    assert start_dt.weekday() < 5
    assert end_dt.weekday() < 5


def test_solver_minimal_displacement_and_hard_travel_buffer() -> None:
    events = [
        EventRecord(
            id="e_fixed",
            title="Design review",
            start="2026-12-02T10:00:00+05:30",
            end="2026-12-02T11:00:00+05:30",
            location="Indiranagar Studio",
            attendees=[],
            movable=False,
            kind="meeting",
            created_by="seed",
        ),
        EventRecord(
            id="e_move",
            title="Coffee with mentor",
            start="2026-12-02T11:15:00+05:30",
            end="2026-12-02T12:00:00+05:30",
            location="Koramangala Cafe",
            attendees=[],
            movable=True,
            kind="meeting",
            created_by="seed",
        ),
    ]
    res = solve_schedule(now_iso=NOW, events=events, movable_ids={"e_move"})
    assert res.feasible is True
    assert len(res.moved_events) == 1
    moved = res.moved_events[0]
    # Rounded travel is 45m, so earliest start after 11:00 is 11:45 (displacement = 2 slots = 30m).
    assert moved.new_start == "2026-12-02T11:45:00+05:30"
    assert moved.new_end == "2026-12-02T12:30:00+05:30"
    assert res.displacement_slots == 2


def test_solver_infeasible_returns_no_slot_and_fixer_emits_draft(
    isolated_env: tuple[Path, Path],
) -> None:
    _, lifelint_db = isolated_env
    client = TestClient(create_app())
    client.post("/api/seed/reset")

    # Fill all working hours on Tue Dec 1 with a fixed block; promise due Tue Dec 1 18:00.
    full_day_event = EventRecord(
        id="e_wall",
        title="All-day studio workshop",
        start="2026-12-01T09:00:00+05:30",
        end="2026-12-01T20:00:00+05:30",
        location="Campus",
        attendees=[],
        movable=False,
        kind="meeting",
        created_by="seed",
    )
    req = NewBlockRequest(
        fact_id="f_tight",
        title="Impossible task",
        duration_min=120,
        due_at="2026-12-01T18:00:00+05:30",
        min_runway_min=60,
    )
    res = solve_schedule(now_iso=NOW, events=[full_day_event], new_blocks=[req])
    assert res.feasible is False
    assert res.reason == "no_slot"

    world = WorldSnapshot(
        now=NOW,
        graph_version=1,
        scan_id="s_tight",
        people={
            "p_rohan": PersonRecord(
                "p_rohan", "Rohan Iyer", "rohan@brandlab.example", True, "calendar_attendee"
            )
        },
        facts=[
            FactRecord(
                id="f_tight",
                kind="promise",
                owner="me",
                counterparty_id="p_rohan",
                text="Send mockups today",
                due_at="2026-12-01T18:00:00+05:30",
                effort_min=120,
                event_ref=None,
                new_start=None,
                amount_inr=None,
                source_message_id="m_tight",
                source_quote="I'll send mockups today",
                confidence=0.9,
                scan_id="s_tight",
            )
        ],
        events=[full_day_event],
        messages=[],
    )
    llm = LLMProvider(
        mode="mock",
        now_iso=NOW,
        extractor_model="claude-haiku-5-5",
        drafter_model="claude-sonnet-5-5",
    )
    patches = plan_patches(world=world, llm=llm, lifelint_db=lifelint_db)
    assert len(patches) == 1
    assert patches[0].actions[0].tool == "mail_create_draft"
    assert patches[0].actions[0].risk == "draft"
