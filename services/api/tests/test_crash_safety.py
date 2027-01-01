"""Tests for E3 crash safety: hooks, tombstones, lease fencing, recovery, and finalizer."""

from __future__ import annotations

import asyncio
import json
import os
import sqlite3
import subprocess
import sys
from datetime import timedelta
from pathlib import Path
from typing import Any

import pytest
from app.clock import FixedClock, parse_aware_utc
from app.config import API_ROOT, get_settings
from app.db import connect, workspace_state_hash
from app.executor.guard import issue_write_token
from app.executor.hooks import validate_test_hooks_startup
from app.executor.idempotency import (
    compensation_idempotency_key,
    forward_idempotency_key,
    resolve_or_abort_idempotency,
)
from app.executor.leases import (
    ExecutorBusyError,
    StaleLeaseError,
    acquire_lease,
    assert_lease_epoch_in_tx,
    has_live_lease,
    heartbeat_lease,
    release_lease,
)
from app.executor.recovery import recover_incomplete_work
from app.executor.saga import (
    NeedsAttentionLockError,
    SagaExecutor,
    SendInProgressError,
    SendUncertainError,
)
from app.executor.settle import finalize_due_sends
from app.main import create_app
from app.mcp_gateway import McpGateway, McpToolError
from app.safety import audit
from fastapi.testclient import TestClient

NOW = "2026-12-01T09:00:00+05:30"
BASE_UTC = "2030-05-01T10:00:00+00:00"


def _seed_scan_plan(client: TestClient) -> list[dict[str, Any]]:
    assert client.post("/api/seed/reset").status_code == 200
    assert client.post("/api/scan").status_code == 200
    plan = client.post("/api/patches/plan")
    assert plan.status_code == 200
    return plan.json()


def _prepare_send_patch(client: TestClient) -> tuple[str, dict[str, Any]]:
    patches = _seed_scan_plan(client)
    p5 = next(p for p in patches if p["id"] == "p_005")
    m5 = client.post(f"/api/patches/{p5['id']}/merge", json={"approvedActionIds": []})
    assert m5.status_code == 200
    draft_id = str(m5.json()["actions"][0]["compensation"]["args"]["draft_id"])
    res = client.post("/api/patches/send", json={"draftId": draft_id})
    assert res.status_code == 200
    return p5["id"], res.json()


