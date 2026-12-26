"""Tests for B11a settle queue, real UTC settle clock, send patches, and revert semantics."""

from __future__ import annotations

import json
from collections.abc import Callable, Iterator
from contextlib import contextmanager
from datetime import UTC, datetime, timedelta, timezone
from pathlib import Path
from typing import Any

import pytest
from app.config import get_settings
from app.db import connect, get_graph_version, workspace_state_hash
from app.executor.guard import verify_write_token
from app.main import create_app
from app.mcp_gateway import McpGateway, UnauthorizedWriteError
from app.safety import audit
from fastapi.testclient import TestClient

SANDBOX_NOW_UTC = "2026-12-01T03:30:00+00:00"
DEMO_NOW = "2026-12-01T09:00:00+05:30"
SETTLE_STATUS_KEYS = {
    "sendId",
    "draftId",
    "state",
    "scheduledAt",
    "dueAt",
    "serverNow",
    "remainingSeconds",
    "windowSeconds",
    "simulated",
}


def _seed_scan_plan(client: TestClient) -> list[dict[str, Any]]:
    assert client.post("/api/seed/reset").status_code == 200
    assert client.post("/api/scan").status_code == 200
    plan = client.post("/api/patches/plan")
    assert plan.status_code == 200
    return plan.json()


def _create_neha_draft(client: TestClient) -> str:
    patches = _seed_scan_plan(client)
    p5 = next(p for p in patches if p["id"] == "p_005")
    merged = client.post(f"/api/patches/{p5['id']}/merge", json={"approvedActionIds": []})
    assert merged.status_code == 200
    body = merged.json()
    assert body["status"] == "merged"
    return str(body["actions"][0]["compensation"]["args"]["draft_id"])


def _create_send_patch(client: TestClient, draft_id: str) -> dict[str, Any]:
    res = client.post("/api/patches/send", json={"draftId": draft_id})
    assert res.status_code == 200
    return res.json()


@contextmanager
def _forbid_mcp_writes(monkeypatch: pytest.MonkeyPatch) -> Iterator[list[str]]:
    calls: list[str] = []

    async def _deny_write(
        self: McpGateway,
        tool_name: str,
        arguments: dict[str, Any],
        *,
        token: object,
    ) -> dict[str, Any]:
        calls.append(tool_name)
        raise AssertionError(f"Unexpected MCP write call: {tool_name}")

    with monkeypatch.context() as mp:
        mp.setattr(McpGateway, "call_write_tool", _deny_write)
        yield calls


def _parse_utc(iso_str: str) -> datetime:
    dt = datetime.fromisoformat(iso_str)
    assert dt.tzinfo is not None
    assert dt.utcoffset() == timedelta(0)
    return dt


def _attach_settle_clock(app: Any, initial: str) -> Callable[[str], None]:
    from app.clock import FixedClock, get_settle_clock

    state = {"clock": FixedClock(initial)}
    app.dependency_overrides[get_settle_clock] = lambda: state["clock"]

    def _set_time(new_iso: str) -> None:
        state["clock"] = FixedClock(new_iso)

    return _set_time


