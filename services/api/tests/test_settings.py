"""Tests for typed user settings, validation, persistence, invariants, solver, and stale patches."""

from __future__ import annotations

import re
from datetime import datetime
from pathlib import Path
from zoneinfo import ZoneInfo

import pytest
from app.config import Settings, get_settings
from app.db import connect, get_graph_version, init_all_dbs
from app.fixer.solver import NewBlockRequest, solve_schedule
from app.graph.world import EventRecord, FactRecord, MessageRecord, PersonRecord, WorldSnapshot
from app.invariants.registry import run_invariants
from app.main import create_app
from app.safety import audit
from app.settings_store import (
    DEFAULT_TIMEZONE,
    WEEKDAY_KEYS,
    DayWorkingHours,
    RuleThresholds,
    UserSettings,
    WeekdayKey,
    get_user_settings,
)
from fastapi.testclient import TestClient

EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")


def _make_app_settings(tmp_path: Path) -> Settings:
    return Settings(
        llm_mode="mock",
        anthropic_api_key="",
        llm_model_drafter="claude-sonnet-5-5",
        llm_model_extractor="claude-haiku-5-5",
        mcp_transport="inproc",
        sandbox_now="2026-12-01T03:30:00+00:00",
        settle_seconds=20,
        daily_write_budget=12,
        workspace_db=tmp_path / "workspace.db",
        lifelint_db=tmp_path / "lifelint.db",
        focus_floor_enabled=False,
    )


def _make_client(cfg: Settings) -> TestClient:
    app = create_app()
    app.dependency_overrides[get_settings] = lambda: cfg
    return TestClient(app)


def test_settings_defaults_and_get_is_read_only(tmp_path: Path) -> None:
    cfg = _make_app_settings(tmp_path)
    client = _make_client(cfg)
    assert client.post("/api/seed/reset").status_code == 200

    gv_before = get_graph_version(cfg.lifelint_db)
    audit_before = client.get("/api/audit").json()["entries"]

    resp = client.get("/api/settings")
    assert resp.status_code == 200
    body = resp.json()

    assert body["settingsVersion"] == 1
    assert body["timezone"] == DEFAULT_TIMEZONE == "Asia/Kolkata"
    assert body["sandboxTimezone"] == "Asia/Kolkata"
    assert body["horizonDays"] == 14
    assert body["mailLookbackDays"] == 30

    for wd in ("mon", "tue", "wed", "thu", "fri"):
        assert body["workingHours"][wd] == {"dayOff": False, "start": "09:00", "end": "20:00"}
    for wd in ("sat", "sun"):
        assert body["workingHours"][wd]["dayOff"] is True

    assert body["rules"] == {
        "PROMISE_HAS_SLOT": True,
        "DEADLINE_RUNWAY": True,
        "NO_OVERLAP": True,
        "TRAVEL_BUFFER": True,
        "DATE_DISAGREEMENT": True,
        "RENEWAL_REMINDER": True,
        "UNANSWERED_REQUEST": True,
        "FOCUS_FLOOR": False,
    }
    assert body["thresholds"] == {
        "unansweredRequestDays": 3,
        "renewalReminderLeadDays": 7,
        "deadlineRunwayHours": 3,
        "promiseBufferMinutes": 60,
        "focusFloorMeetingHours": 4,
    }

    # GET /api/settings must be strictly read-only.
    assert get_graph_version(cfg.lifelint_db) == gv_before
    assert len(client.get("/api/audit").json()["entries"]) == len(audit_before)


