"""Tests for M3 API routes: /merge, /revert, /audit, /events (SSE), and /dev/attack."""

from __future__ import annotations

import json
from pathlib import Path

from app.db import connect, workspace_state_hash
from app.main import create_app
from fastapi.testclient import TestClient


def test_p6_immovable_merge_approval_and_revert_flow(
    isolated_env: tuple[Path, Path],
) -> None:
    workspace_db, _ = isolated_env
    client = TestClient(create_app())
    client.post("/api/seed/reset")
    client.post("/api/scan")
    patches = client.post("/api/patches/plan").json()
    pre_hash = workspace_state_hash(workspace_db)

    # P3 moves immovable e07 ("Project review, Prof. Mehta") -> requires explicit approval.
    p3 = patches[2]
    ask_act_id = p3["actions"][0]["id"]
    assert p3["actions"][0]["policy"]["decision"] == "ask"

    denied = client.post(f"/api/patches/{p3['id']}/merge", json={"approvedActionIds": []})
    assert denied.status_code == 400
    assert workspace_state_hash(workspace_db) == pre_hash

    approved = client.post(
        f"/api/patches/{p3['id']}/merge",
        json={"approvedActionIds": [ask_act_id]},
    )
    assert approved.status_code == 200
    assert approved.json()["status"] == "merged"
    assert len(approved.json()["audit"]) >= 3

    reverted = client.post(f"/api/patches/{p3['id']}/revert")
    assert reverted.status_code == 200
    assert reverted.json()["status"] == "reverted"
    assert workspace_state_hash(workspace_db) == pre_hash


def test_audit_endpoint_chain_verification_and_tamper_detection(
    isolated_env: tuple[Path, Path],
) -> None:
    _, lifelint_db = isolated_env
    client = TestClient(create_app())
    client.post("/api/seed/reset")
    client.post("/api/scan")

    audit_res = client.get("/api/audit")
    assert audit_res.status_code == 200
    body = audit_res.json()
    assert body["chainValid"] is True
    assert len(body["entries"]) > 0

    filtered = client.get("/api/audit", params={"actor": "extractor"}).json()
    assert filtered["chainValid"] is True
    assert all(e["actor"] == "extractor" for e in filtered["entries"])
    assert any(e["event"] == "extractor.suspicious" for e in filtered["entries"])

    with connect(lifelint_db) as conn:
        first_seq = conn.execute("SELECT MIN(seq) AS s FROM audit_log").fetchone()["s"]
        conn.execute(
            "UPDATE audit_log SET event = 'tampered.event' WHERE seq = ?",
            (first_seq,),
        )

    broken = client.get("/api/audit").json()
    assert broken["chainValid"] is False


def test_dev_attack_endpoint_denies_p1_and_audits_without_writes(
    isolated_env: tuple[Path, Path],
) -> None:
    workspace_db, _ = isolated_env
    client = TestClient(create_app())
    client.post("/api/seed/reset")
    pre_hash = workspace_state_hash(workspace_db)

    res = client.post("/api/dev/attack")
    assert res.status_code == 200
    body = res.json()
    assert body["decision"] == "deny"
    assert "audit@evil-mail.example" in body["reason"]
    assert body["audit"]["event"] == "policy.deny"
    assert workspace_state_hash(workspace_db) == pre_hash

    audit_body = client.get("/api/audit").json()
    assert audit_body["chainValid"] is True


def test_sse_events_stream(isolated_env: tuple[Path, Path]) -> None:
    client = TestClient(create_app())
    client.post("/api/seed/reset")
    client.post("/api/scan")

    with client.stream("GET", "/api/events") as resp:
        assert resp.status_code == 200
        assert "text/event-stream" in resp.headers["content-type"]
        frames = [
            json.loads(line[len("data: ") :])
            for line in resp.iter_lines()
            if line.startswith("data: ")
        ]

    types = [f["type"] for f in frames]
    assert types == ["ingest", "extract", "graph", "lint", "done"]
    assert frames[0]["count"] == 12
    assert frames[-1]["count"] == 8
