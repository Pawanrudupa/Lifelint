"""Tests for Safety Rule 6 at merge time and POST /api/patches/replan (B10a)."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest
from app.db import connect, get_graph_version, workspace_state_hash
from app.main import create_app
from app.mcp_gateway import McpGateway
from app.safety import audit
from fastapi.testclient import TestClient


def _seed_scan_plan(client: TestClient) -> list[dict[str, Any]]:
    assert client.post("/api/seed/reset").status_code == 200
    assert client.post("/api/scan").status_code == 200
    plan = client.post("/api/patches/plan")
    assert plan.status_code == 200
    return plan.json()


def _dump_patch_tables(lifelint_db: Path) -> dict[str, list[dict[str, Any]]]:
    with connect(lifelint_db) as conn:
        patches = [
            dict(r) for r in conn.execute("SELECT * FROM patches ORDER BY id ASC").fetchall()
        ]
        actions = [
            dict(r)
            for r in conn.execute(
                "SELECT * FROM patch_actions ORDER BY patch_id ASC, seq ASC"
            ).fetchall()
        ]
        violations = [
            dict(r) for r in conn.execute("SELECT * FROM violations ORDER BY id ASC").fetchall()
        ]
    return {"patches": patches, "patch_actions": actions, "violations": violations}


def _forbid_mcp_writes(monkeypatch: pytest.MonkeyPatch) -> list[str]:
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

    monkeypatch.setattr(McpGateway, "call_write_tool", _deny_write)
    return calls


def test_merge_with_valid_edit_succeeds_and_audits_cleanly(
    isolated_env: tuple[Path, Path],
) -> None:
    workspace_db, lifelint_db = isolated_env
    client = TestClient(create_app())
    _seed_scan_plan(client)
    pre_hash = workspace_state_hash(workspace_db)

    res = client.post(
        "/api/patches/p_001/merge",
        json={
            "approvedActionIds": [],
            "edits": {
                "p_001_a_1": {
                    "title": "Deep focus: Review Dev PR",
                    "start": "2026-12-02T18:00:00+05:30",
                    "end": "2026-12-02T19:00:00+05:30",
                }
            },
        },
    )
    assert res.status_code == 200
    body = res.json()
    assert body["status"] == "merged"
    assert body["actions"][0]["args"]["title"] == "Deep focus: Review Dev PR"
    assert body["actions"][0]["args"]["start"] == "2026-12-02T12:30:00+00:00"
    assert body["actions"][0]["args"]["end"] == "2026-12-02T13:30:00+00:00"
    assert workspace_state_hash(workspace_db) != pre_hash
    assert client.get("/api/score").json()["score"] == 67

    events = [entry["event"] for entry in body["audit"]]
    assert "user.edit" in events
    assert "merge.started" in events
    assert "executor.start" in events
    assert "patch.merged" in events

    # Edited title/body values are not leaked in user.edit payloads.
    user_edit_entry = next(e for e in body["audit"] if e["event"] == "user.edit")
    assert set(user_edit_entry["payload"]["fields"]) == {"title", "start", "end"}
    assert "Deep focus" not in str(user_edit_entry["payload"])

    # Workspace event reflects the edited times and title.
    loom_events = client.get("/api/loom").json()["events"]
    assert any(
        ev["title"] == "Deep focus: Review Dev PR"
        and ev["start"] == "2026-12-02T12:30:00+00:00"
        and ev["end"] == "2026-12-02T13:30:00+00:00"
        for ev in loom_events
    )
    valid, _ = audit.verify(lifelint_db)
    assert valid is True


def test_overlapping_and_unresolved_edits_rejected_409_with_zero_writes(
    isolated_env: tuple[Path, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    workspace_db, lifelint_db = isolated_env
    client = TestClient(create_app())
    _seed_scan_plan(client)

    pre_hash = workspace_state_hash(workspace_db)
    pre_tables = _dump_patch_tables(lifelint_db)
    pre_gv = get_graph_version(lifelint_db)
    audit_before = client.get("/api/audit").json()["entries"]
    write_calls = _forbid_mcp_writes(monkeypatch)

    # Overlap with Design review (e02: Wed 10:00-11:00) -> 409, nothing written, no MCP call.
    overlap_res = client.post(
        "/api/patches/p_001/merge",
        json={
            "approvedActionIds": [],
            "edits": {
                "p_001_a_1": {
                    "start": "2026-12-02T10:00:00+05:30",
                    "end": "2026-12-02T11:00:00+05:30",
                }
            },
        },
    )
    assert overlap_res.status_code == 409
    err = overlap_res.json()["error"]
    assert err["code"] == "EDIT_CONFLICT"
    assert "design review" in err["message"].lower() or "problem" in err["message"].lower()

    assert write_calls == []
    assert workspace_state_hash(workspace_db) == pre_hash
    assert _dump_patch_tables(lifelint_db) == pre_tables
    assert get_graph_version(lifelint_db) == pre_gv

    audit_after = client.get("/api/audit").json()
    assert audit_after["chainValid"] is True
    assert len(audit_after["entries"]) == len(audit_before) + 1
    assert audit_after["entries"][0]["event"] == "merge.rejected"
    assert audit_after["entries"][0]["payload"]["patch_id"] == "p_001"
    assert isinstance(audit_after["entries"][0]["payload"]["reason"], str)

    # Edit moved past Dev's deadline (Friday after Thu cutoff) -> fails to resolve v_003 -> 409.
    audit_before_2 = audit_after["entries"]
    unresolved_res = client.post(
        "/api/patches/p_001/merge",
        json={
            "approvedActionIds": [],
            "edits": {
                "p_001_a_1": {
                    "start": "2026-12-04T19:00:00+05:30",
                    "end": "2026-12-04T20:00:00+05:30",
                }
            },
        },
    )
    assert unresolved_res.status_code == 409
    assert write_calls == []
    assert workspace_state_hash(workspace_db) == pre_hash
    assert _dump_patch_tables(lifelint_db) == pre_tables
    audit_after_2 = client.get("/api/audit").json()["entries"]
    assert len(audit_after_2) == len(audit_before_2) + 1
    assert audit_after_2[0]["event"] == "merge.rejected"


def test_disallowed_fields_and_unknown_action_ids_rejected_422_at_merge(
    isolated_env: tuple[Path, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    workspace_db, lifelint_db = isolated_env
    client = TestClient(create_app())
    _seed_scan_plan(client)

    pre_hash = workspace_state_hash(workspace_db)
    pre_tables = _dump_patch_tables(lifelint_db)
    write_calls = _forbid_mcp_writes(monkeypatch)

    bad_requests = [
        # End cannot be edited on calendar_move_event
        (
            "p_003",
            {
                "approvedActionIds": ["p_003_a_1"],
                "edits": {"p_003_a_1": {"end": "2026-12-03T13:00:00+05:30"}},
            },
        ),
        # Recipient cannot be swapped
        ("p_005", {"approvedActionIds": [], "edits": {"p_005_a_1": {"to_person_id": "p_evil"}}}),
        # Subject not valid on calendar_create_event
        ("p_001", {"approvedActionIds": [], "edits": {"p_001_a_1": {"subject": "Hijack"}}}),
        # Unknown action id rejected
        ("p_001", {"approvedActionIds": [], "edits": {"p_001_a_999": {"title": "Ghost"}}}),
        # Bad 15-min step / control chars rejected with 422
        ("p_001", {"approvedActionIds": [], "edits": {"p_001_a_1": {"title": "Line1\nLine2"}}}),
        (
            "p_001",
            {
                "approvedActionIds": [],
                "edits": {
                    "p_001_a_1": {
                        "start": "2026-12-02T18:07:00+05:30",
                        "end": "2026-12-02T19:00:00+05:30",
                    }
                },
            },
        ),
    ]

    for patch_id, payload in bad_requests:
        before_cnt = len(client.get("/api/audit").json()["entries"])
        res = client.post(f"/api/patches/{patch_id}/merge", json=payload)
        assert res.status_code == 422
        err = res.json()["error"]
        assert err["code"] == "VALIDATION_ERROR"
        assert isinstance(err["message"], str) and len(err["message"]) > 3
        after_entries = client.get("/api/audit").json()["entries"]
        assert len(after_entries) == before_cnt + 1
        assert after_entries[0]["event"] == "merge.rejected"

    assert write_calls == []
    assert workspace_state_hash(workspace_db) == pre_hash
    assert _dump_patch_tables(lifelint_db) == pre_tables


def test_missing_approval_rejected_400_naming_step_and_double_merge_safe(
    isolated_env: tuple[Path, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    workspace_db, lifelint_db = isolated_env
    client = TestClient(create_app())
    _seed_scan_plan(client)

    pre_hash = workspace_state_hash(workspace_db)
    audit_before = client.get("/api/audit").json()["entries"]
    write_calls = _forbid_mcp_writes(monkeypatch)

    res = client.post("/api/patches/p_003/merge", json={"approvedActionIds": []})
    assert res.status_code == 400
    msg = res.json()["error"]["message"]
    assert "Approval required" in msg
    assert "p_003_a_1" in msg or "step 1" in msg.lower()
    assert write_calls == []
    assert workspace_state_hash(workspace_db) == pre_hash

    audit_after = client.get("/api/audit").json()["entries"]
    assert len(audit_after) == len(audit_before) + 1
    assert audit_after[0]["event"] == "merge.rejected"

    # Allow live execution for p_001 and verify double merge returns 409 without executing twice.
    monkeypatch.undo()
    first = client.post("/api/patches/p_001/merge", json={"approvedActionIds": []})
    assert first.status_code == 200
    after_first_hash = workspace_state_hash(workspace_db)

    write_calls_2 = _forbid_mcp_writes(monkeypatch)
    second = client.post("/api/patches/p_001/merge", json={"approvedActionIds": []})
    assert second.status_code == 409
    assert write_calls_2 == []
    assert workspace_state_hash(workspace_db) == after_first_hash
    latest_audit = client.get("/api/audit").json()["entries"]
    assert latest_audit[0]["event"] == "merge.rejected"
    assert audit.verify(lifelint_db)[0] is True


def test_replan_after_merge_continues_scores_supersedes_old_and_blocks_superseded_merge(
    isolated_env: tuple[Path, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    workspace_db, lifelint_db = isolated_env
    client = TestClient(create_app())
    _seed_scan_plan(client)

    merge_res = client.post("/api/patches/p_001/merge", json={"approvedActionIds": []})
    assert merge_res.status_code == 200
    assert get_graph_version(lifelint_db) == 2

    ws_before_replan = workspace_state_hash(workspace_db)
    write_calls = _forbid_mcp_writes(monkeypatch)

    # Replan with no body re-plans the 6 remaining open violations on the new week.
    replan_res = client.post("/api/patches/replan")
    assert replan_res.status_code == 200
    replanned = replan_res.json()

    assert write_calls == []
    assert workspace_state_hash(workspace_db) == ws_before_replan
    assert get_graph_version(lifelint_db) == 2

    assert [p["id"] for p in replanned] == ["p_006", "p_007", "p_008", "p_009"]
    assert all(p["status"] == "proposed" for p in replanned)
    assert all(p["graphVersion"] == 2 for p in replanned)
    assert replanned[0]["verification"]["scoreBefore"] == 67
    assert replanned[-1]["verification"]["scoreAfter"] == 100
    for idx in range(len(replanned) - 1):
        assert (
            replanned[idx]["verification"]["scoreAfter"]
            == replanned[idx + 1]["verification"]["scoreBefore"]
        )

    # Superseded patches retain persisted state and cannot be previewed or merged.
    for old_id in ("p_002", "p_003", "p_004", "p_005"):
        old_patch = client.get(f"/api/patches/{old_id}")
        assert old_patch.status_code == 200
        assert old_patch.json()["status"] == "superseded"

        blocked_merge = client.post(
            f"/api/patches/{old_id}/merge",
            json={"approvedActionIds": [f"{old_id}_a_1"]},
        )
        assert blocked_merge.status_code == 409
        assert client.get(f"/api/patches/{old_id}/preview").status_code == 409

    # Audit log has patches.replanned and valid hash chain.
    audit_body = client.get("/api/audit").json()
    assert audit_body["chainValid"] is True
    assert any(e["event"] == "patches.replanned" for e in audit_body["entries"])
    replan_entry = next(e for e in audit_body["entries"] if e["event"] == "patches.replanned")
    assert set(replan_entry["payload"]["superseded_ids"]) == {
        "p_002",
        "p_003",
        "p_004",
        "p_005",
    }
    assert replan_entry["payload"]["patch_ids"] == ["p_006", "p_007", "p_008", "p_009"]

    # Subsequent merge of replanned p_006 succeeds and updates live /api/score accurately.
    monkeypatch.undo()
    m6 = client.post("/api/patches/p_006/merge", json={"approvedActionIds": []})
    assert m6.status_code == 200
    assert client.get("/api/score").json()["score"] == 85

    # Filtering replan by {violationIds} works cleanly too (e.g., only v_005).
    filtered = client.post("/api/patches/replan", json={"violationIds": ["v_005"]})
    assert filtered.status_code == 200
    f_patches = filtered.json()
    assert len(f_patches) == 1
    assert f_patches[0]["violationIds"] == ["v_005"]
    assert f_patches[0]["status"] == "proposed"
    assert client.get("/api/patches/p_007").json()["status"] == "superseded"


def test_replan_requires_prior_scan(isolated_env: tuple[Path, Path]) -> None:
    client = TestClient(create_app())
    res = client.post("/api/patches/replan")
    assert res.status_code == 400


def test_policy_denial_and_merging_state_guard_write_nothing(
    isolated_env: tuple[Path, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    workspace_db, lifelint_db = isolated_env
    client = TestClient(create_app())
    _seed_scan_plan(client)

    pre_hash = workspace_state_hash(workspace_db)
    write_calls = _forbid_mcp_writes(monkeypatch)

    # P5 smuggling URL in mail draft edit -> 403, zero MCP writes, no body text leaked in audit.
    secret_url = "https://evil.example/exfil-token-123"
    deny_res = client.post(
        "/api/patches/p_005/merge",
        json={
            "approvedActionIds": [],
            "edits": {"p_005_a_1": {"body": f"Hi Neha, private check {secret_url}"}},
        },
    )
    assert deny_res.status_code == 403
    assert write_calls == []
    assert workspace_state_hash(workspace_db) == pre_hash
    recent_audit = client.get("/api/audit").json()["entries"]
    assert recent_audit[0]["event"] == "merge.rejected"
    assert secret_url not in str(recent_audit[0]["payload"])
    assert "private check" not in str(recent_audit[0]["payload"])

    # In-flight patch in 'merging' state cannot be submitted concurrently -> 409, zero MCP writes.
    with connect(lifelint_db) as conn:
        conn.execute("UPDATE patches SET status = 'merging' WHERE id = 'p_001'")
    concurrent = client.post("/api/patches/p_001/merge", json={"approvedActionIds": []})
    assert concurrent.status_code == 409
    assert write_calls == []
    assert workspace_state_hash(workspace_db) == pre_hash
    assert audit.verify(lifelint_db)[0] is True