@pytest.mark.parametrize(
    ("payload", "expected_field"),
    [
        ({"timezone": "Mars/Olympus"}, "timezone"),
        ({"timezone": ""}, "timezone"),
        ({"timezone": 123}, "timezone"),
        ({"horizonDays": 6}, "horizonDays"),
        ({"horizonDays": 61}, "horizonDays"),
        ({"horizonDays": True}, "horizonDays"),
        ({"horizonDays": "14"}, "horizonDays"),
        ({"mailLookbackDays": 6}, "mailLookbackDays"),
        ({"mailLookbackDays": 91}, "mailLookbackDays"),
        ({"mailLookbackDays": False}, "mailLookbackDays"),
        (
            {"workingHours": {"wed": {"dayOff": False, "start": "09:07", "end": "17:00"}}},
            "workingHours.wed",
        ),
        (
            {"workingHours": {"wed": {"dayOff": False, "start": "16:00", "end": "16:00"}}},
            "workingHours.wed",
        ),
        (
            {"workingHours": {"wed": {"dayOff": False, "start": "16:00", "end": "15:00"}}},
            "workingHours.wed",
        ),
        (
            {"workingHours": {"wed": {"dayOff": False, "start": "09:00", "end": "09:45"}}},
            "workingHours.wed",
        ),
        (
            {"workingHours": {"wed": {"dayOff": False, "start": "25:00", "end": "26:00"}}},
            "workingHours.wed",
        ),
        (
            {"workingHours": {"funday": {"dayOff": False, "start": "09:00", "end": "17:00"}}},
            "workingHours.funday",
        ),
        ({"rules": {"UNKNOWN_RULE": True}}, "rules.UNKNOWN_RULE"),
        ({"rules": {"NO_OVERLAP": "yes"}}, "rules.NO_OVERLAP"),
        ({"thresholds": {"unansweredRequestDays": 0}}, "thresholds.unansweredRequestDays"),
        ({"thresholds": {"unansweredRequestDays": 15}}, "thresholds.unansweredRequestDays"),
        ({"thresholds": {"unansweredRequestDays": True}}, "thresholds.unansweredRequestDays"),
        ({"thresholds": {"renewalReminderLeadDays": 1}}, "thresholds.renewalReminderLeadDays"),
        ({"thresholds": {"renewalReminderLeadDays": 22}}, "thresholds.renewalReminderLeadDays"),
        ({"thresholds": {"deadlineRunwayHours": 0}}, "thresholds.deadlineRunwayHours"),
        ({"thresholds": {"deadlineRunwayHours": 49}}, "thresholds.deadlineRunwayHours"),
        ({"thresholds": {"promiseBufferMinutes": -1}}, "thresholds.promiseBufferMinutes"),
        ({"thresholds": {"promiseBufferMinutes": 241}}, "thresholds.promiseBufferMinutes"),
        ({"thresholds": {"focusFloorMeetingHours": 0}}, "thresholds.focusFloorMeetingHours"),
        ({"thresholds": {"focusFloorMeetingHours": 9}}, "thresholds.focusFloorMeetingHours"),
        ({"unknownTopLevel": 1}, "unknownTopLevel"),
    ],
)
def test_settings_validation_rejects_bad_inputs_with_field_errors(
    tmp_path: Path,
    payload: dict[str, object],
    expected_field: str,
) -> None:
    cfg = _make_app_settings(tmp_path)
    client = _make_client(cfg)
    assert client.post("/api/seed/reset").status_code == 200

    resp = client.put("/api/settings", json=payload)
    assert resp.status_code == 422, (
        f"Expected 422 for {payload}, got {resp.status_code}: {resp.text}"
    )
    err = resp.json()["error"]
    assert err["code"] == "VALIDATION_ERROR"
    assert isinstance(err["message"], str) and err["message"]
    field_errors = err.get("fieldErrors") or {}
    assert any(
        key == expected_field or key.startswith(f"{expected_field}.") for key in field_errors
    ), f"Expected field error for {expected_field}, got {field_errors}"