def test_test_hooks_refused_outside_sandbox_or_without_opt_in(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    hook_vars = (
        "LIFELINT_TEST_HOOKS",
        "LIFELINT_CRASH_HOOK",
        "FAIL_AT_ACTION",
        "LIFELINT_MCP_WRITE_DELAY_MS",
        "LIFELINT_MCP_WRITE_DELAY_KEY",
        "LIFELINT_COMPENSATE_FAIL_AT",
    )
    for var in hook_vars:
        monkeypatch.delenv(var, raising=False)

    # Clean startup passes in both modes.
    validate_test_hooks_startup("sandbox")
    validate_test_hooks_startup("live")

    # Any hook var in live mode refuses startup.
    for var in hook_vars:
        monkeypatch.setenv(var, "1")
        with pytest.raises(RuntimeError, match="test hooks"):
            validate_test_hooks_startup("live")
        monkeypatch.delenv(var, raising=False)

    # Concrete hooks in sandbox without LIFELINT_TEST_HOOKS=1 refuse startup.
    for var in hook_vars[1:]:
        monkeypatch.setenv(var, "merge_after_claim")
        with pytest.raises(RuntimeError, match="LIFELINT_TEST_HOOKS=1"):
            validate_test_hooks_startup("sandbox")
        monkeypatch.delenv(var, raising=False)

    # Allowed only with sandbox + LIFELINT_TEST_HOOKS=1.
    monkeypatch.setenv("LIFELINT_TEST_HOOKS", "1")
    monkeypatch.setenv("LIFELINT_CRASH_HOOK", "merge_after_claim")
    validate_test_hooks_startup("sandbox")


def test_create_app_refuses_live_mode_with_test_hooks(
    isolated_env: tuple[Path, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setenv("LIFELINT_MODE", "live")
    monkeypatch.setenv("LIFELINT_TEST_HOOKS", "1")
    get_settings.cache_clear()
    with pytest.raises(RuntimeError, match="test hooks"):
        create_app()


def test_atomic_aborted_tombstone_blocks_delayed_stdio_mcp_child_write(
    isolated_env: tuple[Path, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Requirement 1: delayed stdio MCP child fails when recovery writes aborted tombstone."""
    workspace_db, lifelint_db = isolated_env
    with TestClient(create_app()) as client:
        assert client.post("/api/seed/reset").status_code == 200
    pre_hash = workspace_state_hash(workspace_db)

    idem_key = forward_idempotency_key("p_delay", "p_delay_a_1")
    clock = FixedClock(BASE_UTC)
    lease = acquire_lease(lifelint_db, workspace_db, clock=clock)

    monkeypatch.setenv("LIFELINT_MODE", "sandbox")
    monkeypatch.setenv("LIFELINT_TEST_HOOKS", "1")
    monkeypatch.setenv("LIFELINT_MCP_WRITE_DELAY_KEY", idem_key)
    monkeypatch.setenv("LIFELINT_MCP_WRITE_DELAY_MS", "900")
    get_settings.cache_clear()

    # Spawn a real stdio MCP write in a child process delayed before BEGIN IMMEDIATE.
    child_code = f"""
import asyncio, json
from pathlib import Path
from app.executor.guard import issue_write_token
from app.mcp_gateway import McpGateway

async def main():
    gw = McpGateway(Path({str(workspace_db)!r}), {NOW!r}, transport="stdio")
    tok = issue_write_token("test")
    await gw.call_write_tool(
        "calendar_create_event",
        {{
            "title": "Orphaned late write",
            "start": "2026-12-03T10:00:00+05:30",
            "end": "2026-12-03T11:00:00+05:30",
            "kind": "work",
            "idempotency_key": {idem_key!r},
            "lease_epoch": {lease.epoch},
        }},
        token=tok,
    )

asyncio.run(main())
"""
    env = dict(os.environ)
    env["PYTHONPATH"] = str(API_ROOT)
    proc = subprocess.Popen(
        [sys.executable, "-c", child_code],
        cwd=str(API_ROOT),
        env=env,
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )

    # Immediately run atomic lookup before the delayed child enters BEGIN IMMEDIATE.
    status, result = resolve_or_abort_idempotency(
        workspace_db,
        idem_key,
        lease_epoch=lease.epoch,
    )
    assert status == "aborted"
    assert result is None

    _, stderr = proc.communicate(timeout=30)
    assert proc.returncode != 0
    assert "IDEMPOTENCY_ABORTED" in stderr

    # No event was written, tombstone stays aborted.
    assert workspace_state_hash(workspace_db) == pre_hash
    with connect(workspace_db) as conn:
        row = conn.execute(
            "SELECT status, result FROM idempotency WHERE key = ?",
            (idem_key,),
        ).fetchone()
    assert row is not None
    assert str(row["status"]) == "aborted"
    assert row["result"] is None


async def test_lease_fencing_rejects_expired_old_owner_in_lifelint_and_mcp(
    isolated_env: tuple[Path, Path],
) -> None:
    """Requirement 2: paused owner resumes after takeover -> writes nothing anywhere."""
    workspace_db, lifelint_db = isolated_env
    with TestClient(create_app()) as client:
        assert client.post("/api/seed/reset").status_code == 200
    pre_hash = workspace_state_hash(workspace_db)

    t0 = FixedClock(BASE_UTC)
    lease_a = acquire_lease(lifelint_db, workspace_db, clock=t0, ttl_seconds=10.0)
    assert lease_a.epoch == 1
    assert has_live_lease(lifelint_db, clock=t0) is True

    # Live lease blocks a second owner.
    with pytest.raises(ExecutorBusyError):
        acquire_lease(lifelint_db, workspace_db, clock=t0, ttl_seconds=10.0)

    # Advance past expiry; Owner B takes over with monotonically higher epoch 2.
    t_after = FixedClock((parse_aware_utc(BASE_UTC) + timedelta(seconds=15)).isoformat())
    assert has_live_lease(lifelint_db, clock=t_after) is False
    lease_b = acquire_lease(lifelint_db, workspace_db, clock=t_after, ttl_seconds=30.0)
    assert lease_b.epoch == 2

    # Owner A wakes up and attempts lifelint heartbeat/epoch assertion -> rejected.
    with pytest.raises(StaleLeaseError):
        heartbeat_lease(lifelint_db, lease_a, clock=t_after)
    with pytest.raises(StaleLeaseError):
        with connect(lifelint_db, immediate=True) as conn:
            assert_lease_epoch_in_tx(conn, epoch=lease_a.epoch, owner_id=lease_a.owner_id)

    # Owner A attempts MCP write on inproc and stdio -> rejected inside workspace TX.
    token = issue_write_token("test")
    for transport in ("inproc", "stdio"):
        gw = McpGateway(workspace_db, NOW, transport=transport)
        with pytest.raises(McpToolError, match="STALE_LEASE_EPOCH"):
            await gw.call_write_tool(
                "calendar_create_event",
                {
                    "title": "Stale owner event",
                    "start": "2026-12-03T10:00:00+05:30",
                    "end": "2026-12-03T11:00:00+05:30",
                    "kind": "work",
                    "idempotency_key": f"stale:{transport}",
                    "lease_epoch": lease_a.epoch,
                },
                token=token,
            )

    assert workspace_state_hash(workspace_db) == pre_hash
    # Releasing old owner does not release Owner B's lease.
    release_lease(lifelint_db, lease_a)
    assert has_live_lease(lifelint_db, clock=t_after) is True
    release_lease(lifelint_db, lease_b)
    assert has_live_lease(lifelint_db, clock=t_after) is False


async def test_canonical_comp_key_shared_across_failure_undo_and_recovery(
    isolated_env: tuple[Path, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Requirement 3: single :comp key across failure, undo, and recovery; no :revert key."""
    workspace_db, lifelint_db = isolated_env
    with TestClient(create_app()) as client:
        patches = _seed_scan_plan(client)
        p1 = next(p for p in patches if p["id"] == "p_001")
        p1_a1 = p1["actions"][0]["id"]

        # 1. User merge + undo uses :comp
        assert (
            client.post(
                f"/api/patches/{p1['id']}/merge", json={"approvedActionIds": []}
            ).status_code
            == 200
        )
        assert client.post(f"/api/patches/{p1['id']}/revert").status_code == 200

        with connect(lifelint_db) as conn:
            keys = [
                str(r[0])
                for r in conn.execute("SELECT idempotency_key FROM merge_journal").fetchall()
            ]
        assert compensation_idempotency_key(p1["id"], p1_a1) in keys
        assert all(":revert" not in k for k in keys)

        # 2. Failure unwind uses :comp
        _seed_scan_plan(client)
        monkeypatch.setenv("LIFELINT_MODE", "sandbox")
        monkeypatch.setenv("LIFELINT_TEST_HOOKS", "1")
        monkeypatch.setenv("FAIL_AT_ACTION", "2")
        get_settings.cache_clear()
        res = client.post(f"/api/patches/{p1['id']}/merge", json={"approvedActionIds": []})
        monkeypatch.delenv("FAIL_AT_ACTION", raising=False)
        assert res.status_code == 200
        assert res.json()["status"] == "failed"

        with connect(lifelint_db) as conn:
            keys_after_fail = [
                str(r[0])
                for r in conn.execute("SELECT idempotency_key FROM merge_journal").fetchall()
            ]
        assert compensation_idempotency_key(p1["id"], p1_a1) in keys_after_fail
        assert all(":revert" not in k for k in keys_after_fail)

        with connect(workspace_db) as conn:
            ws_keys = [str(r[0]) for r in conn.execute("SELECT key FROM idempotency").fetchall()]
        assert all(":revert" not in k for k in ws_keys)


def test_moved_event_precondition_and_needs_attention_blocks_conflicting_writes(
    isolated_env: tuple[Path, Path],
) -> None:
    """Requirement 4: externally modified moved event is never overwritten -> needs_attention."""
    workspace_db, lifelint_db = isolated_env
    with TestClient(create_app()) as client:
        patches = _seed_scan_plan(client)
        p3 = next(p for p in patches if p["id"] == "p_003")
        p3_act_id = p3["actions"][0]["id"]
        target_event_id = str(p3["actions"][0]["args"]["event_id"])

        m3 = client.post(
            f"/api/patches/{p3['id']}/merge",
            json={"approvedActionIds": [p3_act_id]},
        )
        assert m3.status_code == 200
        assert m3.json()["status"] == "merged"

        # Externally move e07 to a different time in workspace.db.
        external_start = "2026-12-03T13:00:00+00:00"
        external_end = "2026-12-03T14:00:00+00:00"
        with connect(workspace_db, immediate=True) as conn:
            conn.execute(
                'UPDATE events SET start = ?, "end" = ? WHERE id = ?',
                (external_start, external_end, target_event_id),
            )

        # Undo must NOT overwrite the external edit; patch transitions to needs_attention.
        rev = client.post(f"/api/patches/{p3['id']}/revert")
        assert rev.status_code == 200
        assert rev.json()["status"] == "needs_attention"

        with connect(workspace_db) as conn:
            ev = conn.execute(
                'SELECT start, "end" FROM events WHERE id = ?',
                (target_event_id,),
            ).fetchone()
        assert ev is not None
        assert (str(ev["start"]), str(ev["end"])) == (external_start, external_end)

        patch_resp = client.get(f"/api/patches/{p3['id']}").json()
        assert patch_resp["status"] == "needs_attention"
        assert patch_resp["interruptedReason"] == (
            "We couldn't finish undoing this fix. Check your calendar before doing anything else."
        )

        # Audit recorded recovery.failed with valid chain.
        audit_resp = client.get("/api/audit").json()
        assert audit_resp["chainValid"] is True
        assert any(e["event"] == "recovery.failed" for e in audit_resp["entries"])

        # Another patch touching the same event_id is blocked with 409 NEEDS_ATTENTION_LOCK.
        with connect(lifelint_db, immediate=True) as conn:
            gv = int(
                conn.execute("SELECT graph_version FROM graph_state WHERE id = 1").fetchone()[0]
            )
            conn.execute(
                "INSERT INTO patches (id, violation_ids, title, summary, status, "
                "graph_version, verification, created_at) VALUES (?, ?, ?, ?, 'proposed', ?, ?, ?)",
                (
                    "p_conflict",
                    json.dumps([]),
                    "Conflicting move",
                    "Touches locked e07",
                    gv,
                    json.dumps(
                        {"resolves": [], "introduces": [], "scoreBefore": 43, "scoreAfter": 43}
                    ),
                    NOW,
                ),
            )
            conn.execute(
                "INSERT INTO patch_actions (id, patch_id, seq, tool, args, risk, "
                "rationale, compensation, policy, status) "
                "VALUES ('pc_1', 'p_conflict', 1, 'calendar_move_event', ?, 'reversible', "
                "'move', ?, ?, 'pending')",
                (
                    json.dumps(
                        {
                            "event_id": target_event_id,
                            "start": "2026-12-03T15:00:00+00:00",
                            "end": "2026-12-03T16:00:00+00:00",
                        }
                    ),
                    json.dumps(
                        {
                            "tool": "calendar_move_event",
                            "args": {
                                "event_id": target_event_id,
                                "start": external_start,
                                "end": external_end,
                            },
                        }
                    ),
                    json.dumps({"decision": "allow", "reason": "ok"}),
                ),
            )

        blocked = client.post("/api/patches/p_conflict/merge", json={"approvedActionIds": []})
        assert blocked.status_code == 409
        assert blocked.json()["error"]["code"] == "NEEDS_ATTENTION_LOCK"


def test_background_send_finalizer_delivers_without_polling_page(
    isolated_env: tuple[Path, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Background task delivers due sends even if GET /api/patches/{id}/settle is never called."""
    workspace_db, lifelint_db = isolated_env
    monkeypatch.setenv("SETTLE_SECONDS", "1")
    monkeypatch.setenv("SETTLE_POLL_INTERVAL_SECONDS", "0.1")
    monkeypatch.setenv("LIFELINT_BACKGROUND_FINALIZER", "1")
    get_settings.cache_clear()

    with TestClient(create_app()) as client:
        _, send_patch = _prepare_send_patch(client)
        send_act_id = send_patch["actions"][0]["id"]
        m_send = client.post(
            f"/api/patches/{send_patch['id']}/merge",
            json={"approvedActionIds": [send_act_id]},
        )
        assert m_send.status_code == 200

        # Do NOT call GET /api/patches/{id}/settle; wait briefly for background finalizer tick.
        async def _wait_for_sent() -> str:
            for _ in range(40):
                with connect(workspace_db) as conn:
                    row = conn.execute("SELECT state FROM sends LIMIT 1").fetchone()
                if row is not None and str(row["state"]) == "sent":
                    return "sent"
                await asyncio.sleep(0.1)
            with connect(workspace_db) as conn:
                row = conn.execute("SELECT state FROM sends LIMIT 1").fetchone()
            return str(row["state"]) if row is not None else "missing"

        assert asyncio.run(_wait_for_sent()) == "sent"
        assert audit.verify(lifelint_db)[0] is True
        entries = client.get("/api/audit").json()["entries"]
        sent_events = [e for e in entries if e["event"] == "settle.sent"]
        assert len(sent_events) == 1


def test_expired_send_allows_undo_while_sending_and_uncertain_lock_undo(
    isolated_env: tuple[Path, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Requirement 6: expired -> undo allowed; sending/uncertain -> undo locked."""
    workspace_db, lifelint_db = isolated_env
    monkeypatch.setenv("LIFELINT_FIXED_UTC_NOW", BASE_UTC)
    monkeypatch.setenv("SETTLE_SECONDS", "20")
    monkeypatch.setenv("SEND_LATE_TOLERANCE_SECONDS", "300")
    monkeypatch.setenv("LIFELINT_BACKGROUND_FINALIZER", "0")
    get_settings.cache_clear()

    with TestClient(create_app()) as client:
        draft_patch_id, send_patch = _prepare_send_patch(client)
        send_act_id = send_patch["actions"][0]["id"]
        m_send = client.post(
            f"/api/patches/{send_patch['id']}/merge",
            json={"approvedActionIds": [send_act_id]},
        )
        assert m_send.status_code == 200
        send_id = str(m_send.json()["actions"][0]["compensation"]["args"]["send_id"])

        # Advance past due_at (20s) + late tolerance (300s) -> expired, never sent!
        late_iso = (parse_aware_utc(BASE_UTC) + timedelta(seconds=325)).isoformat()
        monkeypatch.setenv("LIFELINT_FIXED_UTC_NOW", late_iso)
        finalize_due_sends(
            workspace_db,
            lifelint_db,
            current_time_iso=late_iso,
            late_tolerance_seconds=300,
        )
        settle = client.get(f"/api/patches/{send_patch['id']}/settle").json()
        assert settle[0]["state"] == "expired"
        expired_audit = client.get("/api/audit").json()["entries"]
        assert (
            len(
                [
                    e
                    for e in expired_audit
                    if e["event"] == "settle.expired" and e["payload"].get("send_id") == send_id
                ]
            )
            == 1
        )

        # Undo on expired send patch AND draft patch is ALLOWED.
        rev_send = client.post(f"/api/patches/{send_patch['id']}/revert")
        assert rev_send.status_code == 200
        assert rev_send.json()["status"] == "reverted"
        rev_draft = client.post(f"/api/patches/{draft_patch_id}/revert")
        assert rev_draft.status_code == 200
        assert rev_draft.json()["status"] == "reverted"

        # Re-create draft + send to test 'sending' and 'uncertain' locks.
        monkeypatch.setenv("LIFELINT_FIXED_UTC_NOW", BASE_UTC)
        draft_patch_id_2, send_patch_2 = _prepare_send_patch(client)
        send_act_id_2 = send_patch_2["actions"][0]["id"]
        m_send_2 = client.post(
            f"/api/patches/{send_patch_2['id']}/merge",
            json={"approvedActionIds": [send_act_id_2]},
        )
        assert m_send_2.status_code == 200
        send_id_2 = str(m_send_2.json()["actions"][0]["compensation"]["args"]["send_id"])

        # Mark sending -> undo blocked on both send and draft patches.
        with connect(workspace_db, immediate=True) as conn:
            conn.execute("UPDATE sends SET state = 'sending' WHERE id = ?", (send_id_2,))
        r_sending = client.post(f"/api/patches/{send_patch_2['id']}/revert")
        assert r_sending.status_code == 409
        assert r_sending.json()["error"]["code"] == "SEND_IN_PROGRESS"
        r_draft_sending = client.post(f"/api/patches/{draft_patch_id_2}/revert")
        assert r_draft_sending.status_code == 409
        assert r_draft_sending.json()["error"]["code"] == "SEND_IN_PROGRESS"

        # Mark uncertain -> undo blocked on both send and draft patches.
        with connect(workspace_db, immediate=True) as conn:
            conn.execute("UPDATE sends SET state = 'uncertain' WHERE id = ?", (send_id_2,))
        r_unc = client.post(f"/api/patches/{send_patch_2['id']}/revert")
        assert r_unc.status_code == 409
        assert r_unc.json()["error"]["code"] == "SEND_UNCERTAIN"
        r_draft_unc = client.post(f"/api/patches/{draft_patch_id_2}/revert")
        assert r_draft_unc.status_code == 409
        assert r_draft_unc.json()["error"]["code"] == "SEND_UNCERTAIN"

        # Verify direct SagaExecutor errors too.
        executor = SagaExecutor(
            workspace_db=workspace_db,
            lifelint_db=lifelint_db,
            gateway=McpGateway(workspace_db, NOW, transport="inproc"),
            now_iso=NOW,
        )
        with pytest.raises(SendUncertainError):
            asyncio.run(executor.revert_patch(send_patch_2["id"], current_time_iso=BASE_UTC))

        with connect(workspace_db, immediate=True) as conn:
            conn.execute("UPDATE sends SET state = 'sending' WHERE id = ?", (send_id_2,))
        with pytest.raises(SendInProgressError):
            asyncio.run(executor.revert_patch(send_patch_2["id"], current_time_iso=BASE_UTC))


def test_sandbox_reset_refused_with_live_lease_and_clears_journal_when_free(
    isolated_env: tuple[Path, Path],
) -> None:
    """Requirement 7: reset refuses on live lease; clears journal/leases/fence otherwise."""
    workspace_db, lifelint_db = isolated_env
    with TestClient(create_app()) as client:
        assert client.post("/api/seed/reset").status_code == 200
        assert client.post("/api/scan").status_code == 200
        assert client.post("/api/patches/plan").status_code == 200
        assert (
            client.post("/api/patches/p_001/merge", json={"approvedActionIds": []}).status_code
            == 200
        )

        # Journal has entries before reset.
        with connect(lifelint_db) as conn:
            journal_before = int(conn.execute("SELECT COUNT(*) FROM merge_journal").fetchone()[0])
        assert journal_before > 0

        # Acquire a real live lease on lifelint.db -> seed/reset refuses with 409 EXECUTOR_BUSY.
        from app.clock import get_system_clock

        live_lease = acquire_lease(
            lifelint_db,
            workspace_db,
            clock=get_system_clock(),
            ttl_seconds=60.0,
        )
        blocked = client.post("/api/seed/reset")
        assert blocked.status_code == 409
        assert blocked.json()["error"]["code"] == "EXECUTOR_BUSY"

        # Release lease -> seed/reset clears merge_journal, executor_locks, and workspace_fence.
        release_lease(lifelint_db, live_lease)
        ok = client.post("/api/seed/reset")
        assert ok.status_code == 200

        with connect(lifelint_db) as conn:
            assert int(conn.execute("SELECT COUNT(*) FROM merge_journal").fetchone()[0]) == 0
            assert int(conn.execute("SELECT COUNT(*) FROM executor_locks").fetchone()[0]) == 0
        with connect(workspace_db) as conn:
            fence = conn.execute("SELECT min_epoch FROM workspace_fence WHERE id = 1").fetchone()
            assert fence is not None and int(fence["min_epoch"]) == 0


async def test_recovery_is_idempotent_and_reconciles_missing_settle_audit_once(
    isolated_env: tuple[Path, Path],
) -> None:
    """Requirement 5: cross-DB recovery appends missing audit row exactly once."""
    workspace_db, lifelint_db = isolated_env
    clock = FixedClock(BASE_UTC)
    with TestClient(create_app()) as client:
        _, send_patch = _prepare_send_patch(client)
        send_act_id = send_patch["actions"][0]["id"]
        m_send = client.post(
            f"/api/patches/{send_patch['id']}/merge",
            json={"approvedActionIds": [send_act_id]},
        )
        assert m_send.status_code == 200
        send_id = str(m_send.json()["actions"][0]["compensation"]["args"]["send_id"])

    # Simulate crash after workspace.db marked send='sent' but before settle.sent audit row.
    with connect(workspace_db, immediate=True) as conn:
        conn.execute(
            "UPDATE sends SET state = 'sent', finalized_at = ? WHERE id = ?", (BASE_UTC, send_id)
        )

    gw = McpGateway(workspace_db, NOW, transport="inproc", settle_clock=clock)
    r1 = await recover_incomplete_work(
        workspace_db,
        lifelint_db,
        gateway=gw,
        system_clock=clock,
        scenario_clock=FixedClock(NOW),
    )
    assert r1.reconciled_audit_events == 1

    with connect(lifelint_db) as conn:
        audit_count_after_r1 = int(conn.execute("SELECT COUNT(*) FROM audit_log").fetchone()[0])

    # Second recovery run does zero writes and appends zero audit entries.
    r2 = await recover_incomplete_work(
        workspace_db,
        lifelint_db,
        gateway=gw,
        system_clock=clock,
        scenario_clock=FixedClock(NOW),
    )
    assert r2.reconciled_audit_events == 0
    assert r2.recovered_patches == []

    with connect(lifelint_db) as conn:
        audit_count_after_r2 = int(conn.execute("SELECT COUNT(*) FROM audit_log").fetchone()[0])
    assert audit_count_after_r2 == audit_count_after_r1
    assert audit.verify(lifelint_db)[0] is True


async def test_needs_attention_block_direct_executor_check(
    isolated_env: tuple[Path, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Requirement 4: injected compensation failure sets needs_attention without retry loop."""
    workspace_db, lifelint_db = isolated_env
    with TestClient(create_app()) as client:
        patches = _seed_scan_plan(client)
        p1 = next(p for p in patches if p["id"] == "p_001")

    monkeypatch.setenv("LIFELINT_MODE", "sandbox")
    monkeypatch.setenv("LIFELINT_TEST_HOOKS", "1")
    monkeypatch.setenv("FAIL_AT_ACTION", "2")
    monkeypatch.setenv("LIFELINT_COMPENSATE_FAIL_AT", "1")

    executor = SagaExecutor(
        workspace_db=workspace_db,
        lifelint_db=lifelint_db,
        gateway=McpGateway(workspace_db, NOW, transport="inproc"),
        now_iso=NOW,
    )
    status, _, _ = await executor.merge_patch(p1["id"])
    assert status == "needs_attention"

    # Attempting to merge again while blocked raises NeedsAttentionLockError.
    with pytest.raises(NeedsAttentionLockError):
        await executor.merge_patch(p1["id"])

    conn = sqlite3.connect(str(lifelint_db))
    row = conn.execute(
        "SELECT status, interrupted_reason FROM patches WHERE id = ?",
        (p1["id"],),
    ).fetchone()
    conn.close()
    assert row is not None
    assert str(row[0]) == "needs_attention"
    assert (
        str(row[1])
        == "We couldn't finish undoing this fix. Check your calendar before doing anything else."
    )
    assert audit.verify(lifelint_db)[0] is True
