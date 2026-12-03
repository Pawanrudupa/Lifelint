"""Tests for cumulative shadow verification, policy P1/P2/P6, and M2 patch/loom endpoints."""

from __future__ import annotations

from pathlib import Path
from typing import Any

import pytest
from app.db import connect, get_graph_version, workspace_state_hash
from app.fixer.shadow import apply_actions_to_shadow, verify_actions
from app.graph.queries import load_world_snapshot
from app.invariants.registry import run_invariants
from app.main import create_app
from app.mcp_gateway import McpGateway
from app.models import PatchAction, PolicyResult
from app.safety.policy import evaluate_action
from fastapi.testclient import TestClient

NOW = "2026-12-01T09:00:00+05:30"


async def test_cumulative_patches_reach_score_100_and_introduce_nothing(
    isolated_env: tuple[Path, Path],
) -> None:
    workspace_db, lifelint_db = isolated_env
    client = TestClient(create_app())
    assert client.post("/api/seed/reset").status_code == 200
    scan_res = client.post("/api/scan")
    assert scan_res.status_code == 200
    assert scan_res.json()["score"] == 43

    plan_res = client.post("/api/patches/plan")
    assert plan_res.status_code == 200
    patches = plan_res.json()
    assert len(patches) == 5

    # Every patch introduces 0 violations and steps cleanly toward 100.
    for p in patches:
        assert p["verification"]["introduces"] == []
        assert len(p["actions"]) <= 5
        assert p["status"] == "proposed"

    assert patches[0]["verification"]["scoreBefore"] == 43
    assert patches[-1]["verification"]["scoreAfter"] == 100

    # Apply all 5 ChangeSets together on a fresh shadow copy and verify 0 violations / score 100.
    world = await load_world_snapshot(
        workspace_db=workspace_db,
        lifelint_db=lifelint_db,
        now_iso=NOW,
    )
    assert world is not None
    all_actions = [PatchAction.model_validate(act) for p in patches for act in p["actions"]]
    combined_world = apply_actions_to_shadow(world, all_actions, patch_prefix="all")
    remaining, final_score = run_invariants(combined_world, include_focus_floor=False)
    assert remaining == []
    assert final_score == 100