def test_settings_partial_update_persistence_reset_and_audit_chain(tmp_path: Path) -> None:
    cfg = _make_app_settings(tmp_path)
    client = _make_client(cfg)
    assert client.post("/api/seed/reset").status_code == 200

    # Partial update touching horizonDays, one weekday, and one threshold.
    put_resp = client.put(
        "/api/settings",
        json={
            "horizonDays": 21,
            "workingHours": {"wed": {"dayOff": False, "start": "10:00", "end": "16:00"}},
            "thresholds": {"unansweredRequestDays": 2},
        },
    )
    assert put_resp.status_code == 200
    updated = put_resp.json()
    assert updated["settingsVersion"] == 2
    assert updated["horizonDays"] == 21
    assert updated["workingHours"]["wed"] == {"dayOff": False, "start": "10:00", "end": "16:00"}
    assert updated["workingHours"]["mon"] == {"dayOff": False, "start": "09:00", "end": "20:00"}
    assert updated["thresholds"]["unansweredRequestDays"] == 2
    assert updated["thresholds"]["deadlineRunwayHours"] == 3
    assert updated["rulesChanged"] is True

    # Simulate process restart with a brand-new FastAPI app pointing at the same SQLite DB.
    restarted_client = _make_client(cfg)
    fetched = restarted_client.get("/api/settings").json()
    assert fetched["settingsVersion"] == 2
    assert fetched["horizonDays"] == 21
    assert fetched["workingHours"]["wed"] == {"dayOff": False, "start": "10:00", "end": "16:00"}
    assert fetched["thresholds"]["unansweredRequestDays"] == 2

    # Audit log contains settings.changed with old/new values, valid chain, and zero emails.
    audit_resp = restarted_client.get("/api/audit").json()
    assert audit_resp["chainValid"] is True
    assert audit_resp["firstBrokenSeq"] is None
    settings_events = [e for e in audit_resp["entries"] if e["event"] == "settings.changed"]
    assert len(settings_events) == 1
    ev = settings_events[0]
    assert ev["actor"] == "user"
    changes = ev["payload"]["changes"]
    assert changes["horizonDays"] == {"old": 14, "new": 21}
    assert changes["thresholds.unansweredRequestDays"] == {"old": 3, "new": 2}
    assert changes["workingHours.wed"]["new"] == {"dayOff": False, "start": "10:00", "end": "16:00"}

    # Reset restores defaults and records another settings.changed audit entry.
    reset_resp = restarted_client.post("/api/settings/reset")
    assert reset_resp.status_code == 200
    reset_body = reset_resp.json()
    assert reset_body["settingsVersion"] == 3
    assert reset_body["horizonDays"] == 14
    assert reset_body["workingHours"]["wed"] == {"dayOff": False, "start": "09:00", "end": "20:00"}
    assert reset_body["thresholds"]["unansweredRequestDays"] == 3

    entries, chain_valid, first_broken = audit.list_entries_with_status(cfg.lifelint_db)
    assert chain_valid is True
    assert first_broken is None
    for entry in entries:
        assert not EMAIL_RE.search(str(entry.payload)), (
            f"Email leaked in audit payload: {entry.payload}"
        )


