"""Subprocess os._exit(99) fault-injection kill matrix across every step of every patch (E3)."""

from __future__ import annotations

import json
import os
import shutil
import socket
import subprocess
import sys
import time
import urllib.error
import urllib.request
from concurrent.futures import ThreadPoolExecutor, as_completed
from dataclasses import dataclass
from datetime import timedelta
from pathlib import Path
from typing import Any

import pytest
from app.clock import FixedClock, parse_aware_utc
from app.config import API_ROOT, get_settings
from app.db import connect, workspace_state_hash
from app.executor.recovery import recover_incomplete_work
from app.main import create_app
from app.mcp_gateway import McpGateway
from app.safety import audit
from fastapi.testclient import TestClient

NOW = "2026-12-01T09:00:00+05:30"
BASE_UTC = "2030-05-01T10:00:00+00:00"
KILL_EXIT_CODE = 99
_LOCAL_OPENER = urllib.request.build_opener(urllib.request.ProxyHandler({}))


@dataclass(frozen=True)
class MatrixCase:
    patch_id: str
    phase: str  # "merge" | "revert" | "send"
    hook: str
    approved_ids: tuple[str, ...]
    fail_at_action: int | None = None
    allow_final_merged: bool = False


def _free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return int(sock.getsockname()[1])


def _tail_log(log_path: Path, limit: int = 500) -> str:
    try:
        return log_path.read_text(encoding="utf-8", errors="replace")[-limit:]
    except OSError:
        return ""


_DIRECT_SUBPROCESS_SCRIPT = """
import asyncio
import json
import sys
from pathlib import Path

from app.clock import FixedClock
from app.config import get_settings
from app.executor.saga import SagaExecutor
from app.mcp_gateway import McpGateway

ws_db = Path(sys.argv[1])
ll_db = Path(sys.argv[2])
phase = sys.argv[3]
patch_id = sys.argv[4]
approved_ids = json.loads(sys.argv[5])
sandbox_now = sys.argv[6]
fixed_utc_now = sys.argv[7]

get_settings.cache_clear()
sys_clock = FixedClock(fixed_utc_now)
gw = McpGateway(ws_db, sandbox_now, transport="inproc", settle_clock=sys_clock)
executor = SagaExecutor(
    workspace_db=ws_db,
    lifelint_db=ll_db,
    gateway=gw,
    now_iso=sandbox_now,
    settle_clock=sys_clock,
    app_mode="sandbox",
)

async def main() -> None:
    if phase == "merge":
        await executor.merge_patch(patch_id, approved_action_ids=approved_ids)
    elif phase == "revert":
        await executor.revert_patch(patch_id, current_time_iso=fixed_utc_now)
    else:
        raise ValueError(f"Unsupported direct phase: {phase}")

asyncio.run(main())
"""


def _base_subprocess_env(
    ws_db: Path,
    ll_db: Path,
    *,
    crash_hook: str | None,
    fail_at_action: int | None,
    fixed_utc_now: str,
    settle_seconds: int,
    background_finalizer: bool,
) -> dict[str, str]:
    env = dict(os.environ)
    env.pop("DEMO_NOW", None)
    env["PYTHONPATH"] = str(API_ROOT)
    env["WORKSPACE_DB"] = str(ws_db)
    env["LIFELINT_DB"] = str(ll_db)
    env["LLM_MODE"] = "mock"
    env["MCP_TRANSPORT"] = "inproc"
    env["LIFELINT_MODE"] = "sandbox"
    env["SANDBOX_NOW"] = NOW
    env["LIFELINT_FIXED_UTC_NOW"] = fixed_utc_now
    env["SETTLE_SECONDS"] = str(settle_seconds)
    env["SETTLE_POLL_INTERVAL_SECONDS"] = "0.1"
    env["LIFELINT_LEASE_TTL_SECONDS"] = "5"
    env["LIFELINT_BACKGROUND_FINALIZER"] = "1" if background_finalizer else "0"
    env["LOG_LEVEL"] = "WARNING"
    if crash_hook is not None:
        env["LIFELINT_TEST_HOOKS"] = "1"
        env["LIFELINT_CRASH_HOOK"] = crash_hook
        if fail_at_action is not None:
            env["FAIL_AT_ACTION"] = str(fail_at_action)
        else:
            env.pop("FAIL_AT_ACTION", None)
    else:
        env.pop("LIFELINT_TEST_HOOKS", None)
        env.pop("LIFELINT_CRASH_HOOK", None)
        env.pop("FAIL_AT_ACTION", None)
    return env