def test_utc_clock_abstraction_and_env_override(monkeypatch: pytest.MonkeyPatch) -> None:
    from app.clock import Clock, FixedClock, SystemClock, get_settle_clock, utc_now_iso

    monkeypatch.setenv("SANDBOX_NOW", DEMO_NOW)
    monkeypatch.delenv("LIFELINT_FIXED_UTC_NOW", raising=False)

    before_utc = datetime.now(UTC)
    sys_clock = SystemClock()
    now_dt = sys_clock.now_utc()
    after_utc = datetime.now(UTC)

    clock: Clock = sys_clock
    assert callable(clock.now_utc)
    assert callable(clock.now_utc_iso)
    assert now_dt.tzinfo == UTC
    assert now_dt.utcoffset() == timedelta(0)
    assert before_utc - timedelta(seconds=5) <= now_dt <= after_utc + timedelta(seconds=5)
    assert abs((now_dt - datetime.fromisoformat(DEMO_NOW)).total_seconds()) > 60
    assert abs((_parse_utc(sys_clock.now_utc_iso()) - now_dt).total_seconds()) <= 2

    # Empty env value falls back to real wall UTC.
    monkeypatch.setenv("LIFELINT_FIXED_UTC_NOW", "")
    assert (
        before_utc - timedelta(seconds=5)
        <= SystemClock().now_utc()
        <= datetime.now(UTC) + timedelta(seconds=5)
    )

    # Non-empty LIFELINT_FIXED_UTC_NOW overrides SystemClock and utc_now_iso cleanly.
    monkeypatch.setenv("LIFELINT_FIXED_UTC_NOW", "2030-06-15T14:30:00Z")
    expected_utc = datetime(2030, 6, 15, 14, 30, tzinfo=UTC)
    assert SystemClock().now_utc() == expected_utc
    assert _parse_utc(utc_now_iso()) == expected_utc
    assert get_settle_clock().now_utc() == expected_utc

    # FixedClock accepts both ISO string and offset-aware datetime, normalizing to UTC.
    fixed_str = FixedClock("2031-01-02T03:04:05+00:00")
    assert fixed_str.now_utc() == datetime(2031, 1, 2, 3, 4, 5, tzinfo=UTC)
    assert _parse_utc(fixed_str.now_utc_iso()) == datetime(2031, 1, 2, 3, 4, 5, tzinfo=UTC)

    fixed_dt = FixedClock(
        datetime(2031, 1, 2, 8, 34, 5, tzinfo=timezone(timedelta(hours=5, minutes=30)))
    )
    assert fixed_dt.now_utc() == datetime(2031, 1, 2, 3, 4, 5, tzinfo=UTC)


