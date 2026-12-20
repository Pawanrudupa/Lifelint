"""API integration tests and socket-blocked offline mock flow verification."""

from __future__ import annotations

import socket
from pathlib import Path
from typing import Any

import pytest
from app.main import create_app
from fastapi.testclient import TestClient


def test_scan_empty_workspace_returns_409_sandbox_empty(isolated_env: tuple[Path, Path]) -> None:
    """Scanning a fresh empty sandbox returns 409 SANDBOX_EMPTY without mutating state."""
    client = TestClient(create_app())

    loom_res = client.get("/api/loom")
    assert loom_res.status_code == 200
    assert loom_res.json()["events"] == []

    scan = client.post("/api/scan")
    assert scan.status_code == 409
    err = scan.json()["error"]
    assert err["code"] == "SANDBOX_EMPTY"
    assert err["message"] == "The sandbox is empty. Load the sample week first."

    # No scan or audit entry should be recorded for an empty sandbox rejection.
    audit_res = client.get("/api/audit")
    assert audit_res.status_code == 200
    assert audit_res.json()["entries"] == []

    # Loading the sample week enables scanning normally.
    assert client.post("/api/seed/reset").status_code == 200
    ok_scan = client.post("/api/scan")
    assert ok_scan.status_code == 200
    assert len(ok_scan.json()["violations"]) == 8


def test_seed_reset_and_scan_endpoints(isolated_env: tuple[Path, Path]) -> None:
    client = TestClient(create_app())

    health = client.get("/health")
    assert health.status_code == 200
    assert health.json() == {"ok": True}

    reset = client.post("/api/seed/reset")
    assert reset.status_code == 200
    assert reset.json() == {"ok": True, "now": "2026-12-01T09:00:00+05:30"}

    scan = client.post("/api/scan")
    assert scan.status_code == 200
    body = scan.json()
    assert body["scanId"] == "scan_001"
    assert body["graphVersion"] == 1
    assert body["factsCount"] == 8
    assert body["suspiciousCount"] == 1
    assert len(body["violations"]) == 8
    assert body["score"] == 43
    assert body["scoreIsStub"] is False


def test_full_mock_flow_runs_with_sockets_blocked(
    isolated_env: tuple[Path, Path],
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Block DNS and non-loopback sockets and run the full M1 mock flow offline."""
    orig_connect = socket.socket.connect
    orig_connect_ex = socket.socket.connect_ex

    def _blocked_network(*_args: Any, **_kwargs: Any) -> Any:
        raise RuntimeError("Network sockets are blocked in offline mock mode")

    def _guarded_connect(self: socket.socket, address: Any) -> Any:
        # Windows asyncio ProactorEventLoop creates an internal loopback self-pipe via socketpair.
        host = address[0] if isinstance(address, tuple) and address else None
        if host not in ("127.0.0.1", "::1"):
            raise RuntimeError(f"External socket connect blocked: {address}")
        return orig_connect(self, address)

    def _guarded_connect_ex(self: socket.socket, address: Any) -> Any:
        host = address[0] if isinstance(address, tuple) and address else None
        if host not in ("127.0.0.1", "::1"):
            raise RuntimeError(f"External socket connect_ex blocked: {address}")
        return orig_connect_ex(self, address)

    monkeypatch.setattr(socket, "getaddrinfo", _blocked_network)
    monkeypatch.setattr(socket, "create_connection", _blocked_network)
    monkeypatch.setattr(socket.socket, "connect", _guarded_connect)
    monkeypatch.setattr(socket.socket, "connect_ex", _guarded_connect_ex)

    client = TestClient(create_app())
    assert client.post("/api/seed/reset").status_code == 200
    scan = client.post("/api/scan")
    assert scan.status_code == 200
    payload = scan.json()
    assert payload["factsCount"] == 8
    assert payload["suspiciousCount"] == 1
    assert len(payload["violations"]) == 8
    assert payload["score"] == 43
    assert payload["scoreIsStub"] is False
