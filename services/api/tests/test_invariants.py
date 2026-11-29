"""Unit tests for severity.py, all 8 invariant rules, and seed scan accuracy."""

from __future__ import annotations

from datetime import datetime, timedelta
from pathlib import Path

from app.config import get_settings
from app.graph.queries import load_world_snapshot
from app.graph.world import EventRecord, FactRecord, MessageRecord, PersonRecord, WorldSnapshot
from app.invariants.registry import run_invariants
from app.invariants.rules_calendar import (
    FocusFloorInvariant,
    NoOverlapInvariant,
    TravelBufferInvariant,
)
from app.invariants.rules_commitments import DeadlineRunwayInvariant, PromiseHasSlotInvariant
from app.invariants.rules_mail_calendar import (
    DateDisagreementInvariant,
    RenewalReminderInvariant,
    UnansweredRequestInvariant,
)
from app.invariants.severity import compute_score, due_severity, overlap_severity, travel_minutes
from app.main import create_app
from fastapi.testclient import TestClient

NOW = "2026-12-01T09:00:00+05:30"


def test_severity_thresholds_and_travel_matrix() -> None:
    now_dt = datetime.fromisoformat(NOW)
    assert due_severity(NOW, (now_dt + timedelta(hours=96)).isoformat()) == "high"
    assert due_severity(NOW, (now_dt + timedelta(hours=97)).isoformat()) == "medium"
    assert due_severity(NOW, (now_dt + timedelta(hours=144)).isoformat()) == "medium"
    assert due_severity(NOW, (now_dt + timedelta(hours=145)).isoformat()) == "low"

    assert overlap_severity(NOW, (now_dt + timedelta(hours=48)).isoformat(), True) == "high"
    assert overlap_severity(NOW, (now_dt + timedelta(hours=48)).isoformat(), False) == "medium"
    assert overlap_severity(NOW, (now_dt + timedelta(hours=49)).isoformat(), True) == "medium"

    assert travel_minutes("Indiranagar Studio", "Koramangala Cafe") == 40
    assert travel_minutes("Indiranagar Studio", "Campus") == 60
    assert travel_minutes("Koramangala Cafe", "Campus") == 45
    assert travel_minutes("Campus", "Online") == 0
    assert travel_minutes("Campus", "Unknown Place") == 0
    assert travel_minutes("Campus", None) == 0


async def test_seed_scan_finds_exact_8_violations_and_score_43(
    isolated_env: tuple[Path, Path],
) -> None:
    client = TestClient(create_app())
    assert client.post("/api/seed/reset").status_code == 200
    scan_res = client.post("/api/scan")
    assert scan_res.status_code == 200
    data = scan_res.json()

    assert data["score"] == 43
    assert data["scoreIsStub"] is False
    viols = data["violations"]
    assert len(viols) == 8

    by_inv = {(v["invariant"], v["severity"]) for v in viols}
    assert ("NO_OVERLAP", "high") in by_inv
    assert ("TRAVEL_BUFFER", "medium") in by_inv
    assert ("DATE_DISAGREEMENT", "medium") in by_inv
    assert ("DEADLINE_RUNWAY", "low") in by_inv
    assert ("RENEWAL_REMINDER", "low") in by_inv
    assert ("UNANSWERED_REQUEST", "low") in by_inv

    promise_sevs = [v["severity"] for v in viols if v["invariant"] == "PROMISE_HAS_SLOT"]
    assert promise_sevs == ["high", "high"]
    assert compute_score([]) == 100


async def test_e10_never_satisfies_promises_and_linked_fact_id_works(
    isolated_env: tuple[Path, Path],
) -> None:
    workspace_db, lifelint_db = isolated_env
    client = TestClient(create_app())
    client.post("/api/seed/reset")
    client.post("/api/scan")

    world = await load_world_snapshot(
        workspace_db=workspace_db,
        lifelint_db=lifelint_db,
        now_iso=NOW,
    )
    assert world is not None

    # Stretch e10 ("Focus: portfolio") to 8 hours; it must still NOT satisfy either promise.
    for ev in world.events:
        if ev.id == "e10":
            ev.start = "2026-12-01T11:00:00+05:30"
            ev.end = "2026-12-01T19:00:00+05:30"

    promise_viols = PromiseHasSlotInvariant().check(world)
    assert len(promise_viols) == 2

    # Explicit linked_fact_id satisfies the linked promise even with an unrelated title.
    logo_fact = next(
        f for f in world.facts if f.kind == "promise" and "logo" in f.text.lower()
    )
    world.events.append(
        EventRecord(
            id="ev_linked",
            title="Deep studio work",
            start="2026-12-03T15:00:00+05:30",
            end="2026-12-03T18:00:00+05:30",
            location=None,
            attendees=[],
            movable=True,
            kind="work",
            created_by="lifelint",
            linked_fact_id=logo_fact.id,
        )
    )
    remaining = PromiseHasSlotInvariant().check(world)
    assert len(remaining) == 1
    assert remaining[0].entity_ids != [logo_fact.id]

    # Same linking works for reminders: unrelated title with linked_fact_id satisfies renewal.
    renewal_fact = next(f for f in world.facts if f.kind == "renewal")
    assert len(RenewalReminderInvariant().check(world)) == 1
    world.events.append(
        EventRecord(
            id="rem_linked",
            title="Monthly admin ping",
            start="2026-12-02T09:00:00+05:30",
            end="2026-12-02T09:15:00+05:30",
            location=None,
            attendees=[],
            movable=True,
            kind="reminder",
            created_by="lifelint",
            linked_fact_id=renewal_fact.id,
        )
    )
    assert RenewalReminderInvariant().check(world) == []


