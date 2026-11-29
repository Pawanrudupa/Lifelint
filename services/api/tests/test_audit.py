"""Tests for the SHA-256 hash-chained audit log."""

from __future__ import annotations

from pathlib import Path

from app.db import connect
from app.safety import audit


def test_audit_chain_append_and_verify(isolated_env: tuple[Path, Path]) -> None:
    _, lifelint_db = isolated_env
    ts = "2026-12-01T09:00:00+05:30"

    e1 = audit.append(
        lifelint_db, actor="system", event="scan.started", payload={"scan_id": "s1"}, ts=ts
    )
    e2 = audit.append(
        lifelint_db,
        actor="extractor",
        event="extractor.suspicious",
        payload={"message_id": "m09"},
        ts=ts,
    )

    assert e1.prev_hash == audit.GENESIS_HASH
    assert e2.prev_hash == e1.hash

    valid, bad_seq = audit.verify(lifelint_db)
    assert valid is True
    assert bad_seq is None


def test_audit_chain_detects_tampering(isolated_env: tuple[Path, Path]) -> None:
    _, lifelint_db = isolated_env
    ts = "2026-12-01T09:00:00+05:30"

    audit.append(lifelint_db, actor="system", event="scan.started", payload={"n": 1}, ts=ts)
    e2 = audit.append(
        lifelint_db, actor="policy", event="policy.deny", payload={"rule": "P1"}, ts=ts
    )
    audit.append(lifelint_db, actor="system", event="scan.finished", payload={"n": 2}, ts=ts)

    with connect(lifelint_db) as conn:
        conn.execute(
            "UPDATE audit_log SET payload = '{\"rule\":\"P99\"}' WHERE seq = ?",
            (e2.seq,),
        )

    valid, bad_seq = audit.verify(lifelint_db)
    assert valid is False
    assert bad_seq == e2.seq