def test_create_send_patch_contract_and_rejections(
    isolated_env: tuple[Path, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    workspace_db, lifelint_db = isolated_env
    client = TestClient(create_app())
    draft_id = _create_neha_draft(client)

    pre_hash = workspace_state_hash(workspace_db)
    current_gv = get_graph_version(lifelint_db)

    with _forbid_mcp_writes(monkeypatch) as write_calls:
        # Non-send patches return empty list from /settle.
        p1_settle = client.get("/api/patches/p_001/settle")
        assert p1_settle.status_code == 200
        assert p1_settle.json() == []

        # Creating a send patch performs zero MCP writes and returns a verified proposed ChangeSet.
        res = client.post("/api/patches/send", json={"draftId": draft_id})
        assert res.status_code == 200
        assert write_calls == []
        assert workspace_state_hash(workspace_db) == pre_hash

        send_patch = res.json()
        send_patch_id = send_patch["id"]
        assert send_patch["status"] == "proposed"
        assert send_patch["title"] == "Send reply to Neha"
        assert send_patch["violationIds"] == []
        assert send_patch["graphVersion"] == current_gv
        assert len(send_patch["actions"]) == 1

        action = send_patch["actions"][0]
        assert action["tool"] == "mail_schedule_send"
        assert action["risk"] == "irreversible"
        assert action["policy"]["decision"] == "ask"
        assert action["args"]["draft_id"] == draft_id
        assert action["compensation"] == {
            "tool": "mail_cancel_send",
            "args": {"send_id": "$result.send_id"},
        }

        fetched = client.get(f"/api/patches/{send_patch_id}")
        assert fetched.status_code == 200
        assert fetched.json() == send_patch
        assert any(p["id"] == send_patch_id for p in client.get("/api/patches").json())

        before_merge_settle = client.get(f"/api/patches/{send_patch_id}/settle")
        assert before_merge_settle.status_code == 200
        assert before_merge_settle.json() == []

        # Missing draft -> 404, zero writes.
        missing = client.post("/api/patches/send", json={"draftId": "d_does_not_exist"})
        assert missing.status_code == 404
        assert write_calls == []
        assert workspace_state_hash(workspace_db) == pre_hash

        # Untrusted recipient ('p_evil') and missing recipient ('p_unknown') -> 403, zero writes.
        with connect(workspace_db) as wconn:
            wconn.execute(
                "INSERT INTO drafts (id, to_person_id, subject, body, created_at) "
                "VALUES (?, ?, ?, ?, ?)",
                ("d_untrusted", "p_evil", "Untrusted", "Nope", DEMO_NOW),
            )
            wconn.execute(
                "INSERT INTO drafts (id, to_person_id, subject, body, created_at) "
                "VALUES (?, ?, ?, ?, ?)",
                ("d_missing_recipient", "p_unknown_person", "Missing", "Nope", DEMO_NOW),
            )
        hash_with_bad_drafts = workspace_state_hash(workspace_db)

        for bad_draft_id in ("d_untrusted", "d_missing_recipient"):
            denied = client.post("/api/patches/send", json={"draftId": bad_draft_id})
            assert denied.status_code == 403
            assert "error" in denied.json()
            assert write_calls == []
            assert workspace_state_hash(workspace_db) == hash_with_bad_drafts

    # Merge the valid send patch -> draft now has a 'scheduled' send -> duplicate /send returns 409.
    monkeypatch.setenv("LIFELINT_FIXED_UTC_NOW", "2030-05-01T10:00:00+00:00")
    merged = client.post(
        f"/api/patches/{send_patch_id}/merge",
        json={"approvedActionIds": [action["id"]]},
    )
    assert merged.status_code == 200
    scheduled_hash = workspace_state_hash(workspace_db)

    with _forbid_mcp_writes(monkeypatch) as write_calls_2:
        dup_scheduled = client.post("/api/patches/send", json={"draftId": draft_id})
        assert dup_scheduled.status_code == 409
        assert write_calls_2 == []
        assert workspace_state_hash(workspace_db) == scheduled_hash

        # Finalize send past settle window -> draft has a 'sent' send -> /send still returns 409.
        monkeypatch.setenv("LIFELINT_FIXED_UTC_NOW", "2030-05-01T10:01:00+00:00")
        settled = client.get(f"/api/patches/{send_patch_id}/settle")
        assert settled.status_code == 200
        assert settled.json()[0]["state"] == "sent"
        sent_hash = workspace_state_hash(workspace_db)

        dup_sent = client.post("/api/patches/send", json={"draftId": draft_id})
        assert dup_sent.status_code == 409
        assert write_calls_2 == []
        assert workspace_state_hash(workspace_db) == sent_hash


def test_send_merge_requires_approval_and_uses_real_utc_clock_independent_of_demo_now(
    isolated_env: tuple[Path, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    workspace_db, _ = isolated_env
    monkeypatch.delenv("LIFELINT_FIXED_UTC_NOW", raising=False)
    monkeypatch.setenv("SETTLE_SECONDS", "30")
    get_settings.cache_clear()

    client = TestClient(create_app())
    draft_id = _create_neha_draft(client)
    assert client.get("/api/loom").json()["now"] == SANDBOX_NOW_UTC

    send_patch = _create_send_patch(client, draft_id)
    send_patch_id = send_patch["id"]
    act_id = send_patch["actions"][0]["id"]
    pre_merge_hash = workspace_state_hash(workspace_db)

    # Without explicit approval in approvedActionIds -> 400 and no MCP writes.
    with _forbid_mcp_writes(monkeypatch) as write_calls:
        unapproved = client.post(
            f"/api/patches/{send_patch_id}/merge",
            json={"approvedActionIds": []},
        )
        assert unapproved.status_code == 400
        assert write_calls == []
        assert workspace_state_hash(workspace_db) == pre_merge_hash

    before_utc = datetime.now(UTC)
    merged = client.post(
        f"/api/patches/{send_patch_id}/merge",
        json={"approvedActionIds": [act_id]},
    )
    assert merged.status_code == 200
    assert merged.json()["status"] == "merged"

    settle_res = client.get(f"/api/patches/{send_patch_id}/settle")
    after_utc = datetime.now(UTC)
    assert settle_res.status_code == 200
    statuses = settle_res.json()
    assert len(statuses) == 1

    item = statuses[0]
    assert set(item.keys()) == SETTLE_STATUS_KEYS
    assert item["draftId"] == draft_id
    assert item["state"] == "scheduled"
    assert item["windowSeconds"] == 30
    assert item["simulated"] is True
    assert 0 <= item["remainingSeconds"] <= 30

    scheduled_dt = _parse_utc(item["scheduledAt"])
    due_dt = _parse_utc(item["dueAt"])
    server_dt = _parse_utc(item["serverNow"])

    assert due_dt - scheduled_dt == timedelta(seconds=30)
    assert before_utc - timedelta(seconds=5) <= scheduled_dt <= after_utc + timedelta(seconds=5)
    assert before_utc - timedelta(seconds=5) <= server_dt <= after_utc + timedelta(seconds=5)
    assert abs((scheduled_dt - datetime.fromisoformat(DEMO_NOW)).total_seconds()) > 60
    assert client.get("/api/loom").json()["now"] == SANDBOX_NOW_UTC

    # Non-send merged patch still returns [] for /settle (replan after graphVersion bump).
    replan_res = client.post("/api/patches/replan")
    assert replan_res.status_code == 200
    replanned_id = replan_res.json()[0]["id"]
    p1_merge = client.post(f"/api/patches/{replanned_id}/merge", json={"approvedActionIds": []})
    assert p1_merge.status_code == 200
    p1_settle = client.get(f"/api/patches/{replanned_id}/settle")
    assert p1_settle.status_code == 200
    assert p1_settle.json() == []


def test_settle_countdown_and_finalization_via_dependency_override(
    isolated_env: tuple[Path, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    workspace_db, lifelint_db = isolated_env
    monkeypatch.delenv("LIFELINT_FIXED_UTC_NOW", raising=False)
    app = create_app()
    set_time = _attach_settle_clock(app, "2030-07-01T12:00:00+00:00")
    client = TestClient(app)

    draft_id = _create_neha_draft(client)
    send_patch = _create_send_patch(client, draft_id)
    send_patch_id = send_patch["id"]
    act_id = send_patch["actions"][0]["id"]

    merged = client.post(
        f"/api/patches/{send_patch_id}/merge",
        json={"approvedActionIds": [act_id]},
    )
    assert merged.status_code == 200

    s0 = client.get(f"/api/patches/{send_patch_id}/settle").json()[0]
    assert set(s0.keys()) == SETTLE_STATUS_KEYS
    assert s0["state"] == "scheduled"
    assert s0["windowSeconds"] == 20
    assert s0["remainingSeconds"] == 20
    assert s0["simulated"] is True
    assert _parse_utc(s0["scheduledAt"]) == datetime(2030, 7, 1, 12, 0, 0, tzinfo=UTC)
    assert _parse_utc(s0["dueAt"]) == datetime(2030, 7, 1, 12, 0, 20, tzinfo=UTC)
    assert _parse_utc(s0["serverNow"]) == datetime(2030, 7, 1, 12, 0, 0, tzinfo=UTC)

    set_time("2030-07-01T12:00:08+00:00")
    s8 = client.get(f"/api/patches/{send_patch_id}/settle").json()[0]
    assert s8["state"] == "scheduled"
    assert s8["remainingSeconds"] == 12
    assert _parse_utc(s8["serverNow"]) == datetime(2030, 7, 1, 12, 0, 8, tzinfo=UTC)

    set_time("2030-07-01T12:00:19+00:00")
    s19 = client.get(f"/api/patches/{send_patch_id}/settle").json()[0]
    assert s19["state"] == "scheduled"
    assert s19["remainingSeconds"] == 1

    # Boundary serverNow == dueAt finalizes send to 'sent' and records settle.sent once.
    set_time("2030-07-01T12:00:20+00:00")
    s20 = client.get(f"/api/patches/{send_patch_id}/settle").json()[0]
    assert s20["state"] == "sent"
    assert s20["remainingSeconds"] == 0
    assert _parse_utc(s20["serverNow"]) == datetime(2030, 7, 1, 12, 0, 20, tzinfo=UTC)

    with connect(workspace_db) as wconn:
        row = wconn.execute("SELECT state FROM sends WHERE id = ?", (s0["sendId"],)).fetchone()
        assert row is not None
        assert str(row["state"]) == "sent"

    # Polling again later does not duplicate settle.sent in audit_log.
    set_time("2030-07-01T12:00:25+00:00")
    s25 = client.get(f"/api/patches/{send_patch_id}/settle").json()[0]
    assert s25["state"] == "sent"
    assert s25["remainingSeconds"] == 0

    audit_body = client.get("/api/audit").json()
    assert audit_body["chainValid"] is True
    sent_events = [
        e
        for e in audit_body["entries"]
        if e["event"] == "settle.sent" and e["payload"].get("send_id") == s0["sendId"]
    ]
    assert len(sent_events) == 1
    assert audit.verify(lifelint_db) == (True, None)


def test_cancel_inside_window_reverts_patch_preserves_draft_and_allows_reschedule(
    isolated_env: tuple[Path, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    workspace_db, lifelint_db = isolated_env
    monkeypatch.delenv("LIFELINT_FIXED_UTC_NOW", raising=False)
    app = create_app()
    set_time = _attach_settle_clock(app, "2030-08-01T09:00:00+00:00")
    client = TestClient(app)

    draft_id = _create_neha_draft(client)
    pre_send_hash = workspace_state_hash(workspace_db)

    send_patch = _create_send_patch(client, draft_id)
    send_patch_id = send_patch["id"]
    act_id = send_patch["actions"][0]["id"]
    assert (
        client.post(
            f"/api/patches/{send_patch_id}/merge",
            json={"approvedActionIds": [act_id]},
        ).status_code
        == 200
    )

    scheduled_status = client.get(f"/api/patches/{send_patch_id}/settle").json()[0]
    send_id = scheduled_status["sendId"]
    assert scheduled_status["state"] == "scheduled"

    # Cancel inside window (t0 + 5s < t0 + 20s).
    set_time("2030-08-01T09:00:05+00:00")
    rev1 = client.post(f"/api/patches/{send_patch_id}/revert")
    assert rev1.status_code == 200
    assert rev1.json() == {"status": "reverted"}

    assert client.get(f"/api/patches/{send_patch_id}").json()["status"] == "reverted"
    assert workspace_state_hash(workspace_db) == pre_send_hash

    with connect(workspace_db) as wconn:
        send_row = wconn.execute("SELECT state FROM sends WHERE id = ?", (send_id,)).fetchone()
        draft_row = wconn.execute(
            "SELECT id, to_person_id FROM drafts WHERE id = ?",
            (draft_id,),
        ).fetchone()
    assert send_row is not None and str(send_row["state"]) == "cancelled"
    assert draft_row is not None and str(draft_row["to_person_id"]) == "p_neha"

    # /settle returns state='cancelled' (NOT []) after cancelling inside window.
    after_cancel = client.get(f"/api/patches/{send_patch_id}/settle")
    assert after_cancel.status_code == 200
    statuses = after_cancel.json()
    assert len(statuses) == 1
    assert set(statuses[0].keys()) == SETTLE_STATUS_KEYS
    assert statuses[0]["sendId"] == send_id
    assert statuses[0]["draftId"] == draft_id
    assert statuses[0]["state"] == "cancelled"
    assert statuses[0]["simulated"] is True
    assert isinstance(statuses[0]["remainingSeconds"], int)
    assert statuses[0]["remainingSeconds"] >= 0

    # Double cancel inside window returns 409 and changes nothing.
    with _forbid_mcp_writes(monkeypatch) as write_calls:
        rev2 = client.post(f"/api/patches/{send_patch_id}/revert")
        assert rev2.status_code == 409
        assert "error" in rev2.json()
        assert write_calls == []
        assert workspace_state_hash(workspace_db) == pre_send_hash
        assert client.get(f"/api/patches/{send_patch_id}").json()["status"] == "reverted"

    # Intact draft can be scheduled again via a fresh send patch.
    re_send = client.post("/api/patches/send", json={"draftId": draft_id})
    assert re_send.status_code == 200
    re_patch = re_send.json()
    assert re_patch["id"] != send_patch_id
    assert re_patch["status"] == "proposed"

    re_merge = client.post(
        f"/api/patches/{re_patch['id']}/merge",
        json={"approvedActionIds": [re_patch["actions"][0]["id"]]},
    )
    assert re_merge.status_code == 200
    re_settle = client.get(f"/api/patches/{re_patch['id']}/settle").json()
    assert len(re_settle) == 1
    assert re_settle[0]["state"] == "scheduled"
    assert re_settle[0]["draftId"] == draft_id

    audit_body = client.get("/api/audit").json()
    assert audit_body["chainValid"] is True
    assert any(e["event"] == "settle.cancelled" for e in audit_body["entries"])
    assert any(e["event"] == "patch.reverted" for e in audit_body["entries"])
    assert audit.verify(lifelint_db) == (True, None)


def test_cancel_after_window_finalizes_returns_409_already_sent_and_double_cancel_is_noop(
    isolated_env: tuple[Path, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    workspace_db, lifelint_db = isolated_env
    monkeypatch.delenv("LIFELINT_FIXED_UTC_NOW", raising=False)
    app = create_app()
    set_time = _attach_settle_clock(app, "2030-09-01T10:00:00+00:00")
    client = TestClient(app)

    draft_id = _create_neha_draft(client)
    send_patch = _create_send_patch(client, draft_id)
    send_patch_id = send_patch["id"]
    act_id = send_patch["actions"][0]["id"]
    assert (
        client.post(
            f"/api/patches/{send_patch_id}/merge",
            json={"approvedActionIds": [act_id]},
        ).status_code
        == 200
    )

    # Advance past settle window WITHOUT calling /settle first.
    set_time("2030-09-01T10:00:25+00:00")
    rev1 = client.post(f"/api/patches/{send_patch_id}/revert")
    assert rev1.status_code == 409
    err1 = rev1.json()["error"]
    assert err1["code"] == "SETTLE_ALREADY_SENT"
    assert "already sent" in err1["message"].lower()

    assert client.get(f"/api/patches/{send_patch_id}").json()["status"] == "merged"
    settle_after = client.get(f"/api/patches/{send_patch_id}/settle").json()
    assert len(settle_after) == 1
    assert settle_after[0]["state"] == "sent"
    assert settle_after[0]["remainingSeconds"] == 0
    send_id = settle_after[0]["sendId"]

    with connect(workspace_db) as wconn:
        sends_before = [
            dict(r) for r in wconn.execute("SELECT * FROM sends ORDER BY id").fetchall()
        ]
        drafts_before = [
            dict(r) for r in wconn.execute("SELECT * FROM drafts ORDER BY id").fetchall()
        ]
    ws_hash_before = workspace_state_hash(workspace_db)
    gv_before = get_graph_version(lifelint_db)
    audit_before = client.get("/api/audit").json()["entries"]
    sent_count_before = sum(1 for e in audit_before if e["event"] == "settle.sent")
    cancelled_count_before = sum(1 for e in audit_before if e["event"] == "settle.cancelled")
    reverted_count_before = sum(1 for e in audit_before if e["event"] == "patch.reverted")
    assert sent_count_before == 1
    assert cancelled_count_before == 0
    assert reverted_count_before == 0

    # 2nd cancel after window -> 409 again, nothing changes.
    rev2 = client.post(f"/api/patches/{send_patch_id}/revert")
    assert rev2.status_code == 409
    err2 = rev2.json()["error"]
    assert err2["code"] == "SETTLE_ALREADY_SENT"
    assert "already sent" in err2["message"].lower()

    assert workspace_state_hash(workspace_db) == ws_hash_before
    assert get_graph_version(lifelint_db) == gv_before
    assert client.get(f"/api/patches/{send_patch_id}").json()["status"] == "merged"
    with connect(workspace_db) as wconn:
        sends_after = [dict(r) for r in wconn.execute("SELECT * FROM sends ORDER BY id").fetchall()]
        drafts_after = [
            dict(r) for r in wconn.execute("SELECT * FROM drafts ORDER BY id").fetchall()
        ]
    assert sends_after == sends_before
    assert drafts_after == drafts_before
    assert sends_after[0]["id"] == send_id and sends_after[0]["state"] == "sent"

    audit_after = client.get("/api/audit").json()
    assert audit_after["chainValid"] is True
    assert sum(1 for e in audit_after["entries"] if e["event"] == "settle.sent") == 1
    assert sum(1 for e in audit_after["entries"] if e["event"] == "settle.cancelled") == 0
    assert sum(1 for e in audit_after["entries"] if e["event"] == "patch.reverted") == 0


def test_stdio_transport_honors_settle_clock_env_and_audit_chain(
    isolated_env: tuple[Path, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("MCP_TRANSPORT", "stdio")
    monkeypatch.setenv("LIFELINT_FIXED_UTC_NOW", "2031-05-01T08:00:00+00:00")
    get_settings.cache_clear()

    client = TestClient(create_app())
    draft_id = _create_neha_draft(client)
    send_patch = _create_send_patch(client, draft_id)
    send_patch_id = send_patch["id"]

    merged = client.post(
        f"/api/patches/{send_patch_id}/merge",
        json={"approvedActionIds": [send_patch["actions"][0]["id"]]},
    )
    assert merged.status_code == 200

    s0 = client.get(f"/api/patches/{send_patch_id}/settle").json()[0]
    assert s0["state"] == "scheduled"
    assert s0["remainingSeconds"] == 20
    assert _parse_utc(s0["scheduledAt"]) == datetime(2031, 5, 1, 8, 0, 0, tzinfo=UTC)
    assert _parse_utc(s0["dueAt"]) == datetime(2031, 5, 1, 8, 0, 20, tzinfo=UTC)

    monkeypatch.setenv("LIFELINT_FIXED_UTC_NOW", "2031-05-01T08:00:20+00:00")
    s20 = client.get(f"/api/patches/{send_patch_id}/settle").json()[0]
    assert s20["state"] == "sent"
    assert s20["remainingSeconds"] == 0
    assert client.get("/api/audit").json()["chainValid"] is True


async def test_mcp_write_guard_and_full_audit_chain_on_send_lifecycle(
    isolated_env: tuple[Path, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    workspace_db, lifelint_db = isolated_env
    monkeypatch.delenv("LIFELINT_FIXED_UTC_NOW", raising=False)
    app = create_app()
    set_time = _attach_settle_clock(app, "2030-10-01T14:00:00+00:00")
    client = TestClient(app)

    # Direct MCP writes outside SagaExecutor are blocked with UnauthorizedWriteError.
    gateway = McpGateway(workspace_db, DEMO_NOW, transport="inproc")
    pre_hash = workspace_state_hash(workspace_db)
    with pytest.raises(UnauthorizedWriteError):
        await gateway.call_write_tool(
            "mail_schedule_send",
            {"draft_id": "d_fake", "delay_seconds": 20, "idempotency_key": "unauth_send"},
            token=None,
        )
    with pytest.raises(UnauthorizedWriteError):
        await gateway.call_write_tool(
            "mail_cancel_send",
            {"send_id": "s_fake", "idempotency_key": "unauth_cancel"},
            token="forged-token",
        )
    assert workspace_state_hash(workspace_db) == pre_hash

    # Spy on McpGateway.call_write_tool to assert every MCP write carries a valid executor token.
    recorded_writes: list[tuple[str, bool]] = []
    real_call_write = McpGateway.call_write_tool

    async def _spy_call_write(
        self: McpGateway,
        tool_name: str,
        arguments: dict[str, Any],
        *,
        token: object,
    ) -> dict[str, Any]:
        valid = verify_write_token(token)
        recorded_writes.append((tool_name, valid))
        assert valid is True
        return await real_call_write(self, tool_name, arguments, token=token)

    monkeypatch.setattr(McpGateway, "call_write_tool", _spy_call_write)

    draft_id = _create_neha_draft(client)
    writes_after_draft = len(recorded_writes)

    send_patch_1 = _create_send_patch(client, draft_id)
    assert len(recorded_writes) == writes_after_draft  # Zero writes on send-patch creation.

    assert (
        client.post(
            f"/api/patches/{send_patch_1['id']}/merge",
            json={"approvedActionIds": [send_patch_1["actions"][0]["id"]]},
        ).status_code
        == 200
    )
    set_time("2030-10-01T14:00:05+00:00")
    assert client.post(f"/api/patches/{send_patch_1['id']}/revert").status_code == 200

    # Re-create and finalize to exercise settle.sent as well.
    send_patch_2 = _create_send_patch(client, draft_id)
    assert (
        client.post(
            f"/api/patches/{send_patch_2['id']}/merge",
            json={"approvedActionIds": [send_patch_2["actions"][0]["id"]]},
        ).status_code
        == 200
    )
    writes_before_finalize = len(recorded_writes)
    set_time("2030-10-01T14:00:30+00:00")
    assert client.get(f"/api/patches/{send_patch_2['id']}/settle").json()[0]["state"] == "sent"
    assert len(recorded_writes) == writes_before_finalize  # Finalizing only updates settle queue.

    assert [tool for tool, _ in recorded_writes] == [
        "mail_create_draft",
        "mail_schedule_send",
        "mail_cancel_send",
        "mail_schedule_send",
    ]
    assert all(valid for _, valid in recorded_writes)

    audit_res = client.get("/api/audit")
    assert audit_res.status_code == 200
    audit_body = audit_res.json()
    assert audit_body["chainValid"] is True
    assert audit.verify(lifelint_db) == (True, None)

    events = {entry["event"] for entry in audit_body["entries"]}
    for expected in (
        "seed.reset",
        "scan.started",
        "scan.finished",
        "patch.proposed",
        "patch.verified",
        "user.approve",
        "settle.scheduled",
        "patch.merged",
        "settle.cancelled",
        "patch.reverted",
        "settle.sent",
    ):
        assert expected in events

    with connect(workspace_db) as wconn:
        draft_row = wconn.execute("SELECT body FROM drafts WHERE id = ?", (draft_id,)).fetchone()
    assert draft_row is not None
    assert str(draft_row["body"]) not in json.dumps(audit_body["entries"])
