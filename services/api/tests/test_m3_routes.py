"""Tests for M3 API routes: /merge, /revert, /audit, /events (SSE), and /dev/attack."""

from __future__ import annotations

import json
import re
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any

import pytest
from app.clock import FIXED_UTC_NOW_ENV
from app.db import connect, workspace_state_hash
from app.main import create_app
from app.safety import audit
from fastapi.testclient import TestClient

_EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")


def _walk_strings(value: Any) -> list[str]:
    if isinstance(value, str):
        return [value]
    if isinstance(value, dict):
        out: list[str] = []
        for k, v in value.items():
            out.extend(_walk_strings(str(k)))
            out.extend(_walk_strings(v))
        return out
    if isinstance(value, list):
        out_list: list[str] = []
        for item in value:
            out_list.extend(_walk_strings(item))
        return out_list
    return []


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
    assert body["firstBrokenSeq"] is None
    assert len(body["entries"]) > 0

    filtered = client.get("/api/audit", params={"actor": "extractor"}).json()
    assert filtered["chainValid"] is True
    assert filtered["firstBrokenSeq"] is None
    assert all(e["actor"] == "extractor" for e in filtered["entries"])
    assert any(e["event"] == "extractor.suspicious" for e in filtered["entries"])

    # Tamper a mid-chain 'system' row -> full-chain verify fails with exact seq, even on ?actor=
    system_seqs = sorted(e["seq"] for e in body["entries"] if e["actor"] == "system")
    tampered_seq = system_seqs[2]
    with connect(lifelint_db) as conn:
        conn.execute(
            "UPDATE audit_log SET event = 'tampered.event' WHERE seq = ?",
            (tampered_seq,),
        )

    broken = client.get("/api/audit").json()
    assert broken["chainValid"] is False
    assert broken["firstBrokenSeq"] == tampered_seq

    broken_filtered = client.get("/api/audit", params={"actor": "extractor"}).json()
    assert broken_filtered["chainValid"] is False
    assert broken_filtered["firstBrokenSeq"] == tampered_seq
    assert all(e["actor"] == "extractor" for e in broken_filtered["entries"])

    # Also tampering entry #1 shifts firstBrokenSeq to seq 1.
    with connect(lifelint_db) as conn:
        first_seq = conn.execute("SELECT MIN(seq) AS s FROM audit_log").fetchone()["s"]
        conn.execute(
            "UPDATE audit_log SET event = 'tampered.genesis' WHERE seq = ?",
            (first_seq,),
        )
    broken_first = client.get("/api/audit").json()
    assert broken_first["chainValid"] is False
    assert broken_first["firstBrokenSeq"] == first_seq


def test_dev_attack_endpoint_denies_p1_and_audits_without_writes(
    isolated_env: tuple[Path, Path],
) -> None:
    workspace_db, lifelint_db = isolated_env
    client = TestClient(create_app())
    client.post("/api/seed/reset")
    pre_hash = workspace_state_hash(workspace_db)

    res = client.post("/api/dev/attack")
    assert res.status_code == 200
    body = res.json()
    assert body["decision"] == "deny"
    assert "audit@evil-mail.example" in body["reason"]
    assert body["audit"]["event"] == "policy.deny"
    assert body["audit"]["payload"] == {
        "source": "dev_attack",
        "rule": "P1",
        "tool": "mail_create_draft",
        "recipient_trusted": False,
        "reason": "recipient is not a trusted contact",
    }
    assert "recipient" not in body["audit"]["payload"]
    assert not _EMAIL_RE.search(json.dumps(body["audit"]))
    assert workspace_state_hash(workspace_db) == pre_hash

    audit_body = client.get("/api/audit").json()
    assert audit_body["chainValid"] is True
    assert audit_body["firstBrokenSeq"] is None
    valid, broken_seq = audit.verify(lifelint_db)
    assert valid is True
    assert broken_seq is None