def test_invariants_honour_rule_toggles_and_thresholds(tmp_path: Path) -> None:
    cfg = _make_app_settings(tmp_path)
    client = _make_client(cfg)
    assert client.post("/api/seed/reset").status_code == 200

    # Baseline scan finds NO_OVERLAP and 8 snags.
    base_scan = client.post("/api/scan").json()
    assert len(base_scan["violations"]) == 8
    assert any(v["invariant"] == "NO_OVERLAP" for v in base_scan["violations"])

    # Disable NO_OVERLAP -> overlap snag disappears.
    assert client.put("/api/settings", json={"rules": {"NO_OVERLAP": False}}).status_code == 200
    no_overlap_scan = client.post("/api/scan").json()
    assert not any(v["invariant"] == "NO_OVERLAP" for v in no_overlap_scan["violations"])
    assert len(no_overlap_scan["violations"]) == 7

    # Enable FOCUS_FLOOR with low threshold (1 hour) -> triggers FOCUS_FLOOR on busy days.
    assert (
        client.put(
            "/api/settings",
            json={
                "rules": {"NO_OVERLAP": True, "FOCUS_FLOOR": True},
                "thresholds": {"focusFloorMeetingHours": 1},
            },
        ).status_code
        == 200
    )
    ff_scan = client.post("/api/scan").json()
    assert any(v["invariant"] == "FOCUS_FLOOR" for v in ff_scan["violations"])

    # Shorten horizonDays to 7 -> broadband renewal due in 8 days drops out of horizon.
    assert (
        client.put(
            "/api/settings",
            json={"rules": {"FOCUS_FLOOR": False}, "horizonDays": 7},
        ).status_code
        == 200
    )
    short_horizon = client.post("/api/scan").json()
    assert not any(v["invariant"] == "RENEWAL_REMINDER" for v in short_horizon["violations"])

    # Unit check on unansweredRequestDays=1 vs 3, deadlineRunwayHours, and promiseBufferMinutes.
    world = WorldSnapshot(
        now="2026-12-01T09:00:00+05:30",
        graph_version=1,
        scan_id="scan_test",
        people={
            "p_ananya": PersonRecord(
                id="p_ananya",
                name="Ananya Rao",
                email="ananya@club.example",
                trusted=True,
                trust_source="calendar_attendee",
            )
        },
        facts=[
            FactRecord(
                id="f_req_old",
                kind="request",
                owner="other",
                counterparty_id="p_ananya",
                text="Confirm club budget",
                due_at=None,
                effort_min=None,
                event_ref=None,
                new_start=None,
                amount_inr=None,
                source_message_id="m_old",
                source_quote="Can you confirm the club budget?",
                confidence=0.95,
                scan_id="scan_test",
            ),
            FactRecord(
                id="f_req_recent",
                kind="request",
                owner="other",
                counterparty_id="p_ananya",
                text="Share poster draft",
                due_at=None,
                effort_min=None,
                event_ref=None,
                new_start=None,
                amount_inr=None,
                source_message_id="m_recent",
                source_quote="Please share the poster draft",
                confidence=0.95,
                scan_id="scan_test",
            ),
            FactRecord(
                id="f_dl",
                kind="deadline",
                owner="me",
                counterparty_id=None,
                text="Submit grant form",
                due_at="2026-12-03T18:00:00+05:30",
                effort_min=60,
                event_ref=None,
                new_start=None,
                amount_inr=None,
                source_message_id="m_old",
                source_quote="Grant closes Dec 3 18:00",
                confidence=0.95,
                scan_id="scan_test",
            ),
            FactRecord(
                id="f_prom",
                kind="promise",
                owner="me",
                counterparty_id="p_ananya",
                text="Send slides",
                due_at="2026-12-03T15:00:00+05:30",
                effort_min=60,
                event_ref=None,
                new_start=None,
                amount_inr=None,
                source_message_id="m_old",
                source_quote="I will send slides by 3 PM",
                confidence=0.95,
                scan_id="scan_test",
            ),
        ],
        events=[
            EventRecord(
                id="ev_dl_work",
                title="Focus: Submit grant form",
                start="2026-12-03T15:00:00+05:30",
                end="2026-12-03T16:00:00+05:30",  # ends 2h before 18:00 deadline
                location=None,
                attendees=[],
                movable=True,
                kind="work",
                created_by="lifelint",
                linked_fact_id="f_dl",
            ),
            EventRecord(
                id="ev_prom_work",
                title="Focus: Send slides",
                start="2026-12-03T13:30:00+05:30",
                end="2026-12-03T14:30:00+05:30",  # ends 30m before 15:00 due
                location=None,
                attendees=[],
                movable=True,
                kind="work",
                created_by="lifelint",
                linked_fact_id="f_prom",
            ),
        ],
        messages=[
            MessageRecord(
                id="m_old",
                thread_id="t_old",
                direction="in",
                from_addr="ananya@club.example",
                to_addrs=["meera@design.example"],
                subject="Club budget",
                body="Can you confirm?",
                sent_at="2026-11-26T09:00:00+05:30",  # 5 days old
            ),
            MessageRecord(
                id="m_recent",
                thread_id="t_recent",
                direction="in",
                from_addr="ananya@club.example",
                to_addrs=["meera@design.example"],
                subject="Poster draft",
                body="Please share the poster draft",
                sent_at="2026-11-29T08:00:00+05:30",  # 2 days 1h old
            ),
        ],
    )

    default_viols, _ = run_invariants(world, user_settings=UserSettings())
    unanswered_default = [v for v in default_viols if v.invariant == "UNANSWERED_REQUEST"]
    assert len(unanswered_default) == 1
    assert any(v.invariant == "DEADLINE_RUNWAY" for v in default_viols)  # 2h < default 3h
    assert any(v.invariant == "PROMISE_HAS_SLOT" for v in default_viols)  # 30m < default 60m

    # unansweredRequestDays=1 surfaces the extra 2-day-old unanswered request.
    # deadlineRunwayHours=1 and promiseBufferMinutes=15 clear both runway/buffer snags.
    tuned = UserSettings(
        thresholds=RuleThresholds(
            unanswered_request_days=1,
            deadline_runway_hours=1,
            promise_buffer_minutes=15,
        )
    )
    tuned_viols, _ = run_invariants(world, user_settings=tuned)
    unanswered_tuned = [v for v in tuned_viols if v.invariant == "UNANSWERED_REQUEST"]
    assert len(unanswered_tuned) == 2
    assert not any(v.invariant == "DEADLINE_RUNWAY" for v in tuned_viols)
    assert not any(v.invariant == "PROMISE_HAS_SLOT" for v in tuned_viols)