def _spawn_direct_saga(
    ws_db: Path,
    ll_db: Path,
    phase: str,
    patch_id: str,
    approved_ids: tuple[str, ...],
    stderr_fh: Any,
    *,
    crash_hook: str,
    fail_at_action: int | None = None,
    fixed_utc_now: str = BASE_UTC,
    settle_seconds: int = 60,
) -> subprocess.Popen[bytes]:
    env = _base_subprocess_env(
        ws_db,
        ll_db,
        crash_hook=crash_hook,
        fail_at_action=fail_at_action,
        fixed_utc_now=fixed_utc_now,
        settle_seconds=settle_seconds,
        background_finalizer=False,
    )
    return subprocess.Popen(
        [
            sys.executable,
            "-c",
            _DIRECT_SUBPROCESS_SCRIPT,
            str(ws_db),
            str(ll_db),
            phase,
            patch_id,
            json.dumps(list(approved_ids)),
            NOW,
            fixed_utc_now,
        ],
        cwd=str(API_ROOT),
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=stderr_fh,
    )


def _wait_health(
    port: int,
    proc: subprocess.Popen[bytes],
    stderr_log: Path,
    timeout_s: float = 60.0,
) -> None:
    deadline = time.monotonic() + timeout_s
    url = f"http://127.0.0.1:{port}/health"
    while time.monotonic() < deadline:
        if proc.poll() is not None:
            raise RuntimeError(f"Server exited early ({proc.returncode}): {_tail_log(stderr_log)}")
        try:
            with _LOCAL_OPENER.open(url, timeout=1.0) as resp:
                if resp.status == 200:
                    return
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            time.sleep(0.05)
    proc.kill()
    raise RuntimeError(f"Timed out waiting for uvicorn on port {port}: {_tail_log(stderr_log)}")


def _post_expect_kill_or_ok(url: str, body: dict[str, Any] | None = None) -> int | None:
    data = json.dumps(body or {}).encode("utf-8")
    req = urllib.request.Request(
        url,
        data=data,
        headers={"Content-Type": "application/json"},
        method="POST",
    )
    try:
        with _LOCAL_OPENER.open(req, timeout=15.0) as resp:
            return resp.status
    except (
        urllib.error.URLError,
        ConnectionResetError,
        ConnectionAbortedError,
        BrokenPipeError,
        OSError,
    ):
        return None


def _spawn_uvicorn(
    ws_db: Path,
    ll_db: Path,
    port: int,
    stderr_fh: Any,
    *,
    crash_hook: str | None = None,
    fail_at_action: int | None = None,
    fixed_utc_now: str = BASE_UTC,
    settle_seconds: int = 60,
    background_finalizer: bool = False,
) -> subprocess.Popen[bytes]:
    env = _base_subprocess_env(
        ws_db,
        ll_db,
        crash_hook=crash_hook,
        fail_at_action=fail_at_action,
        fixed_utc_now=fixed_utc_now,
        settle_seconds=settle_seconds,
        background_finalizer=background_finalizer,
    )

    return subprocess.Popen(
        [
            sys.executable,
            "-m",
            "uvicorn",
            "app.main:app",
            "--host",
            "127.0.0.1",
            "--port",
            str(port),
            "--log-level",
            "warning",
        ],
        cwd=str(API_ROOT),
        env=env,
        stdout=subprocess.DEVNULL,
        stderr=stderr_fh,
    )


