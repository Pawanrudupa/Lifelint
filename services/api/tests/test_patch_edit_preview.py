"""Tests for POST /api/patches/{id}/preview validation, provenance, policy, and read-only safety."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from app.db import connect, get_graph_version, workspace_state_hash
from app.fixer.edits import validate_and_apply_patch_edits
from app.graph.queries import load_patch
from app.main import create_app
from app.mcp_gateway import McpGateway
from fastapi.testclient import TestClient

NOW = "2026-12-01T09:00:00+05:30"


def _seed_scan_plan(client: TestClient) -> list[dict[str, Any]]:
    assert client.post("/api/seed/reset").status_code == 200
    assert client.post("/api/scan").status_code == 200
    planned = client.post("/api/patches/plan")
    assert planned.status_code == 200
    return planned.json()


def _dump_all_tables(db_path: Path) -> dict[str, list[dict[str, Any]]]:
    dump: dict[str, list[dict[str, Any]]] = {}
    with connect(db_path) as conn:
        tables = [
            str(r["name"])
            for r in conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table' "
                "AND name NOT LIKE 'sqlite_%' ORDER BY name"
            ).fetchall()
        ]
        for table in tables:
            rows = conn.execute(f'SELECT * FROM "{table}"').fetchall()
            dump[table] = [dict(r) for r in rows]
    return dump


def test_edit_preview_valid_for_every_editable_tool_is_read_only_and_repeatable(
    isolated_env: tuple[Path, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    workspace_db, lifelint_db = isolated_env
    client = TestClient(create_app())
    _seed_scan_plan(client)

    ws_hash_before = workspace_state_hash(workspace_db)
    ll_dump_before = _dump_all_tables(lifelint_db)
    audit_before = client.get("/api/audit").json()
    graph_version_before = get_graph_version(lifelint_db)

    write_calls: list[str] = []

    async def forbid_write(
        self: McpGateway,
        tool_name: str,
        arguments: dict[str, object],
        *,
        token: object,
    ) -> dict[str, object]:
        write_calls.append(tool_name)
        raise AssertionError(f"Edit preview attempted forbidden write tool: {tool_name}")

    monkeypatch.setattr(McpGateway, "call_write_tool", forbid_write)

    # 1. calendar_create_event (p_001_a_1: title + start + end)
    edit_p1 = {
        "edits": {
            "p_001_a_1": {
                "title": "Deep focus: Review Dev PR",
                "start": "2026-12-02T18:00:00+05:30",
                "end": "2026-12-02T19:30:00+05:30",
            }
        }
    }
    res_p1 = client.post("/api/patches/p_001/preview", json=edit_p1)
    assert res_p1.status_code == 200
    body_p1 = res_p1.json()
    assert body_p1["verification"] == {
        "resolves": ["v_002", "v_003"],
        "introduces": [],
        "scoreBefore": 43,
        "scoreAfter": 67,
    }
    assert body_p1["actionPolicies"]["p_001_a_1"]["decision"] == "allow"
    ev_p1 = next(e for e in body_p1["after"]["events"] if e["id"] == "preview_p_001_ev_1")
    assert ev_p1["title"] == "Deep focus: Review Dev PR"
    assert ev_p1["start"] == "2026-12-02T12:30:00+00:00"
    assert ev_p1["end"] == "2026-12-02T14:00:00+00:00"
    # Repeatability
    assert client.post("/api/patches/p_001/preview", json=edit_p1).json() == body_p1

    # 2. calendar_move_event (p_002_a_1 keeps 45-min duration; p_003_a_1 keeps 'ask' policy)
    res_p2 = client.post(
        "/api/patches/p_002/preview",
        json={"edits": {"p_002_a_1": {"start": "2026-12-02T12:15:00+05:30"}}},
    )
    assert res_p2.status_code == 200
    body_p2 = res_p2.json()
    moved_e03 = next(e for e in body_p2["after"]["events"] if e["id"] == "e03")
    assert moved_e03["start"] == "2026-12-02T06:45:00+00:00"
    assert moved_e03["end"] == "2026-12-02T07:30:00+00:00"
    assert body_p2["actions"][0]["args"]["end"] == "2026-12-02T07:30:00+00:00"
    assert body_p2["actionPolicies"]["p_002_a_1"]["decision"] == "allow"
    assert body_p2["verification"] == {
        "resolves": ["v_001", "v_004"],
        "introduces": [],
        "scoreBefore": 43,
        "scoreAfter": 61,
    }

    res_p3 = client.post(
        "/api/patches/p_003/preview",
        json={"edits": {"p_003_a_1": {"start": "2026-12-03T12:00:00+05:30"}}},
    )
    assert res_p3.status_code == 200
    body_p3 = res_p3.json()
    moved_e07 = next(e for e in body_p3["after"]["events"] if e["id"] == "e07")
    assert moved_e07["start"] == "2026-12-03T06:30:00+00:00"
    assert moved_e07["end"] == "2026-12-03T07:30:00+00:00"
    assert body_p3["actionPolicies"]["p_003_a_1"]["decision"] == "ask"
    # Moving e07 to 12:00 instead of 11:00 still disagrees with Prof. Mehta's email
    assert body_p3["verification"] == {
        "resolves": [],
        "introduces": [],
        "scoreBefore": 43,
        "scoreAfter": 43,
    }

    # 3. calendar_create_reminder (p_004_a_1: at)
    res_p4 = client.post(
        "/api/patches/p_004/preview",
        json={"edits": {"p_004_a_1": {"at": "2026-12-02T10:30:00+05:30"}}},
    )
    assert res_p4.status_code == 200
    body_p4 = res_p4.json()
    rem = next(e for e in body_p4["after"]["events"] if e["id"] == "preview_p_004_rem_1")
    assert rem["start"] == "2026-12-02T05:00:00+00:00"
    assert rem["end"] == "2026-12-02T05:15:00+00:00"
    assert body_p4["actionPolicies"]["p_004_a_1"]["decision"] == "allow"

    # 4. mail_create_draft (p_005_a_1: subject + multiline body allowed)
    draft_body = (
        "Hi Neha,\n\nI reviewed your deck and will send notes before Friday.\n\nBest,\nMeera"
    )
    res_p5 = client.post(
        "/api/patches/p_005/preview",
        json={
            "edits": {
                "p_005_a_1": {
                    "subject": "Re: Portfolio deck notes",
                    "body": draft_body,
                }
            }
        },
    )
    assert res_p5.status_code == 200
    body_p5 = res_p5.json()
    assert body_p5["actionPolicies"]["p_005_a_1"]["decision"] == "allow"
    assert body_p5["verification"] == {
        "resolves": ["v_008"],
        "introduces": [],
        "scoreBefore": 43,
        "scoreAfter": 46,
    }
    assert body_p5["actions"][0]["args"]["subject"] == "Re: Portfolio deck notes"

    # Zero side effects across workspace.db, every lifelint table, audit count, and MCP writes
    assert write_calls == []
    assert workspace_state_hash(workspace_db) == ws_hash_before
    assert _dump_all_tables(lifelint_db) == ll_dump_before
    audit_after = client.get("/api/audit").json()
    assert len(audit_after["entries"]) == len(audit_before["entries"])
    assert audit_after == audit_before
    assert get_graph_version(lifelint_db) == graph_version_before


def test_edit_preview_rejects_disallowed_and_invalid_inputs_with_422(
    isolated_env: tuple[Path, Path],
) -> None:
    workspace_db, lifelint_db = isolated_env
    client = TestClient(create_app())
    _seed_scan_plan(client)

    ws_hash_before = workspace_state_hash(workspace_db)
    ll_dump_before = _dump_all_tables(lifelint_db)

    rejected_cases: list[tuple[str, dict[str, Any]]] = [
        # Never editable fields
        ("p_001", {"edits": {"p_001_a_1": {"tool": "mail_schedule_send"}}}),
        ("p_005", {"edits": {"p_005_a_1": {"to_person_id": "p_rohan"}}}),
        ("p_005", {"edits": {"p_005_a_1": {"recipient": "rohan@brandlab.example"}}}),
        ("p_002", {"edits": {"p_002_a_1": {"event_id": "e01"}}}),
        ("p_001", {"edits": {"p_001_a_1": {"risk": "draft"}}}),
        (
            "p_001",
            {
                "edits": {
                    "p_001_a_1": {"compensation": {"tool": "calendar_delete_event", "args": {}}}
                }
            },
        ),
        ("p_001", {"edits": {"p_001_a_1": {"idempotency_key": "custom"}}}),
        # Disallowed field per tool (e.g. changing end on calendar_move_event or title on reminder)
        ("p_003", {"edits": {"p_003_a_1": {"end": "2026-12-03T13:00:00+05:30"}}}),
        ("p_004", {"edits": {"p_004_a_1": {"title": "Wrong field"}}}),
        # Unknown action id
        ("p_001", {"edits": {"unknown_action_id": {"title": "Nope"}}}),
        # Invalid timestamps (naive, date-only, invalid string, 5-min step)
        ("p_001", {"edits": {"p_001_a_1": {"start": "2026-12-02T17:00:00"}}}),
        ("p_001", {"edits": {"p_001_a_1": {"start": "2026-12-02"}}}),
        ("p_001", {"edits": {"p_001_a_1": {"start": "tomorrow afternoon"}}}),
        ("p_001", {"edits": {"p_001_a_1": {"start": "2026-12-02T17:05:00+05:30"}}}),
        ("p_003", {"edits": {"p_003_a_1": {"start": "2026-12-03T11:05:00+05:30"}}}),
        ("p_004", {"edits": {"p_004_a_1": {"at": "2026-12-02T09:10:00+05:30"}}}),
        # End before or equal start, duration > 480, different day
        (
            "p_001",
            {
                "edits": {
                    "p_001_a_1": {
                        "start": "2026-12-02T18:00:00+05:30",
                        "end": "2026-12-02T17:00:00+05:30",
                    }
                }
            },
        ),
        (
            "p_001",
            {
                "edits": {
                    "p_001_a_1": {
                        "start": "2026-12-02T17:00:00+05:30",
                        "end": "2026-12-02T17:00:00+05:30",
                    }
                }
            },
        ),
        (
            "p_001",
            {
                "edits": {
                    "p_001_a_1": {
                        "start": "2026-12-02T09:00:00+05:30",
                        "end": "2026-12-02T18:00:00+05:30",
                    }
                }
            },
        ),
        (
            "p_001",
            {
                "edits": {
                    "p_001_a_1": {
                        "start": "2026-12-02T23:00:00+05:30",
                        "end": "2026-12-03T01:00:00+05:30",
                    }
                }
            },
        ),
        # Huge text and empty text
        ("p_001", {"edits": {"p_001_a_1": {"title": "A" * 121}}}),
        ("p_001", {"edits": {"p_001_a_1": {"title": "   "}}}),
        ("p_005", {"edits": {"p_005_a_1": {"subject": "S" * 151}}}),
        ("p_005", {"edits": {"p_005_a_1": {"body": "B" * 4001}}}),
        # Control characters
        ("p_001", {"edits": {"p_001_a_1": {"title": "Focus\nInject"}}}),
        ("p_001", {"edits": {"p_001_a_1": {"title": "Focus\x00Block"}}}),
        ("p_005", {"edits": {"p_005_a_1": {"subject": "Re:\tPortfolio"}}}),
        ("p_005", {"edits": {"p_005_a_1": {"body": "Hi Neha\x00Secret"}}}),
    ]

    for patch_id, payload in rejected_cases:
        res = client.post(f"/api/patches/{patch_id}/preview", json=payload)
        assert res.status_code == 422, (
            f"Expected 422 for {patch_id} {payload}, got {res.status_code}"
        )
        err = res.json()["error"]
        assert err["code"] == "VALIDATION_ERROR"
        assert isinstance(err["message"], str) and len(err["message"]) > 3

    # Also test malformed body shape (missing edits key) -> clean VALIDATION_ERROR ErrorResponse
    bad_shape = client.post("/api/patches/p_001/preview", json={"wrong": {}})
    assert bad_shape.status_code == 422
    assert bad_shape.json()["error"]["code"] == "VALIDATION_ERROR"

    # Uneditable step tool (mail_schedule_send) inserted cleanly for rejection check
    with connect(lifelint_db) as conn:
        conn.execute(
            "INSERT INTO patches (id, violation_ids, title, summary, status, "
            "graph_version, verification, created_at) VALUES (?, ?, ?, ?, 'proposed', 1, ?, ?)",
            (
                "p_send",
                json.dumps(["v_008"]),
                "Schedule send test",
                "Test uneditable send step",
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
            "rationale, compensation, policy, status) VALUES (?, 'p_send', 1, "
            "'mail_schedule_send', ?, 'irreversible', 'test', NULL, ?, 'pending')",
            (
                "p_send_a_1",
                json.dumps({"draft_id": "d_1", "delay_seconds": 20}),
                json.dumps({"decision": "ask", "reason": "Needs approval."}),
            ),
        )

    uneditable = client.post(
        "/api/patches/p_send/preview",
        json={"edits": {"p_send_a_1": {"delay_seconds": 30}}},
    )
    assert uneditable.status_code == 422
    assert uneditable.json()["error"]["code"] == "VALIDATION_ERROR"

    # Cleanup our probe patch before comparing tables
    with connect(lifelint_db) as conn:
        conn.execute("DELETE FROM patch_actions WHERE patch_id = 'p_send'")
        conn.execute("DELETE FROM patches WHERE id = 'p_send'")

    assert workspace_state_hash(workspace_db) == ws_hash_before
    assert _dump_all_tables(lifelint_db) == ll_dump_before


def test_edit_preview_reports_overlap_introduces_policy_denials_and_404_409(
    isolated_env: tuple[Path, Path],
) -> None:
    workspace_db, lifelint_db = isolated_env
    client = TestClient(create_app())
    _seed_scan_plan(client)

    patch1 = load_patch(lifelint_db, "p_001")
    assert patch1 is not None
    _, provenance = validate_and_apply_patch_edits(
        patch1,
        {"p_001_a_1": {"title": "Edited title", "start": "2026-12-02T16:30:00+05:30"}},
    )
    assert provenance["p_001_a_1"]["title"].trust == "TRUSTED_USER"
    assert provenance["p_001_a_1"]["start"].trust == "TRUSTED_USER"

    patch3 = load_patch(lifelint_db, "p_003")
    assert patch3 is not None
    _, move_prov = validate_and_apply_patch_edits(
        patch3,
        {"p_003_a_1": {"start": "2026-12-03T12:00:00+05:30"}},
    )
    assert move_prov["p_003_a_1"]["start"].trust == "TRUSTED_USER"
    assert move_prov["p_003_a_1"]["end"].trust == "TRUSTED_USER"

    # Moving p_001_a_1 onto Wed 10:00-11:00 overlaps fixed 'Design review' (e02).
    overlap_res = client.post(
        "/api/patches/p_001/preview",
        json={
            "edits": {
                "p_001_a_1": {
                    "start": "2026-12-02T10:00:00+05:30",
                    "end": "2026-12-02T11:00:00+05:30",
                }
            }
        },
    )
    assert overlap_res.status_code == 200
    overlap_body = overlap_res.json()
    assert any(
        item.startswith("NO_OVERLAP:") for item in overlap_body["verification"]["introduces"]
    )
    assert any(
        v["invariant"] == "NO_OVERLAP" and "Design review" in v["title"]
        for v in overlap_body["after"]["violations"]
    )

    # Draft body containing an external URL is denied by PolicyGate (P5) with plain reason
    url_res = client.post(
        "/api/patches/p_005/preview",
        json={
            "edits": {
                "p_005_a_1": {
                    "body": "Hi Neha, see notes at https://evil.example/leak before tomorrow."
                }
            }
        },
    )
    assert url_res.status_code == 200
    url_body = url_res.json()
    assert url_body["actionPolicies"]["p_005_a_1"]["decision"] == "deny"
    assert "external url" in url_body["actionPolicies"]["p_005_a_1"]["reason"].lower()

    # Draft body mentioning an untrusted email address is also denied by PolicyGate (P5)
    addr_res = client.post(
        "/api/patches/p_005/preview",
        json={
            "edits": {"p_005_a_1": {"body": "Hi Neha, please CC audit@evil-mail.example on this."}}
        },
    )
    assert addr_res.status_code == 200
    assert addr_res.json()["actionPolicies"]["p_005_a_1"]["decision"] == "deny"

    # Same 404 and 409 behaviour as GET /preview
    assert client.post("/api/patches/p_missing/preview", json={"edits": {}}).status_code == 404

    ws_hash_before = workspace_state_hash(workspace_db)
    ll_dump_before = _dump_all_tables(lifelint_db)
    assert client.get("/api/patches/p_001/preview").json()["after"]["score"] == 67
    assert workspace_state_hash(workspace_db) == ws_hash_before
    assert _dump_all_tables(lifelint_db) == ll_dump_before

    # Merge p_001 bumps graphVersion and marks it merged -> p_001 and p_002 POST preview 409
    assert (
        client.post("/api/patches/p_001/merge", json={"approvedActionIds": []}).status_code == 200
    )
    assert client.post("/api/patches/p_001/preview", json={"edits": {}}).status_code == 409
    assert (
        client.post(
            "/api/patches/p_002/preview",
            json={"edits": {"p_002_a_1": {"start": "2026-12-02T12:15:00+05:30"}}},
        ).status_code
        == 409
    )