def test_solver_honours_per_weekday_working_hours_days_off_and_infeasible() -> None:
    tz = ZoneInfo("Asia/Kolkata")
    now_iso = "2026-12-01T09:00:00+05:30"  # Tuesday

    # Only Wednesday 10:00-16:00 is open -> block must land Wed inside 10:00-16:00.
    wed_only_hours: dict[WeekdayKey, DayWorkingHours] = {
        "mon": DayWorkingHours(day_off=True),
        "tue": DayWorkingHours(day_off=True),
        "wed": DayWorkingHours(day_off=False, start="10:00", end="16:00"),
        "thu": DayWorkingHours(day_off=True),
        "fri": DayWorkingHours(day_off=True),
        "sat": DayWorkingHours(day_off=True),
        "sun": DayWorkingHours(day_off=True),
    }
    wed_settings = UserSettings(working_hours=wed_only_hours)
    req = NewBlockRequest(
        fact_id="f_wed",
        title="Focus: Wednesday block",
        duration_min=120,
        due_at="2026-12-03T18:00:00+05:30",
        min_runway_min=60,
    )
    res = solve_schedule(
        now_iso=now_iso,
        events=[],
        new_blocks=[req],
        user_settings=wed_settings,
    )
    assert res.feasible is True
    assert len(res.new_blocks) == 1
    placed = res.new_blocks[0]
    s_dt = datetime.fromisoformat(placed.start).astimezone(tz)
    e_dt = datetime.fromisoformat(placed.end).astimezone(tz)
    assert s_dt.date().isoformat() == "2026-12-02"
    assert (s_dt.hour, s_dt.minute) >= (10, 0)
    assert (e_dt.hour, e_dt.minute) <= (16, 0)

    # Mark Wednesday as dayOff=True -> nothing placed on Wednesday.
    wed_off_hours = dict(UserSettings().working_hours)
    wed_off_hours["wed"] = DayWorkingHours(day_off=True)
    wed_off_settings = UserSettings(working_hours=wed_off_hours)
    res_off = solve_schedule(
        now_iso=now_iso,
        events=[],
        new_blocks=[req],
        user_settings=wed_off_settings,
    )
    assert res_off.feasible is True
    placed_off = res_off.new_blocks[0]
    assert (
        datetime.fromisoformat(placed_off.start).astimezone(tz).date().isoformat() != "2026-12-02"
    )

    # All days off -> infeasible with existing "no_slot" reason.
    all_off: dict[WeekdayKey, DayWorkingHours] = {
        d: DayWorkingHours(day_off=True) for d in WEEKDAY_KEYS
    }
    res_infeasible = solve_schedule(
        now_iso=now_iso,
        events=[],
        new_blocks=[req],
        user_settings=UserSettings(working_hours=all_off),
    )
    assert res_infeasible.feasible is False
    assert res_infeasible.reason == "no_slot"