def _run_subprocess_cell(
    case: MatrixCase,
    template_dir: Path,
    work_root: Path,
    pre_hash: str,
    *,
    use_uvicorn_restart: bool,
) -> tuple[str, str, str]:
    cell_name = f"{case.patch_id}_{case.phase}_{case.hook.replace(':', '_')}"
    cell_dir = work_root / cell_name
    cell_dir.mkdir(parents=True, exist_ok=True)
    ws_db = cell_dir / "workspace.db"
    ll_db = cell_dir / "lifelint.db"
    shutil.copy2(template_dir / "workspace.db", ws_db)
    shutil.copy2(template_dir / "lifelint.db", ll_db)

    port = _free_port()
    if case.phase == "send":
        kill_now = (parse_aware_utc(BASE_UTC) + timedelta(seconds=65)).isoformat()
        recovery_now = kill_now
    else:
        kill_now = BASE_UTC
        recovery_now = (parse_aware_utc(BASE_UTC) + timedelta(seconds=10)).isoformat()

    stderr_log = cell_dir / "subprocess_stderr.log"
    if use_uvicorn_restart or case.phase == "send":
        with stderr_log.open("wb") as stderr_fh:
            proc = _spawn_uvicorn(
                ws_db,
                ll_db,
                port,
                stderr_fh,
                crash_hook=case.hook,
                fail_at_action=case.fail_at_action,
                fixed_utc_now=kill_now,
                settle_seconds=60,
                background_finalizer=(case.phase == "send"),
            )
            try:
                if case.phase == "merge":
                    _wait_health(port, proc, stderr_log)
                    _post_expect_kill_or_ok(
                        f"http://127.0.0.1:{port}/api/patches/{case.patch_id}/merge",
                        {"approvedActionIds": list(case.approved_ids)},
                    )
                    rc = proc.wait(timeout=15)
                elif case.phase == "revert":
                    _wait_health(port, proc, stderr_log)
                    _post_expect_kill_or_ok(
                        f"http://127.0.0.1:{port}/api/patches/{case.patch_id}/revert",
                    )
                    rc = proc.wait(timeout=15)
                else:
                    # Background finalizer ticks during lifespan startup and hits the crash hook.
                    rc = proc.wait(timeout=60)
            finally:
                if proc.poll() is None:
                    proc.kill()
                    proc.wait(timeout=5)
    else:
        with stderr_log.open("wb") as stderr_fh:
            proc = _spawn_direct_saga(
                ws_db,
                ll_db,
                case.phase,
                case.patch_id,
                case.approved_ids,
                stderr_fh,
                crash_hook=case.hook,
                fail_at_action=case.fail_at_action,
                fixed_utc_now=kill_now,
                settle_seconds=60,
            )
            try:
                rc = proc.wait(timeout=60)
            finally:
                if proc.poll() is None:
                    proc.kill()
                    proc.wait(timeout=5)

    assert rc == KILL_EXIT_CODE, (
        f"{case.patch_id} {case.hook}: expected exit 99, got {rc} ({_tail_log(stderr_log)})"
    )

    # Recover either via full uvicorn restart or direct recovery call.
    # For merge/revert, recovery runs at BASE_UTC+10s (past the 5s lease TTL, inside 60s settle).
    if use_uvicorn_restart:
        rport = _free_port()
        rstderr_log = cell_dir / "uvicorn_restart_stderr.log"
        with rstderr_log.open("wb") as rstderr_fh:
            rproc = _spawn_uvicorn(
                ws_db,
                ll_db,
                rport,
                rstderr_fh,
                crash_hook=None,
                fixed_utc_now=recovery_now,
                settle_seconds=60,
                background_finalizer=False,
            )
            try:
                _wait_health(rport, rproc, rstderr_log)
                with _LOCAL_OPENER.open(f"http://127.0.0.1:{rport}/api/audit", timeout=5.0) as resp:
                    audit_body = json.loads(resp.read().decode("utf-8"))
                assert audit_body["chainValid"] is True
                with _LOCAL_OPENER.open(
                    f"http://127.0.0.1:{rport}/api/patches/{case.patch_id}",
                    timeout=5.0,
                ) as resp:
                    patch_body = json.loads(resp.read().decode("utf-8"))
                status = str(patch_body["status"])
            finally:
                rproc.terminate()
                try:
                    rproc.wait(timeout=5)
                except subprocess.TimeoutExpired:
                    rproc.kill()
                    rproc.wait(timeout=5)
    else:
        import asyncio

        sys_clock = FixedClock(recovery_now)
        scen_clock = FixedClock(NOW)
        gw = McpGateway(ws_db, NOW, transport="inproc", settle_clock=sys_clock)
        asyncio.run(
            recover_incomplete_work(
                ws_db,
                ll_db,
                gateway=gw,
                system_clock=sys_clock,
                scenario_clock=scen_clock,
            )
        )
        # Second recovery pass must be a strict no-op.
        rep2 = asyncio.run(
            recover_incomplete_work(
                ws_db,
                ll_db,
                gateway=gw,
                system_clock=sys_clock,
                scenario_clock=scen_clock,
            )
        )
        assert rep2.recovered_patches == []
        assert rep2.reconciled_audit_events == 0
        assert rep2.marked_uncertain_sends == []
        assert audit.verify(ll_db)[0] is True
        with connect(ll_db) as conn:
            row = conn.execute(
                "SELECT status FROM patches WHERE id = ?", (case.patch_id,)
            ).fetchone()
        assert row is not None
        status = str(row["status"])

    # Assert post-recovery invariants.
    if case.phase == "merge":
        assert workspace_state_hash(ws_db) == pre_hash, (
            f"{case.patch_id} {case.hook}: workspace hash did not return to pre-merge hash"
        )
        assert status == "interrupted", f"{case.patch_id} {case.hook}: got status={status}"
        detail = "interrupted (hash=pre_merge)"
    elif case.phase == "revert":
        assert workspace_state_hash(ws_db) == pre_hash, (
            f"{case.patch_id} {case.hook}: workspace hash did not return to pre-merge hash"
        )
        assert status == "reverted", f"{case.patch_id} {case.hook}: got status={status}"
        detail = "reverted (hash=pre_merge)"
    else:
        with connect(ws_db) as conn:
            srow = conn.execute("SELECT state FROM sends LIMIT 1").fetchone()
        assert srow is not None
        send_state = str(srow["state"])
        if case.hook == "send_after_claim_sending":
            assert send_state == "uncertain"
            detail = "send=uncertain (never retried)"
        else:
            assert send_state == "sent"
            with connect(ll_db) as conn:
                cnt = int(
                    conn.execute(
                        "SELECT COUNT(*) FROM audit_log WHERE event = 'settle.sent'"
                    ).fetchone()[0]
                )
            assert cnt == 1
            detail = "send=sent (audit reconciled once)"

    return (case.hook, case.patch_id, f"PASS: {detail}")