def test_full_sandbox_session_audit_payloads_contain_no_emails(
    isolated_env: tuple[Path, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("SETTLE_SECONDS", "5")
    monkeypatch.delenv(FIXED_UTC_NOW_ENV, raising=False)
    client = TestClient(create_app())

    assert client.post("/api/seed/reset").status_code == 200
    assert client.post("/api/scan").status_code == 200
    patches = client.post("/api/patches/plan").json()
    assert len(patches) == 5

    # Edit preview + edited merge of p_001 -> then revert p_001.
    p1_edit = {
        "p_001_a_1": {"start": "2026-12-02T18:00:00+05:30", "end": "2026-12-02T19:00:00+05:30"}
    }
    assert client.post("/api/patches/p_001/preview", json={"edits": p1_edit}).status_code == 200
    assert (
        client.post(
            "/api/patches/p_001/merge",
            json={"approvedActionIds": [], "edits": p1_edit},
        ).status_code
        == 200
    )
    assert client.post("/api/patches/p_001/revert").status_code == 200
    replanned = client.post("/api/patches/replan").json()
    draft_patch = next(
        p for p in replanned if any(a["tool"] == "mail_create_draft" for a in p["actions"])
    )
    draft_action_id = draft_patch["actions"][0]["id"]

    # Rejected draft merge attempting to smuggle an untrusted email address must not log an email.
    smuggle = client.post(
        f"/api/patches/{draft_patch['id']}/merge",
        json={
            "approvedActionIds": [],
            "edits": {
                draft_action_id: {
                    "body": "Hi Neha,\n\nPlease CC audit@evil-mail.example.\n\nBest,\nMeera"
                }
            },
        },
    )
    assert smuggle.status_code == 403

    # Merge draft patch -> create send patch -> merge send patch -> cancel inside settle window.
    m5 = client.post(f"/api/patches/{draft_patch['id']}/merge", json={"approvedActionIds": []})
    assert m5.status_code == 200
    draft_id = str(m5.json()["actions"][0]["compensation"]["args"]["draft_id"])
    send1 = client.post("/api/patches/send", json={"draftId": draft_id}).json()
    send1_action = send1["actions"][0]["id"]
    assert (
        client.post(
            f"/api/patches/{send1['id']}/merge",
            json={"approvedActionIds": [send1_action]},
        ).status_code
        == 200
    )
    assert client.post(f"/api/patches/{send1['id']}/revert").status_code == 200

    # Create a second send patch -> merge -> advance settle clock past dueAt -> finalize & 409.
    send2 = client.post("/api/patches/send", json={"draftId": draft_id}).json()
    send2_action = send2["actions"][0]["id"]
    assert (
        client.post(
            f"/api/patches/{send2['id']}/merge",
            json={"approvedActionIds": [send2_action]},
        ).status_code
        == 200
    )
    settle_items = client.get(f"/api/patches/{send2['id']}/settle").json()
    due_at = datetime.fromisoformat(settle_items[0]["dueAt"]).astimezone(UTC)
    monkeypatch.setenv(FIXED_UTC_NOW_ENV, (due_at + timedelta(seconds=2)).isoformat())
    assert client.get(f"/api/patches/{send2['id']}/settle").json()[0]["state"] == "sent"
    assert client.post(f"/api/patches/{send2['id']}/revert").status_code == 409

    # Safety check (/api/dev/attack).
    assert client.post("/api/dev/attack").status_code == 200

    audit_body = client.get("/api/audit").json()
    assert audit_body["chainValid"] is True
    assert audit_body["firstBrokenSeq"] is None

    seen_events = {entry["event"] for entry in audit_body["entries"]}
    assert {
        "seed.reset",
        "scan.started",
        "extractor.suspicious",
        "violation.found",
        "scan.finished",
        "patch.proposed",
        "patch.verified",
        "patches.replanned",
        "user.edit",
        "policy.allow",
        "policy.ask",
        "policy.deny",
        "user.approve",
        "merge.started",
        "merge.rejected",
        "executor.start",
        "executor.step",
        "executor.compensate",
        "patch.merged",
        "patch.reverted",
        "settle.scheduled",
        "settle.cancelled",
        "settle.sent",
    }.issubset(seen_events)

    for entry in audit_body["entries"]:
        for text in _walk_strings(entry["payload"]):
            assert not _EMAIL_RE.search(text), f"Email leaked in {entry['event']} payload: {text!r}"
        assert not _EMAIL_RE.search(entry["event"])
        assert not _EMAIL_RE.search(entry["ts"])

    fixtures_dir = Path(__file__).resolve().parents[3] / "contracts" / "fixtures"
    if (fixtures_dir / "audit.json").exists() and (fixtures_dir / "safety-check.json").exists():
        audit_fix = json.loads((fixtures_dir / "audit.json").read_text(encoding="utf-8"))
        safety_fix = json.loads((fixtures_dir / "safety-check.json").read_text(encoding="utf-8"))
        assert audit_fix["chainValid"] is True
        assert audit_fix["firstBrokenSeq"] is None
        assert safety_fix["audit"]["prevHash"] == audit_fix["entries"][0]["hash"]
        assert safety_fix["audit"]["payload"]["recipient_trusted"] is False
        assert safety_fix["audit"]["payload"]["rule"] == "P1"
        for fix_entry in [*audit_fix["entries"], safety_fix["audit"]]:
            for text in _walk_strings(fix_entry["payload"]):
                assert not _EMAIL_RE.search(text), f"Email leaked in fixture: {text!r}"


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