def test_individual_rules_and_edge_cases() -> None:
    people = {
        "p_1": PersonRecord("p_1", "Neha", "neha@mail.example", True, "user_confirmed")
    }
    base_world = WorldSnapshot(
        now=NOW,
        graph_version=1,
        scan_id="s1",
        people=people,
        facts=[],
        events=[],
        messages=[],
    )

    # Overlapping pair skips TRAVEL_BUFFER.
    overlap_world = WorldSnapshot(
        now=NOW,
        graph_version=1,
        scan_id="s1",
        people=people,
        facts=[],
        events=[
            EventRecord(
                id="a",
                title="Studio",
                start="2026-12-02T10:00:00+05:30",
                end="2026-12-02T11:00:00+05:30",
                location="Indiranagar Studio",
                attendees=[],
                movable=False,
                kind="meeting",
                created_by="seed",
            ),
            EventRecord(
                id="b",
                title="Cafe",
                start="2026-12-02T10:30:00+05:30",
                end="2026-12-02T11:30:00+05:30",
                location="Koramangala Cafe",
                attendees=[],
                movable=True,
                kind="meeting",
                created_by="seed",
            ),
        ],
        messages=[],
    )
    assert len(NoOverlapInvariant().check(overlap_world)) == 1
    assert TravelBufferInvariant().check(overlap_world) == []

    # Deadline runway requires >= 3h before due.
    dl_world = WorldSnapshot(
        now=NOW,
        graph_version=1,
        scan_id="s1",
        people=people,
        facts=[
            FactRecord(
                id="f_dl",
                kind="deadline",
                owner="me",
                counterparty_id=None,
                text="Submit grant application form",
                due_at="2026-12-05T18:00:00+05:30",
                effort_min=60,
                event_ref=None,
                new_start=None,
                amount_inr=None,
                source_message_id="m_dl",
                source_quote="Grant closes Saturday 6 PM",
                confidence=0.9,
                scan_id="s1",
            )
        ],
        events=[
            EventRecord(
                id="ev_late",
                title="Grant application form",
                start="2026-12-05T15:30:00+05:30",
                end="2026-12-05T16:30:00+05:30",
                location=None,
                attendees=[],
                movable=True,
                kind="work",
                created_by="lifelint",
            )
        ],
        messages=[],
    )
    assert len(DeadlineRunwayInvariant().check(dl_world)) == 1

    # Date disagreement + renewal reminder + unanswered request smoke checks.
    assert DateDisagreementInvariant().check(base_world) == []
    assert RenewalReminderInvariant().check(base_world) == []
    assert UnansweredRequestInvariant().check(
        WorldSnapshot(
            now=NOW,
            graph_version=1,
            scan_id="s1",
            people=people,
            facts=[
                FactRecord(
                    id="f_req",
                    kind="request",
                    owner="other",
                    counterparty_id="p_1",
                    text="Feedback on deck",
                    due_at=None,
                    effort_min=None,
                    event_ref=None,
                    new_start=None,
                    amount_inr=None,
                    source_message_id="m_req",
                    source_quote="deck feedback?",
                    confidence=0.9,
                    scan_id="s1",
                )
            ],
            events=[],
            messages=[
                MessageRecord(
                    id="m_req",
                    thread_id="t1",
                    direction="in",
                    from_addr="neha@mail.example",
                    to_addrs=["meera@design.example"],
                    subject="Deck",
                    body="Feedback?",
                    sent_at="2026-11-26T10:00:00+05:30",
                )
            ],
        )
    )


def test_focus_floor_rule_and_config_flag(isolated_env: tuple[Path, Path]) -> None:
    heavy_day = WorldSnapshot(
        now=NOW,
        graph_version=1,
        scan_id="s1",
        people={},
        facts=[],
        events=[
            EventRecord(
                id="m1",
                title="Long workshop",
                start="2026-12-02T09:00:00+05:30",
                end="2026-12-02T13:30:00+05:30",
                location="Online",
                attendees=[],
                movable=False,
                kind="meeting",
                created_by="seed",
            )
        ],
        messages=[],
    )
    assert len(FocusFloorInvariant().check(heavy_day)) == 1
    assert run_invariants(heavy_day, include_focus_floor=False)[0] == []
    assert len(run_invariants(heavy_day, include_focus_floor=True)[0]) == 1

    # Default scan leaves FOCUS_FLOOR_ENABLED=0.
    assert get_settings().focus_floor_enabled is False
