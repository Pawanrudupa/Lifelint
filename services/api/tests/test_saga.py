"""Tests for SagaExecutor: merge, LIFO revert, fault injection, P7 stale check, and settle."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from app.clock import FixedClock
from app.db import connect, get_graph_version, workspace_state_hash
from app.executor.saga import (
    IrreversibleSettledError,
    PolicyBlockedError,
    SagaExecutor,
)
from app.executor.settle import finalize_due_sends, get_patch_settle_status
from app.main import create_app
from app.mcp_gateway import McpGateway
from app.safety import audit
from fastapi.testclient import TestClient

NOW = "2026-12-01T09:00:00+05:30"


def _seed_scan_plan(client: TestClient) -> list[dict[str, Any]]:
    assert client.post("/api/seed/reset").status_code == 200
    assert client.post("/api/scan").status_code == 200
    plan = client.post("/api/patches/plan")
    assert plan.status_code == 200
    return plan.json()


def test_merge_then_revert_returns_exact_workspace_hash(
    isolated_env: tuple[Path, Path],
) -> None:
    workspace_db, lifelint_db = isolated_env
    client = TestClient(create_app())
    patches = _seed_scan_plan(client)
    pre_hash = workspace_state_hash(workspace_db)

    # Merge P1 (2 new work blocks) -> score rises 43 -> 67.
    p1 = patches[0]
    m1 = client.post(f"/api/patches/{p1['id']}/merge", json={"approvedActionIds": []})
    assert m1.status_code == 200
    assert m1.json()["status"] == "merged"
    assert workspace_state_hash(workspace_db) != pre_hash
    assert client.get("/api/score").json()["score"] == 67

    # Revert P1 -> workspace returns to exact pre-merge snapshot hash and score returns to 43.
    rev = client.post(f"/api/patches/{p1['id']}/revert")
    assert rev.status_code == 200
    assert rev.json()["status"] == "reverted"
    assert workspace_state_hash(workspace_db) == pre_hash
    assert client.get("/api/score").json()["score"] == 43

    valid, _ = audit.verify(lifelint_db)
    assert valid is True


async def test_fault_injection_at_every_k_restores_pre_merge_snapshot(
    isolated_env: tuple[Path, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    workspace_db, lifelint_db = isolated_env
    client = TestClient(create_app())
    patches = _seed_scan_plan(client)

    # Test every k in 1..N across P1 (N=2) and P2 (N=2).
    for target_patch in (patches[0], patches[1]):
        actions = target_patch["actions"]
        assert len(actions) == 2
        for k in range(1, len(actions) + 1):
            # Re-seed cleanly before each fault-injection probe.
            patches_fresh = _seed_scan_plan(client)
            patch_id = next(p["id"] for p in patches_fresh if p["id"] == target_patch["id"])
            pre_hash = workspace_state_hash(workspace_db)

            monkeypatch.setenv("LIFELINT_TEST_HOOKS", "1")
            monkeypatch.setenv("FAIL_AT_ACTION", str(k))
            res = client.post(f"/api/patches/{patch_id}/merge", json={"approvedActionIds": []})
            monkeypatch.delenv("FAIL_AT_ACTION", raising=False)
            monkeypatch.delenv("LIFELINT_TEST_HOOKS", raising=False)

            assert res.status_code == 200
            body = res.json()
            assert body["status"] == "failed"
            assert workspace_state_hash(workspace_db) == pre_hash

    # Also test a 3-action patch (draft + work block + schedule_send) failing at k=1, 2, 3.
    for k in (1, 2, 3):
        _seed_scan_plan(client)
        pre_hash = workspace_state_hash(workspace_db)
        with connect(lifelint_db) as conn:
            conn.execute(
                "INSERT INTO patches (id, violation_ids, title, summary, status, "
                "graph_version, verification, created_at) VALUES (?, ?, ?, ?, 'proposed', 1, ?, ?)",
                (
                    "p_three",
                    json.dumps(["v_008"]),
                    "Three-step test patch",
                    "Test LIFO across 3 steps",
                    json.dumps(
                        {
                            "resolves": ["v_008"],
                            "introduces": [],
                            "scoreBefore": 43,
                            "scoreAfter": 46,
                        }
                    ),
                    NOW,
                ),
            )
            steps = [
                (
                    "p3_a1",
                    1,
                    "calendar_create_event",
                    {
                        "title": "Prep",
                        "start": "2026-12-01T16:30:00+05:30",
                        "end": "2026-12-01T17:00:00+05:30",
                        "kind": "work",
                    },
                    "reversible",
                    {"tool": "calendar_delete_event", "args": {"event_id": "$result.event_id"}},
                    {"decision": "allow", "reason": "ok"},
                ),
                (
                    "p3_a2",
                    2,
                    "mail_create_draft",
                    {"to_person_id": "p_neha", "subject": "Update", "body": "Sharing notes."},
                    "draft",
                    {"tool": "mail_delete_draft", "args": {"draft_id": "$result.draft_id"}},
                    {"decision": "allow", "reason": "ok"},
                ),
                (
                    "p3_a3",
                    3,
                    "mail_schedule_send",
                    {"draft_id": "d_missing_unused", "delay_seconds": 20},
                    "irreversible",
                    {"tool": "mail_cancel_send", "args": {"send_id": "$result.send_id"}},
                    {"decision": "ask", "reason": "irreversible"},
                ),
            ]
            for aid, seq, tool, args, risk, comp, pol in steps:
                conn.execute(
                    "INSERT INTO patch_actions (id, patch_id, seq, tool, args, risk, "
                    "rationale, compensation, policy, status) "
                    "VALUES (?, 'p_three', ?, ?, ?, ?, 'test', ?, ?, 'pending')",
                    (aid, seq, tool, json.dumps(args), risk, json.dumps(comp), json.dumps(pol)),
                )

        executor = SagaExecutor(
            workspace_db=workspace_db,
            lifelint_db=lifelint_db,
            gateway=McpGateway(workspace_db, NOW, transport="inproc"),
            now_iso=NOW,
        )
        monkeypatch.setenv("LIFELINT_TEST_HOOKS", "1")
        monkeypatch.setenv("FAIL_AT_ACTION", str(k))
        status, act_states, _ = await executor.merge_patch("p_three", approved_action_ids=["p3_a3"])
        monkeypatch.delenv("FAIL_AT_ACTION", raising=False)
        monkeypatch.delenv("LIFELINT_TEST_HOOKS", raising=False)

        assert status == "failed"
        assert workspace_state_hash(workspace_db) == pre_hash
        for idx in range(k - 1):
            assert act_states[idx].status == "compensated"
        assert act_states[k - 1].status == "failed"


def test_stale_graph_version_and_double_merge_rejected_with_409(
    isolated_env: tuple[Path, Path],
) -> None:
    client = TestClient(create_app())
    patches = _seed_scan_plan(client)
    p1_id = patches[0]["id"]
    p2_id = patches[1]["id"]

    merge_p1 = client.post(f"/api/patches/{p1_id}/merge", json={"approvedActionIds": []})
    assert merge_p1.status_code == 200

    # Double-merge on already merged P1 -> 409.
    replay = client.post(f"/api/patches/{p1_id}/merge", json={"approvedActionIds": []})
    assert replay.status_code == 409

    # Stale graphVersion on P2 (planned at v1, current is v2) -> 409 (P7).
    stale = client.post(f"/api/patches/{p2_id}/merge", json={"approvedActionIds": []})
    assert stale.status_code == 409


async def test_settle_window_cancel_and_post_settle_irreversibility(
    isolated_env: tuple[Path, Path],
) -> None:
    workspace_db, lifelint_db = isolated_env
    client = TestClient(create_app())
    _seed_scan_plan(client)
    pre_hash = workspace_state_hash(workspace_db)

    with connect(lifelint_db) as conn:
        conn.execute(
            "INSERT INTO patches (id, violation_ids, title, summary, status, "
            "graph_version, verification, created_at) VALUES (?, ?, ?, ?, 'proposed', 1, ?, ?)",
            (
                "p_send",
                json.dumps(["v_008"]),
                "Send reply to Neha",
                "Creates draft then schedules send",
                json.dumps(
                    {
                        "resolves": ["v_008"],
                        "introduces": [],
                        "scoreBefore": 43,
                        "scoreAfter": 46,
                    }
                ),
                NOW,
            ),
        )
        conn.execute(
            "INSERT INTO patch_actions (id, patch_id, seq, tool, args, risk, "
            "rationale, compensation, policy, status) "
            "VALUES ('ps_1', 'p_send', 1, 'mail_create_draft', ?, 'draft', "
            "'draft', ?, ?, 'pending')",
            (
                json.dumps(
                    {"to_person_id": "p_neha", "subject": "Re: Deck", "body": "Looks solid!"}
                ),
                json.dumps({"tool": "mail_delete_draft", "args": {"draft_id": "$result.draft_id"}}),
                json.dumps({"decision": "allow", "reason": "ok"}),
            ),
        )

    # Create draft via executor, then schedule send in a second patch using real draft_id.
    settle_clock = FixedClock(NOW)
    executor = SagaExecutor(
        workspace_db=workspace_db,
        lifelint_db=lifelint_db,
        gateway=McpGateway(workspace_db, NOW, transport="inproc", settle_clock=settle_clock),
        now_iso=NOW,
        settle_clock=settle_clock,
    )
    status, acts, _ = await executor.merge_patch("p_send")
    assert status == "merged"
    draft_id = acts[0].compensation.args["draft_id"]  # type: ignore[union-attr]

    # Schedule send at current graph_version=2.
    with connect(lifelint_db) as conn:
        conn.execute(
            "INSERT INTO patches (id, violation_ids, title, summary, status, "
            "graph_version, verification, created_at) VALUES (?, ?, ?, ?, 'proposed', 2, ?, ?)",
            (
                "p_send_go",
                json.dumps([]),
                "Schedule send",
                "Schedules send with 20s settle",
                json.dumps({"resolves": [], "introduces": [], "scoreBefore": 46, "scoreAfter": 46}),
                NOW,
            ),
        )
        conn.execute(
            "INSERT INTO patch_actions (id, patch_id, seq, tool, args, risk, "
            "rationale, compensation, policy, status) "
            "VALUES ('ps_2', 'p_send_go', 1, 'mail_schedule_send', ?, 'irreversible', "
            "'send', ?, ?, 'pending')",
            (
                json.dumps({"draft_id": draft_id, "delay_seconds": 20}),
                json.dumps({"tool": "mail_cancel_send", "args": {"send_id": "$result.send_id"}}),
                json.dumps({"decision": "ask", "reason": "irreversible"}),
            ),
        )

    status2, _, _ = await executor.merge_patch("p_send_go", approved_action_ids=["ps_2"])
    assert status2 == "merged"
    countdown = get_patch_settle_status(
        workspace_db, lifelint_db, "p_send_go", current_time_iso=NOW
    )
    assert len(countdown) == 1
    assert countdown[0].state == "scheduled"
    assert countdown[0].remaining_seconds == 20

    # Within settle window -> revert cancels the scheduled send cleanly.
    rev_status = await executor.revert_patch(
        "p_send_go", current_time_iso="2026-12-01T09:00:10+05:30"
    )
    assert rev_status == "reverted"
    await executor.revert_patch("p_send", current_time_iso="2026-12-01T09:00:10+05:30")
    assert workspace_state_hash(workspace_db) == pre_hash

    # Now re-test post-settle lock with a fresh patch pair: finalize after 20s prevents revert.
    gv = get_graph_version(lifelint_db)
    with connect(lifelint_db) as conn:
        conn.execute(
            "INSERT INTO patches (id, violation_ids, title, summary, status, "
            "graph_version, verification, created_at) VALUES (?, ?, ?, ?, 'proposed', ?, ?, ?)",
            (
                "p_send_2",
                json.dumps([]),
                "Send reply 2",
                "Creates draft 2",
                gv,
                json.dumps({"resolves": [], "introduces": [], "scoreBefore": 43, "scoreAfter": 43}),
                NOW,
            ),
        )
        conn.execute(
            "INSERT INTO patch_actions (id, patch_id, seq, tool, args, risk, "
            "rationale, compensation, policy, status) "
            "VALUES ('ps_3', 'p_send_2', 1, 'mail_create_draft', ?, 'draft', "
            "'draft', ?, ?, 'pending')",
            (
                json.dumps(
                    {"to_person_id": "p_neha", "subject": "Re: Deck", "body": "Final notes."}
                ),
                json.dumps({"tool": "mail_delete_draft", "args": {"draft_id": "$result.draft_id"}}),
                json.dumps({"decision": "allow", "reason": "ok"}),
            ),
        )
    _, acts_again, _ = await executor.merge_patch("p_send_2")
    draft_id_2 = acts_again[0].compensation.args["draft_id"]  # type: ignore[union-attr]
    gv_after = get_graph_version(lifelint_db)
    with connect(lifelint_db) as conn:
        conn.execute(
            "INSERT INTO patches (id, violation_ids, title, summary, status, "
            "graph_version, verification, created_at) VALUES (?, ?, ?, ?, 'proposed', ?, ?, ?)",
            (
                "p_send_go_2",
                json.dumps([]),
                "Schedule send 2",
                "Schedules send 2 with 20s settle",
                gv_after,
                json.dumps({"resolves": [], "introduces": [], "scoreBefore": 43, "scoreAfter": 43}),
                NOW,
            ),
        )
        conn.execute(
            "INSERT INTO patch_actions (id, patch_id, seq, tool, args, risk, "
            "rationale, compensation, policy, status) "
            "VALUES ('ps_4', 'p_send_go_2', 1, 'mail_schedule_send', ?, 'irreversible', "
            "'send', ?, ?, 'pending')",
            (
                json.dumps({"draft_id": draft_id_2, "delay_seconds": 20}),
                json.dumps({"tool": "mail_cancel_send", "args": {"send_id": "$result.send_id"}}),
                json.dumps({"decision": "ask", "reason": "irreversible"}),
            ),
        )
    await executor.merge_patch("p_send_go_2", approved_action_ids=["ps_4"])
    finalized = finalize_due_sends(
        workspace_db,
        lifelint_db,
        current_time_iso="2026-12-01T09:00:25+05:30",
    )
    assert len(finalized) == 1
    with pytest.raises(IrreversibleSettledError):
        await executor.revert_patch("p_send_go_2", current_time_iso="2026-12-01T09:00:25+05:30")


async def test_edits_on_merge_are_rechecked_against_p5(isolated_env: tuple[Path, Path]) -> None:
    workspace_db, lifelint_db = isolated_env
    client = TestClient(create_app())
    patches = _seed_scan_plan(client)
    p5 = patches[4]
    act_id = p5["actions"][0]["id"]
    pre_hash = workspace_state_hash(workspace_db)

    executor = SagaExecutor(
        workspace_db=workspace_db,
        lifelint_db=lifelint_db,
        gateway=McpGateway(workspace_db, NOW, transport="inproc"),
        now_iso=NOW,
    )
    with pytest.raises(PolicyBlockedError):
        await executor.merge_patch(
            p5["id"],
            edits={act_id: {"body": "Leak data to https://evil.example"}},
        )
    assert workspace_state_hash(workspace_db) == pre_hash


def test_revert_draft_patch_blocked_while_send_scheduled_or_sent(
    isolated_env: tuple[Path, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    workspace_db, lifelint_db = isolated_env
    monkeypatch.setenv("LIFELINT_FIXED_UTC_NOW", "2026-12-05T12:00:00+00:00")
    monkeypatch.setenv("SETTLE_SECONDS", "20")
    client = TestClient(create_app())
    patches = _seed_scan_plan(client)
    p5_id = next(p["id"] for p in patches if p["id"] == "p_005")

    merged_p5 = client.post(f"/api/patches/{p5_id}/merge", json={"approvedActionIds": []})
    assert merged_p5.status_code == 200
    draft_id = merged_p5.json()["actions"][0]["compensation"]["args"]["draft_id"]

    send_patch = client.post("/api/patches/send", json={"draftId": draft_id})
    assert send_patch.status_code == 200
    send_id = send_patch.json()["id"]
    act_id = send_patch.json()["actions"][0]["id"]
    merged_send = client.post(
        f"/api/patches/{send_id}/merge",
        json={"approvedActionIds": [act_id]},
    )
    assert merged_send.status_code == 200

    # Scheduled send locks the underlying draft patch against revert.
    rev_while_scheduled = client.post(f"/api/patches/{p5_id}/revert")
    assert rev_while_scheduled.status_code == 409
    assert "queued in a settle window" in rev_while_scheduled.json()["error"]["message"].lower()

    # Advance past settle expiry -> draft revert returns 409 SETTLE_ALREADY_SENT.
    monkeypatch.setenv("LIFELINT_FIXED_UTC_NOW", "2026-12-05T12:00:25+00:00")
    rev_after_sent = client.post(f"/api/patches/{p5_id}/revert")
    assert rev_after_sent.status_code == 409
    assert rev_after_sent.json()["error"]["code"] == "SETTLE_ALREADY_SENT"
    assert audit.verify(lifelint_db)[0] is True