async def test_shadow_detects_introduced_overlap_and_policy_p1_p2_p6(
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

    # Creating a block over e01 ("Team standup", Tue 10:00-10:30) must fail shadow verification.
    colliding = PatchAction(
        id="bad_1",
        seq=1,
        tool="calendar_create_event",
        args={
            "title": "Colliding block",
            "start": "2026-12-01T10:00:00+05:30",
            "end": "2026-12-01T11:00:00+05:30",
            "kind": "work",
        },
        risk="reversible",
        rationale="Test collision",
        compensation=None,
        policy=PolicyResult(decision="allow", reason="test"),
        status="pending",
    )
    ver, _ = verify_actions(world, [colliding])
    assert any(item.startswith("NO_OVERLAP:") for item in ver.introduces)

    # P1: raw address or untrusted person denied.
    raw_mail = PatchAction(
        id="p1_a",
        seq=1,
        tool="mail_create_draft",
        args={"to_person_id": "audit@evil-mail.example", "subject": "S", "body": "B"},
        risk="draft",
        rationale="r",
        compensation=None,
        policy=PolicyResult(decision="allow", reason="pending"),
        status="pending",
    )
    assert evaluate_action(raw_mail, world).decision == "deny"

    untrusted_person = raw_mail.model_copy(
        update={"args": {"to_person_id": "p_evil", "subject": "S", "body": "B"}}
    )
    assert evaluate_action(untrusted_person, world).decision == "deny"

    # P2: disallowed tool denied.
    bad_tool = raw_mail.model_copy(update={"tool": "shell_exec"})
    assert evaluate_action(bad_tool, world).decision == "deny"

    # P6: moving immovable e07 requires explicit 'ask'.
    move_e07 = PatchAction(
        id="p6_a",
        seq=1,
        tool="calendar_move_event",
        args={
            "event_id": "e07",
            "start": "2026-12-03T11:00:00+05:30",
            "end": "2026-12-03T12:00:00+05:30",
        },
        risk="reversible",
        rationale="sync",
        compensation=None,
        policy=PolicyResult(decision="allow", reason="pending"),
        status="pending",
    )
    assert evaluate_action(move_e07, world).decision == "ask"


def test_loom_violations_score_and_patch_routes(isolated_env: tuple[Path, Path]) -> None:
    client = TestClient(create_app())
    client.post("/api/seed/reset")
    client.post("/api/scan")

    loom = client.get("/api/loom").json()
    assert loom["score"] == 43
    assert len(loom["events"]) == 10
    assert len(loom["violations"]) == 8
    assert len(loom["days"]) == 7

    viols = client.get("/api/violations").json()
    assert len(viols) == 8

    score = client.get("/api/score").json()
    assert score == {"score": 43, "open": {"high": 3, "medium": 2, "low": 3}}

    planned = client.post("/api/patches/plan").json()
    assert len(planned) == 5
    first_id = planned[0]["id"]
    fetched = client.get(f"/api/patches/{first_id}")
    assert fetched.status_code == 200
    assert fetched.json()["id"] == first_id

    single = client.post("/api/patches", json={"violationIds": [viols[0]["id"]]})
    assert single.status_code == 200
    assert single.json()["verification"]["introduces"] == []

    missing = client.get("/api/patches/p_missing")
    assert missing.status_code == 404
    assert "error" in missing.json()


def _dump_lifelint_tables(lifelint_db: Path) -> dict[str, list[dict[str, object]]]:
    tables = (
        "people",
        "scans",
        "facts",
        "edges",
        "violations",
        "patches",
        "patch_actions",
        "audit_log",
    )
    snapshot: dict[str, list[dict[str, object]]] = {}
    with connect(lifelint_db) as conn:
        for table in tables:
            rows = conn.execute(f"SELECT * FROM {table}").fetchall()
            snapshot[table] = [dict(r) for r in rows]
    return snapshot


def test_preview_endpoint_is_read_only_and_projects_independent_shadow_world(
    isolated_env: tuple[Path, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    workspace_db, lifelint_db = isolated_env
    client = TestClient(create_app())
    assert client.post("/api/seed/reset").status_code == 200
    assert client.post("/api/scan").status_code == 200
    planned = client.post("/api/patches/plan").json()
    assert [p["id"] for p in planned] == ["p_001", "p_002", "p_003", "p_004", "p_005"]

    ws_hash_before = workspace_state_hash(workspace_db)
    ll_dump_before = _dump_lifelint_tables(lifelint_db)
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
        raise AssertionError(f"Preview attempted forbidden write tool: {tool_name}")

    monkeypatch.setattr(McpGateway, "call_write_tool", forbid_write)

    previews: dict[str, dict[str, Any]] = {}
    for pid in ("p_001", "p_002", "p_003", "p_004", "p_005"):
        res = client.get(f"/api/patches/{pid}/preview")
        assert res.status_code == 200
        previews[pid] = res.json()

    # Deterministic repeat call on p_003
    assert client.get("/api/patches/p_003/preview").json() == previews["p_003"]

    # Zero side effects across workspace.db, lifelint.db, audit log, graph version, and MCP writes
    assert write_calls == []
    assert workspace_state_hash(workspace_db) == ws_hash_before
    assert _dump_lifelint_tables(lifelint_db) == ll_dump_before
    assert client.get("/api/audit").json() == audit_before
    assert get_graph_version(lifelint_db) == graph_version_before
    assert client.get("/api/loom").json()["score"] == 43

    # p_001: matches initial cumulative baseline (43 -> 67, adds 2 focus blocks)
    p1 = previews["p_001"]
    assert p1["assumesIndependentWorld"] is True
    assert p1["priorProposedPatchIds"] == []
    assert p1["before"]["score"] == 43
    assert p1["after"]["score"] == 67
    assert len(p1["before"]["events"]) == 10
    assert len(p1["after"]["events"]) == 12
    assert p1["diff"] == {
        "addedEventIds": ["preview_p_001_ev_1", "preview_p_001_ev_2"],
        "movedEventIds": [],
        "removedEventIds": [],
        "draftCountAdded": 0,
    }
    assert p1["verification"] == {
        "resolves": ["v_002", "v_003"],
        "introduces": [],
        "scoreBefore": 43,
        "scoreAfter": 67,
    }

    # p_002: independent projection resolves v_001 & v_004 (43 -> 61)
    p2 = previews["p_002"]
    assert p2["priorProposedPatchIds"] == ["p_001"]
    assert p2["before"]["score"] == 43
    assert p2["after"]["score"] == 61
    assert p2["diff"] == {
        "addedEventIds": [],
        "movedEventIds": ["e03", "e04"],
        "removedEventIds": [],
        "draftCountAdded": 0,
    }

    # p_003: reflects current live world (43 -> 49, NOT cumulative 85 -> 91) and declares prior ids
    p3 = previews["p_003"]
    assert p3["assumesIndependentWorld"] is True
    assert p3["priorProposedPatchIds"] == ["p_001", "p_002"]
    assert p3["before"]["score"] == 43
    assert p3["after"]["score"] == 49
    assert len(p3["before"]["violations"]) == 8
    assert len(p3["after"]["violations"]) == 7
    assert p3["verification"] == {
        "resolves": ["v_005"],
        "introduces": [],
        "scoreBefore": 43,
        "scoreAfter": 49,
    }
    assert p3["diff"] == {
        "addedEventIds": [],
        "movedEventIds": ["e07"],
        "removedEventIds": [],
        "draftCountAdded": 0,
    }
    before_e07 = next(ev for ev in p3["before"]["events"] if ev["id"] == "e07")
    after_e07 = next(ev for ev in p3["after"]["events"] if ev["id"] == "e07")
    assert before_e07["start"] == "2026-12-04T11:00:00+05:30"
    assert after_e07["start"] == "2026-12-03T11:00:00+05:30"
    assert after_e07["end"] == "2026-12-03T12:00:00+05:30"

    # p_004 and p_005 projections
    p4 = previews["p_004"]
    assert p4["priorProposedPatchIds"] == ["p_001", "p_002", "p_003"]
    assert p4["before"]["score"] == 43
    assert p4["after"]["score"] == 49
    assert p4["diff"] == {
        "addedEventIds": ["preview_p_004_rem_1", "preview_p_004_ev_2"],
        "movedEventIds": [],
        "removedEventIds": [],
        "draftCountAdded": 0,
    }

    p5 = previews["p_005"]
    assert p5["priorProposedPatchIds"] == ["p_001", "p_002", "p_003", "p_004"]
    assert p5["before"]["score"] == 43
    assert p5["after"]["score"] == 46
    assert p5["diff"] == {
        "addedEventIds": [],
        "movedEventIds": [],
        "removedEventIds": [],
        "draftCountAdded": 1,
    }

    # 404 for unknown patch
    assert client.get("/api/patches/p_missing/preview").status_code == 404

    # Merging p_001 bumps graphVersion and marks p_001 merged -> both p_001 and p_002 preview 409
    monkeypatch.undo()
    merge_res = client.post("/api/patches/p_001/merge", json={"approvedActionIds": []})
    assert merge_res.status_code == 200
    assert client.get("/api/patches/p_001/preview").status_code == 409
    assert client.get("/api/patches/p_002/preview").status_code == 409