@pytest.mark.slow
def test_subprocess_kill_matrix_every_step_every_patch(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Spawn real uvicorn subprocesses, kill with os._exit(99) at every hook, verify recovery."""
    t_start = time.monotonic()

    # 1. Build clean planned template DBs once.
    base_dir = tmp_path / "base"
    base_dir.mkdir()
    base_ws = base_dir / "workspace.db"
    base_ll = base_dir / "lifelint.db"
    monkeypatch.setenv("WORKSPACE_DB", str(base_ws))
    monkeypatch.setenv("LIFELINT_DB", str(base_ll))
    monkeypatch.setenv("LLM_MODE", "mock")
    monkeypatch.setenv("MCP_TRANSPORT", "inproc")
    monkeypatch.setenv("SANDBOX_NOW", NOW)
    monkeypatch.setenv("LIFELINT_FIXED_UTC_NOW", BASE_UTC)
    monkeypatch.setenv("LIFELINT_BACKGROUND_FINALIZER", "0")
    monkeypatch.setenv("SETTLE_SECONDS", "60")
    monkeypatch.setenv("LIFELINT_LEASE_TTL_SECONDS", "5")
    get_settings.cache_clear()

    with TestClient(create_app()) as client:
        assert client.post("/api/seed/reset").status_code == 200
        assert client.post("/api/scan").status_code == 200
        patches = client.post("/api/patches/plan").json()
    base_hash = workspace_state_hash(base_ws)

    # 2. Build merged-patch templates for revert tests + send patch template.
    revert_templates: dict[str, Path] = {}
    cases: list[MatrixCase] = []
    merge_templates: dict[str, tuple[Path, str]] = {}

    for p in patches:
        pid = str(p["id"])
        actions = list(p["actions"])
        approved = tuple(str(a["id"]) for a in actions if a["policy"]["decision"] == "ask")
        merge_templates[pid] = (base_dir, base_hash)

        cases.append(MatrixCase(pid, "merge", "merge_after_claim", approved))
        for a in actions:
            seq = int(a["seq"])
            cases.append(MatrixCase(pid, "merge", f"merge_after_intent:{seq}", approved))
            cases.append(MatrixCase(pid, "merge", f"merge_after_mcp:{seq}", approved))
            cases.append(MatrixCase(pid, "merge", f"merge_after_action_done:{seq}", approved))
        cases.append(MatrixCase(pid, "merge", "merge_before_finalize", approved))
        if len(actions) >= 2:
            cases.append(
                MatrixCase(pid, "merge", "merge_during_compensate:1", approved, fail_at_action=2)
            )

        tdir = tmp_path / f"rev_{pid}"
        tdir.mkdir()
        shutil.copy2(base_ws, tdir / "workspace.db")
        shutil.copy2(base_ll, tdir / "lifelint.db")
        monkeypatch.setenv("WORKSPACE_DB", str(tdir / "workspace.db"))
        monkeypatch.setenv("LIFELINT_DB", str(tdir / "lifelint.db"))
        get_settings.cache_clear()
        with TestClient(create_app()) as client:
            assert (
                client.post(
                    f"/api/patches/{pid}/merge",
                    json={"approvedActionIds": list(approved)},
                ).status_code
                == 200
            )
        revert_templates[pid] = tdir

        cases.append(MatrixCase(pid, "revert", "revert_after_claim", approved))
        for a in reversed(actions):
            seq = int(a["seq"])
            cases.append(MatrixCase(pid, "revert", f"revert_after_intent:{seq}", approved))
            cases.append(MatrixCase(pid, "revert", f"revert_after_mcp:{seq}", approved))
            cases.append(MatrixCase(pid, "revert", f"revert_after_action_comp:{seq}", approved))
        cases.append(MatrixCase(pid, "revert", "revert_before_finalize", approved))

    # Build send-patch template (draft already merged, send patch proposed).
    send_base = tmp_path / "send_base"
    send_base.mkdir()
    shutil.copy2(revert_templates["p_005"] / "workspace.db", send_base / "workspace.db")
    shutil.copy2(revert_templates["p_005"] / "lifelint.db", send_base / "lifelint.db")
    monkeypatch.setenv("WORKSPACE_DB", str(send_base / "workspace.db"))
    monkeypatch.setenv("LIFELINT_DB", str(send_base / "lifelint.db"))
    get_settings.cache_clear()
    with TestClient(create_app()) as client:
        p5_merged = client.get("/api/patches/p_005").json()
        draft_id = str(p5_merged["actions"][0]["compensation"]["args"]["draft_id"])
        send_patch = client.post("/api/patches/send", json={"draftId": draft_id}).json()
    send_pid = str(send_patch["id"])
    send_aid = str(send_patch["actions"][0]["id"])
    send_base_hash = workspace_state_hash(send_base / "workspace.db")
    merge_templates[send_pid] = (send_base, send_base_hash)
    for hook in (
        "merge_after_claim",
        "merge_after_intent:1",
        "merge_after_mcp:1",
        "merge_after_action_done:1",
        "merge_before_finalize",
    ):
        cases.append(MatrixCase(send_pid, "merge", hook, (send_aid,)))

    send_merged_dir = tmp_path / "send_merged"
    send_merged_dir.mkdir()
    shutil.copy2(send_base / "workspace.db", send_merged_dir / "workspace.db")
    shutil.copy2(send_base / "lifelint.db", send_merged_dir / "lifelint.db")
    monkeypatch.setenv("WORKSPACE_DB", str(send_merged_dir / "workspace.db"))
    monkeypatch.setenv("LIFELINT_DB", str(send_merged_dir / "lifelint.db"))
    get_settings.cache_clear()
    with TestClient(create_app()) as client:
        assert (
            client.post(
                f"/api/patches/{send_pid}/merge",
                json={"approvedActionIds": [send_aid]},
            ).status_code
            == 200
        )
    revert_templates[send_pid] = send_merged_dir
    for hook in (
        "revert_after_claim",
        "revert_after_intent:1",
        "revert_after_mcp:1",
        "revert_after_action_comp:1",
        "revert_before_finalize",
    ):
        cases.append(MatrixCase(send_pid, "revert", hook, (send_aid,)))

    # Send finalizer kill hooks.
    cases.append(MatrixCase(send_pid, "send", "send_after_claim_sending", (send_aid,)))
    cases.append(MatrixCase(send_pid, "send", "send_after_mark_sent_before_audit", (send_aid,)))

    # Full uvicorn restart recovery on one merge + one revert per patch type + both send hooks.
    uvicorn_restart_keys = {
        ("p_001", "merge_after_mcp:1"),
        ("p_002", "merge_after_mcp:2"),
        ("p_003", "revert_after_mcp:1"),
        ("p_004", "merge_after_intent:2"),
        ("p_005", "revert_after_action_comp:1"),
        (send_pid, "merge_after_mcp:1"),
        (send_pid, "send_after_claim_sending"),
        (send_pid, "send_after_mark_sent_before_audit"),
    }

    work_root = tmp_path / "cells"
    work_root.mkdir()
    results: list[tuple[str, str, str]] = []
    errors: list[str] = []
    with ThreadPoolExecutor(max_workers=4) as pool:
        future_map = {}
        for case in cases:
            if case.phase == "merge":
                tdir, phash = merge_templates[case.patch_id]
            elif case.phase == "revert":
                tdir = revert_templates[case.patch_id]
                phash = send_base_hash if case.patch_id == send_pid else base_hash
            else:
                tdir = revert_templates[case.patch_id]
                phash = send_base_hash
            fut = pool.submit(
                _run_subprocess_cell,
                case,
                tdir,
                work_root,
                phash,
                use_uvicorn_restart=((case.patch_id, case.hook) in uvicorn_restart_keys),
            )
            future_map[fut] = case
        for fut in as_completed(future_map):
            case = future_map[fut]
            try:
                results.append(fut.result())
            except Exception as exc:
                errors.append(f"{case.patch_id} | {case.hook}: {exc}")

    elapsed = time.monotonic() - t_start
    results.sort(key=lambda r: (r[1], r[0]))
    print(
        f"\n=== E3 SUBPROCESS KILL MATRIX "
        f"({len(results)}/{len(cases)} passed in {elapsed:.1f}s) ==="
    )
    for hook, pid, outcome in results:
        print(f"  {pid:6s} | {hook:34s} | {outcome}")
    if errors:
        errors.sort()
        raise AssertionError(
            f"{len(errors)} kill-matrix cell(s) failed in {elapsed:.1f}s:\n" + "\n".join(errors)
        )
    assert len(results) == len(cases)