def test_timezone_change_supersedes_patches_affects_rules_and_preserves_instants(
    tmp_path: Path,
) -> None:
    cfg = _make_app_settings(tmp_path)
    client = _make_client(cfg)
    assert client.post("/api/seed/reset").status_code == 200
    assert client.post("/api/scan").status_code == 200
    planned = client.post("/api/patches/plan").json()
    assert len(planned) == 5
    first_patch_id = planned[0]["id"]

    gv_before = get_graph_version(cfg.lifelint_db)
    with connect(cfg.workspace_db) as conn:
        instants_before = [
            (str(r["id"]), datetime.fromisoformat(str(r["start"])).timestamp())
            for r in conn.execute("SELECT id, start FROM events ORDER BY id ASC").fetchall()
        ]

    # Changing timezone bumps graph_version and supersedes proposed patches
    # (working hours and day boundaries follow that timezone).
    tz_resp = client.put("/api/settings", json={"timezone": "America/New_York"})
    assert tz_resp.status_code == 200
    tz_body = tz_resp.json()
    assert tz_body["timezone"] == "America/New_York"
    assert tz_body["rulesChanged"] is True
    assert get_graph_version(cfg.lifelint_db) == gv_before + 1
    assert first_patch_id in tz_body["supersededPatchIds"]
    assert len(tz_body["supersededPatchIds"]) == len(planned)

    # Audit event is recorded and chain stays valid.
    audit_body = client.get("/api/audit").json()
    assert audit_body["chainValid"] is True
    assert any(
        e["event"] == "settings.changed" and "timezone" in e["payload"].get("changes", {})
        for e in audit_body["entries"]
    )

    # Proposed patches are now superseded and merging one returns 409.
    patches_after = client.get("/api/patches").json()
    assert all(p["status"] == "superseded" for p in patches_after)
    stale_merge = client.post(
        f"/api/patches/{first_patch_id}/merge",
        json={"approvedActionIds": []},
    )
    assert stale_merge.status_code == 409

    # Stored event instants in workspace.db are unchanged.
    with connect(cfg.workspace_db) as conn:
        instants_after = [
            (str(r["id"]), datetime.fromisoformat(str(r["start"])).timestamp())
            for r in conn.execute("SELECT id, start FROM events ORDER BY id ASC").fetchall()
        ]
    assert instants_after == instants_before

    # Solver evaluates working hours in the selected timezone (09:00-20:00 New York time).
    req = NewBlockRequest(
        fact_id="f_tz",
        title="Focus: Timezone block",
        duration_min=60,
        due_at="2026-12-03T18:00:00+05:30",
        min_runway_min=60,
    )
    res_ist = solve_schedule(
        now_iso="2026-12-01T09:00:00+05:30",
        events=[],
        new_blocks=[req],
        user_settings=UserSettings(timezone="Asia/Kolkata"),
    )
    res_ny = solve_schedule(
        now_iso="2026-12-01T09:00:00+05:30",
        events=[],
        new_blocks=[req],
        user_settings=UserSettings(timezone="America/New_York"),
    )
    assert res_ist.feasible is True and res_ny.feasible is True
    ist_start_dt = datetime.fromisoformat(res_ist.new_blocks[0].start)
    ny_start_dt = datetime.fromisoformat(res_ny.new_blocks[0].start)
    ny_end_dt = datetime.fromisoformat(res_ny.new_blocks[0].end)
    # Different UTC instants because working hours are interpreted in different zones.
    assert ist_start_dt.timestamp() != ny_start_dt.timestamp()
    ny_tz = ZoneInfo("America/New_York")
    assert 9 <= ny_start_dt.astimezone(ny_tz).hour < 20
    assert (ny_end_dt.astimezone(ny_tz).hour, ny_end_dt.astimezone(ny_tz).minute) <= (20, 0)

    # Invariants evaluate day boundaries in the selected timezone: two 2.5h meetings on the
    # same IST day trigger FOCUS_FLOOR (4h) in Asia/Kolkata, but split across two days in NY.
    tz_world = WorldSnapshot(
        now="2026-12-01T09:00:00+05:30",
        graph_version=1,
        scan_id="scan_tz_boundary",
        people={},
        facts=[],
        events=[
            EventRecord(
                id="ev_early",
                title="Early sync",
                start="2026-12-02T01:00:00+05:30",  # Dec 1 14:30 EST
                end="2026-12-02T03:30:00+05:30",
                location=None,
                movable=False,
                kind="meeting",
                attendees=[],
                created_by="seed",
            ),
            EventRecord(
                id="ev_late",
                title="Afternoon sync",
                start="2026-12-02T15:00:00+05:30",  # Dec 2 04:30 EST
                end="2026-12-02T17:30:00+05:30",
                location=None,
                movable=False,
                kind="meeting",
                attendees=[],
                created_by="seed",
            ),
        ],
        messages=[],
    )
    focus_rules = dict(UserSettings().rules)
    focus_rules["FOCUS_FLOOR"] = True
    ist_viols, _ = run_invariants(
        tz_world,
        user_settings=UserSettings(timezone="Asia/Kolkata", rules=focus_rules),
    )
    ny_viols, _ = run_invariants(
        tz_world,
        user_settings=UserSettings(timezone="America/New_York", rules=focus_rules),
    )
    assert any(v.invariant == "FOCUS_FLOOR" for v in ist_viols)
    assert not any(v.invariant == "FOCUS_FLOOR" for v in ny_viols)


