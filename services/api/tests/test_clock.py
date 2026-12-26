"""Tests for Clock abstraction, SANDBOX_NOW/DEMO_NOW, DTZ guards, and UTC storage."""

from __future__ import annotations

import ast
import json
import logging
import sqlite3
from datetime import UTC, datetime
from pathlib import Path

import pytest
from app.clock import (
    FIXED_UTC_NOW_ENV,
    Clock,
    FixedClock,
    SystemClock,
    get_scenario_clock,
    get_system_clock,
    parse_aware_utc,
)
from app.config import get_settings, reset_deprecation_warnings
from app.executor.settle import get_patch_settle_status
from app.graph.queries import load_world_snapshot
from app.invariants.registry import run_invariants
from app.main import create_app
from app.safety import audit
from fastapi.testclient import TestClient


def _assert_utc_iso(value: str, *, context: str) -> None:
    dt = datetime.fromisoformat(value)
    assert dt.tzinfo is not None and dt.utcoffset() is not None, (
        f"Naive timestamp ({context}): {value}"
    )
    assert dt.utcoffset() == UTC.utcoffset(dt), f"Non-UTC timestamp ({context}): {value}"
    assert value.endswith("+00:00"), f"Expected canonical +00:00 UTC ISO ({context}): {value}"


def test_fixed_clock_and_system_clock_behaviour(monkeypatch: pytest.MonkeyPatch) -> None:
    fixed = FixedClock("2026-12-01T09:00:00+05:30")
    assert isinstance(fixed, Clock)
    assert fixed.now_utc() == datetime(2026, 12, 1, 3, 30, 0, tzinfo=UTC)
    assert fixed.now_utc_iso() == "2026-12-01T03:30:00+00:00"

    with pytest.raises(ValueError, match="naive not allowed"):
        parse_aware_utc("2026-12-01T09:00:00")

    monkeypatch.setenv(FIXED_UTC_NOW_ENV, "2031-07-04T15:00:00Z")
    sys_clock = get_system_clock()
    assert isinstance(sys_clock, SystemClock)
    assert sys_clock.now_utc_iso() == "2031-07-04T15:00:00+00:00"

    monkeypatch.delenv(FIXED_UTC_NOW_ENV, raising=False)
    live_dt = sys_clock.now_utc()
    assert live_dt.tzinfo == UTC
    assert live_dt.year >= 2026


def test_sandbox_now_and_deprecated_demo_now_warning_once(
    monkeypatch: pytest.MonkeyPatch,
    caplog: pytest.LogCaptureFixture,
) -> None:
    reset_deprecation_warnings()
    get_settings.cache_clear()
    monkeypatch.delenv("SANDBOX_NOW", raising=False)
    monkeypatch.setenv("DEMO_NOW", "2026-12-02T10:00:00+05:30")

    with caplog.at_level(logging.WARNING, logger="app.config"):
        cfg1 = get_settings()
        get_settings.cache_clear()
        cfg2 = get_settings()

    assert cfg1.sandbox_now == "2026-12-02T04:30:00+00:00"
    assert cfg2.sandbox_now == "2026-12-02T04:30:00+00:00"
    deprecation_msgs = [r.message for r in caplog.records if "DEMO_NOW" in r.message]
    assert len(deprecation_msgs) == 1

    # SANDBOX_NOW takes precedence over DEMO_NOW.
    get_settings.cache_clear()
    monkeypatch.setenv("SANDBOX_NOW", "2026-12-03T09:00:00+05:30")
    cfg3 = get_settings()
    assert cfg3.sandbox_now == "2026-12-03T03:30:00+00:00"
    assert get_scenario_clock(cfg3).now_utc_iso() == "2026-12-03T03:30:00+00:00"

    # Live mode wires scenario_clock to SystemClock.
    get_settings.cache_clear()
    monkeypatch.setenv("LIFELINT_MODE", "live")
    cfg_live = get_settings()
    assert isinstance(get_scenario_clock(cfg_live), SystemClock)
    get_settings.cache_clear()


