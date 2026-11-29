"""Tests for cumulative shadow verification, policy P1/P2/P6, and M2 patch/loom endpoints."""

from __future__ import annotations

from pathlib import Path

from app.fixer.shadow import apply_actions_to_shadow, verify_actions
from app.graph.queries import load_world_snapshot
from app.invariants.registry import run_invariants
from app.main import create_app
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
    all_actions = [
        PatchAction.model_validate(act)
        for p in patches
        for act in p["actions"]
    ]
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