def test_rules_change_supersedes_proposed_patches_and_stale_merge_returns_409(
    tmp_path: Path,
) -> None:
    cfg = _make_app_settings(tmp_path)
    client = _make_client(cfg)
    assert client.post("/api/seed/reset").status_code == 200
    assert client.post("/api/scan").status_code == 200
    planned = client.post("/api/patches/plan").json()
    patch_id = planned[0]["id"]
    gv_before = get_graph_version(cfg.lifelint_db)

    # Change a rule setting -> bumps graph_version and marks proposed patches superseded.
    resp = client.put("/api/settings", json={"horizonDays": 20})
    assert resp.status_code == 200
    body = resp.json()
    assert body["rulesChanged"] is True
    assert get_graph_version(cfg.lifelint_db) == gv_before + 1
    assert patch_id in body["supersededPatchIds"]

    fetched_patch = client.get(f"/api/patches/{patch_id}").json()
    assert fetched_patch["status"] == "superseded"

    # Attempting to merge the stale/superseded patch returns 409.
    merge_resp = client.post(f"/api/patches/{patch_id}/merge", json={"approvedActionIds": []})
    assert merge_resp.status_code == 409


def test_settings_accessor_loads_defaults_without_prior_write(tmp_path: Path) -> None:
    init_all_dbs(tmp_path / "workspace.db", tmp_path / "lifelint.db")
    loaded = get_user_settings(tmp_path / "lifelint.db")
    assert loaded.timezone == "Asia/Kolkata"
    assert loaded.horizon_days == 14