@pytest.mark.asyncio
async def test_fixed_clock_drives_invariants_and_settle_windows(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    ws_db = tmp_path / "workspace.db"
    ll_db = tmp_path / "lifelint.db"
    monkeypatch.setenv("WORKSPACE_DB", str(ws_db))
    monkeypatch.setenv("LIFELINT_DB", str(ll_db))
    monkeypatch.setenv("LLM_MODE", "mock")
    monkeypatch.setenv("MCP_TRANSPORT", "inproc")
    monkeypatch.setenv("SANDBOX_NOW", "2026-12-01T09:00:00+05:30")
    monkeypatch.setenv("SETTLE_SECONDS", "20")
    monkeypatch.delenv(FIXED_UTC_NOW_ENV, raising=False)
    get_settings.cache_clear()

    client = TestClient(create_app())
    assert client.post("/api/seed/reset").status_code == 200
    assert client.post("/api/scan").status_code == 200

    # Advancing FixedClock far enough changes UNANSWERED_REQUEST results deterministically.
    early_clock = FixedClock("2026-11-30T06:00:00+00:00")
    late_clock = FixedClock("2026-12-05T06:00:00+00:00")
    world_early = await load_world_snapshot(
        workspace_db=ws_db, lifelint_db=ll_db, now_iso=early_clock.now_utc_iso()
    )
    world_late = await load_world_snapshot(
        workspace_db=ws_db, lifelint_db=ll_db, now_iso=late_clock.now_utc_iso()
    )
    assert world_early is not None and world_late is not None
    v_early, _ = run_invariants(world_early)
    v_late, _ = run_invariants(world_late)
    unanswered_early = [v for v in v_early if v.invariant == "UNANSWERED_REQUEST"]
    unanswered_late = [v for v in v_late if v.invariant == "UNANSWERED_REQUEST"]
    assert len(unanswered_late) > len(unanswered_early)

    # FixedClock drives settle-window countdown and finalization without wall-clock sleeps.
    plans = client.post("/api/patches/plan").json()
    draft_patch = next(
        p for p in plans if any(a["tool"] == "mail_create_draft" for a in p["actions"])
    )
    merge_res = client.post(
        f"/api/patches/{draft_patch['id']}/merge",
        json={"approvedActionIds": [a["id"] for a in draft_patch["actions"]]},
    )
    assert merge_res.status_code == 200
    draft_id = next(
        a["compensation"]["args"]["draft_id"]
        for a in merge_res.json()["actions"]
        if a["tool"] == "mail_create_draft"
    )
    send_patch = client.post("/api/patches/send", json={"draftId": draft_id}).json()

    monkeypatch.setenv(FIXED_UTC_NOW_ENV, "2031-01-01T10:00:00+00:00")
    send_merge = client.post(
        f"/api/patches/{send_patch['id']}/merge",
        json={"approvedActionIds": [send_patch["actions"][0]["id"]]},
    )
    assert send_merge.status_code == 200

    mid_statuses = get_patch_settle_status(
        ws_db,
        ll_db,
        send_patch["id"],
        settle_clock=FixedClock("2031-01-01T10:00:05+00:00"),
        window_seconds=20,
    )
    assert len(mid_statuses) == 1
    assert mid_statuses[0].state == "scheduled"
    assert mid_statuses[0].remaining_seconds == 15

    done_statuses = get_patch_settle_status(
        ws_db,
        ll_db,
        send_patch["id"],
        settle_clock=FixedClock("2031-01-01T10:00:25+00:00"),
        window_seconds=20,
    )
    assert done_statuses[0].state == "sent"
    assert done_statuses[0].remaining_seconds == 0


def test_no_wall_clock_calls_outside_clock_module() -> None:
    """Fail if datetime.now, datetime.utcnow, date.today, or time.time appear outside clock.py."""
    app_dir = Path(__file__).resolve().parents[1] / "app"
    clock_path = (app_dir / "clock.py").resolve()
    violations: list[str] = []

    forbidden = {
        ("datetime", "now"),
        ("datetime", "utcnow"),
        ("date", "today"),
        ("time", "time"),
    }

    for py_file in sorted(app_dir.rglob("*.py")):
        if py_file.resolve() == clock_path:
            continue
        tree = ast.parse(py_file.read_text(encoding="utf-8"), filename=str(py_file))
        for node in ast.walk(tree):
            if isinstance(node, ast.Call) and isinstance(node.func, ast.Attribute):
                attr = node.func.attr
                owner = node.func.value
                owner_name = owner.id if isinstance(owner, ast.Name) else None
                if (owner_name, attr) in forbidden:
                    rel = py_file.relative_to(app_dir.parent)
                    violations.append(f"{rel}:{node.lineno} calls {owner_name}.{attr}()")

    assert violations == [], f"Wall-clock calls found outside app/clock.py: {violations}"


def test_full_sandbox_session_stores_only_aware_utc_timestamps(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """After a full sandbox session, every stored timestamp in both DBs must be aware UTC."""
    ws_db = tmp_path / "workspace.db"
    ll_db = tmp_path / "lifelint.db"
    monkeypatch.setenv("WORKSPACE_DB", str(ws_db))
    monkeypatch.setenv("LIFELINT_DB", str(ll_db))
    monkeypatch.setenv("LLM_MODE", "mock")
    monkeypatch.setenv("MCP_TRANSPORT", "inproc")
    monkeypatch.setenv("SANDBOX_NOW", "2026-12-01T09:00:00+05:30")
    monkeypatch.setenv(FIXED_UTC_NOW_ENV, "2031-03-01T12:00:00+00:00")
    get_settings.cache_clear()

    client = TestClient(create_app())
    assert client.post("/api/seed/reset").status_code == 200
    assert client.post("/api/scan").status_code == 200
    patches = client.post("/api/patches/plan").json()
    assert len(patches) >= 2

    # Merge + revert first patch, merge draft patch, schedule send, update settings, dev attack.
    p1 = patches[0]
    assert (
        client.post(
            f"/api/patches/{p1['id']}/merge",
            json={"approvedActionIds": [a["id"] for a in p1["actions"]]},
        ).status_code
        == 200
    )
    assert client.post(f"/api/patches/{p1['id']}/revert").status_code == 200

    replanned = client.post("/api/patches/replan").json()
    draft_patch = next(
        p for p in replanned if any(a["tool"] == "mail_create_draft" for a in p["actions"])
    )
    m_draft = client.post(
        f"/api/patches/{draft_patch['id']}/merge",
        json={"approvedActionIds": [a["id"] for a in draft_patch["actions"]]},
    )
    assert m_draft.status_code == 200
    draft_id = next(
        a["compensation"]["args"]["draft_id"]
        for a in m_draft.json()["actions"]
        if a["tool"] == "mail_create_draft"
    )
    send_patch = client.post("/api/patches/send", json={"draftId": draft_id}).json()
    assert (
        client.post(
            f"/api/patches/{send_patch['id']}/merge",
            json={"approvedActionIds": [send_patch["actions"][0]["id"]]},
        ).status_code
        == 200
    )
    assert client.put("/api/settings", json={"horizonDays": 21}).status_code == 200
    assert client.post("/api/dev/attack").status_code == 200

    # Verify every timestamp column in workspace.db + real-world defaults.
    wconn = sqlite3.connect(str(ws_db))
    wconn.row_factory = sqlite3.Row
    for row in wconn.execute(
        "SELECT id, sent_at, provider_id, labels, snippet, body_text FROM messages"
    ):
        _assert_utc_iso(str(row["sent_at"]), context=f"messages.{row['id']}.sent_at")
        assert row["provider_id"] is not None
        assert len(json.loads(str(row["labels"]))) >= 1
        assert row["snippet"] is not None
        assert row["body_text"] is not None
    for row in wconn.execute(
        'SELECT id, start, "end", calendar_id, status, transparency, all_day, attendee_responses '
        "FROM events"
    ):
        _assert_utc_iso(str(row["start"]), context=f"events.{row['id']}.start")
        _assert_utc_iso(str(row["end"]), context=f"events.{row['id']}.end")
        assert row["calendar_id"] == "primary"
        assert row["status"] == "confirmed"
        assert row["transparency"] == "opaque"
        assert row["all_day"] == 0
    for row in wconn.execute("SELECT id, created_at FROM drafts"):
        _assert_utc_iso(str(row["created_at"]), context=f"drafts.{row['id']}.created_at")
    for row in wconn.execute("SELECT id, scheduled_at, due_at FROM sends"):
        _assert_utc_iso(str(row["scheduled_at"]), context=f"sends.{row['id']}.scheduled_at")
        _assert_utc_iso(str(row["due_at"]), context=f"sends.{row['id']}.due_at")
    wconn.close()

    # Verify every timestamp column in lifelint.db.
    lconn = sqlite3.connect(str(ll_db))
    lconn.row_factory = sqlite3.Row
    for row in lconn.execute("SELECT id, due_at, new_start FROM facts"):
        if row["due_at"] is not None:
            _assert_utc_iso(str(row["due_at"]), context=f"facts.{row['id']}.due_at")
        if row["new_start"] is not None:
            _assert_utc_iso(str(row["new_start"]), context=f"facts.{row['id']}.new_start")
    for row in lconn.execute("SELECT id, valid_from, valid_to FROM edges"):
        if row["valid_from"] is not None:
            _assert_utc_iso(str(row["valid_from"]), context=f"edges.{row['id']}.valid_from")
        if row["valid_to"] is not None:
            _assert_utc_iso(str(row["valid_to"]), context=f"edges.{row['id']}.valid_to")
    for row in lconn.execute("SELECT id, started_at, finished_at FROM scans"):
        _assert_utc_iso(str(row["started_at"]), context=f"scans.{row['id']}.started_at")
        _assert_utc_iso(str(row["finished_at"]), context=f"scans.{row['id']}.finished_at")
    for row in lconn.execute("SELECT id, due_at FROM violations"):
        if row["due_at"] is not None:
            _assert_utc_iso(str(row["due_at"]), context=f"violations.{row['id']}.due_at")
    for row in lconn.execute("SELECT id, created_at, merged_at, reverted_at FROM patches"):
        _assert_utc_iso(str(row["created_at"]), context=f"patches.{row['id']}.created_at")
        if row["merged_at"] is not None:
            _assert_utc_iso(str(row["merged_at"]), context=f"patches.{row['id']}.merged_at")
        if row["reverted_at"] is not None:
            _assert_utc_iso(str(row["reverted_at"]), context=f"patches.{row['id']}.reverted_at")
    for row in lconn.execute("SELECT version, applied_at FROM schema_migrations"):
        _assert_utc_iso(str(row["applied_at"]), context=f"schema_migrations.{row['version']}")
    for row in lconn.execute("SELECT updated_at FROM settings"):
        _assert_utc_iso(str(row["updated_at"]), context="settings.updated_at")
    for row in lconn.execute("SELECT seq, ts FROM audit_log"):
        _assert_utc_iso(str(row["ts"]), context=f"audit_log.{row['seq']}.ts")
    lconn.close()

    valid, broken = audit.verify(ll_db)
    assert valid is True and broken is None
