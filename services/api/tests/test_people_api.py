"""Tests for B12b read-only GET /api/people endpoint and audit draft person attribution."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

import pytest
from app.db import connect, workspace_state_hash
from app.main import create_app
from app.mcp_gateway import McpGateway
from app.safety import audit
from fastapi.testclient import TestClient

EXPECTED_TRUSTED_PEOPLE = {
    "p_ananya": "Ananya Rao",
    "p_dev": "Dev Kulkarni",
    "p_mehta": "Prof. Mehta",
    "p_neha": "Neha Sharma",
    "p_rohan": "Rohan Iyer",
}


def test_get_people_returns_only_trusted_id_to_name_map_without_pii(
    isolated_env: tuple[Path, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    workspace_db, lifelint_db = isolated_env
    client = TestClient(create_app())

    # Empty lifelint.db before seed reset returns empty map cleanly.
    initial = client.get("/api/people")
    assert initial.status_code == 200
    assert initial.json() == {"people": {}}

    # Route is strictly read-only.
    for method in ("POST", "PUT", "PATCH", "DELETE"):
        rejected = client.request(method, "/api/people")
        assert rejected.status_code == 405

    assert client.post("/api/seed/reset").status_code == 200
    assert client.post("/api/scan").status_code == 200
    pre_hash = workspace_state_hash(workspace_db)

    async def _forbid_write(*_args: Any, **_kwargs: Any) -> dict[str, Any]:
        raise AssertionError("GET /api/people must not call MCP writes.")

    monkeypatch.setattr(McpGateway, "call_write_tool", _forbid_write)

    res = client.get("/api/people")
    assert res.status_code == 200
    body = res.json()
    assert set(body.keys()) == {"people"}
    people_map = body["people"]
    assert people_map == EXPECTED_TRUSTED_PEOPLE

    # Untrusted seeded contacts and extracted contacts from scan must be excluded.
    assert "p_evil" not in people_map
    assert "p_promo" not in people_map
    assert all(not pid.startswith("p_ext_") for pid in people_map)
    for display_name in people_map.values():
        assert "@" not in display_name

    # Blank-named rows are ignored safely without falling back to emails.
    with connect(lifelint_db) as conn:
        conn.execute(
            "INSERT INTO people (id, name, email, trusted, trust_source) "
            "VALUES ('p_blank', '   ', 'blank@example.com', 1, 'user_confirmed')"
        )
    after_blank = client.get("/api/people").json()
    assert "p_blank" not in after_blank["people"]
    assert after_blank["people"] == EXPECTED_TRUSTED_PEOPLE
    assert workspace_state_hash(workspace_db) == pre_hash

    # Verify checked-in fixture matches GET /api/people exactly.
    fixture_path = Path(__file__).resolve().parents[3] / "contracts" / "fixtures" / "people.json"
    if fixture_path.exists():
        assert json.loads(fixture_path.read_text(encoding="utf-8")) == after_blank


def test_draft_merge_and_revert_audit_include_person_id_without_emails(
    isolated_env: tuple[Path, Path],
) -> None:
    _, lifelint_db = isolated_env
    client = TestClient(create_app())
    assert client.post("/api/seed/reset").status_code == 200
    assert client.post("/api/scan").status_code == 200
    patches = client.post("/api/patches/plan").json()
    p5 = next(p for p in patches if p["id"] == "p_005")

    merged = client.post(f"/api/patches/{p5['id']}/merge", json={"approvedActionIds": []})
    assert merged.status_code == 200
    step_entries = [e for e in merged.json()["audit"] if e["event"] == "executor.step"]
    assert len(step_entries) == 1
    assert step_entries[0]["payload"]["to_person_id"] == "p_neha"
    assert "@" not in json.dumps(step_entries[0])

    reverted = client.post(f"/api/patches/{p5['id']}/revert")
    assert reverted.status_code == 200

    audit_res = client.get("/api/audit").json()
    assert audit_res["chainValid"] is True
    comp = next(
        e
        for e in audit_res["entries"]
        if e["event"] == "executor.compensate" and e["payload"].get("patch_id") == "p_005"
    )
    assert comp["payload"]["to_person_id"] == "p_neha"
    valid, _ = audit.verify(lifelint_db)
    assert valid is True
