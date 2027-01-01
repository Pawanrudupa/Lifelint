"""Append-only SHA-256 hash-chained audit log."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from pathlib import Path
from typing import Any

from app.db import init_lifelint_db, run_sqlite_write
from app.models import AuditActor, AuditEntry

GENESIS_HASH = "0" * 64


def _canonical_json(data: dict[str, Any]) -> str:
    return json.dumps(data, sort_keys=True, separators=(",", ":"), ensure_ascii=True)


def compute_entry_hash(
    prev_hash: str,
    ts: str,
    actor: str,
    event: str,
    payload: dict[str, Any],
) -> str:
    """Compute the SHA-256 chain hash for a single audit log entry."""
    body = _canonical_json(
        {
            "ts": ts,
            "actor": actor,
            "event": event,
            "payload": payload,
        }
    )
    return hashlib.sha256((prev_hash + body).encode("utf-8")).hexdigest()


def append_in_tx(
    conn: sqlite3.Connection,
    *,
    actor: AuditActor,
    event: str,
    payload: dict[str, Any],
    ts: str,
) -> AuditEntry:
    """Append an entry to audit_log inside the caller's open BEGIN IMMEDIATE transaction."""
    payload_json = _canonical_json(payload)
    last = conn.execute("SELECT hash FROM audit_log ORDER BY seq DESC LIMIT 1").fetchone()
    prev_hash = str(last["hash"]) if last is not None else GENESIS_HASH
    entry_hash = compute_entry_hash(prev_hash, ts, actor, event, payload)
    cursor = conn.execute(
        "INSERT INTO audit_log (ts, actor, event, payload, prev_hash, hash) "
        "VALUES (?, ?, ?, ?, ?, ?)",
        (ts, actor, event, payload_json, prev_hash, entry_hash),
    )
    seq = int(cursor.lastrowid or 0)
    return AuditEntry(
        seq=seq,
        ts=ts,
        actor=actor,
        event=event,
        payload=payload,
        hash=entry_hash,
        prev_hash=prev_hash,
    )


def append_once_in_tx(
    conn: sqlite3.Connection,
    *,
    actor: AuditActor,
    event: str,
    payload: dict[str, Any],
    ts: str,
    dedupe_key: str,
    dedupe_value: str,
) -> AuditEntry | None:
    """Append an audit row inside an open transaction only if no matching event+field exists."""
    existing = conn.execute(
        "SELECT 1 FROM audit_log WHERE event = ? AND json_extract(payload, ?) = ? LIMIT 1",
        (event, dedupe_key, dedupe_value),
    ).fetchone()
    if existing is not None:
        return None
    return append_in_tx(conn, actor=actor, event=event, payload=payload, ts=ts)


def append(
    db_path: Path,
    actor: AuditActor,
    event: str,
    payload: dict[str, Any],
    ts: str,
) -> AuditEntry:
    """Append an entry to the hash-chained audit_log table and return it."""
    init_lifelint_db(db_path)

    def _insert(conn: sqlite3.Connection) -> AuditEntry:
        return append_in_tx(conn, actor=actor, event=event, payload=payload, ts=ts)

    return run_sqlite_write(db_path, _insert, operation="sqlite.audit_append", immediate=True)


def _read_audit_rows(db_path: Path) -> list[sqlite3.Row]:
    """Read all audit_log rows in ascending seq order without mutating the database."""
    if not db_path.exists():
        return []
    conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=30.0)
    conn.row_factory = sqlite3.Row
    try:
        table_row = conn.execute(
            "SELECT name FROM sqlite_master WHERE type = 'table' AND name = 'audit_log'"
        ).fetchone()
        if table_row is None:
            return []
        return conn.execute(
            "SELECT seq, ts, actor, event, payload, prev_hash, hash FROM audit_log ORDER BY seq ASC"
        ).fetchall()
    finally:
        conn.close()


def _verify_rows(rows: list[sqlite3.Row]) -> tuple[bool, int | None]:
    expected_prev = GENESIS_HASH
    for row in rows:
        seq = int(row["seq"])
        if str(row["prev_hash"]) != expected_prev:
            return False, seq
        try:
            payload = json.loads(str(row["payload"]))
        except json.JSONDecodeError:
            return False, seq
        expected_hash = compute_entry_hash(
            expected_prev,
            str(row["ts"]),
            str(row["actor"]),
            str(row["event"]),
            payload,
        )
        if str(row["hash"]) != expected_hash:
            return False, seq
        expected_prev = expected_hash

    return True, None


def verify(db_path: Path) -> tuple[bool, int | None]:
    """Verify the full audit hash chain from genesis (read-only).

    Returns (True, None) if valid, else (False, first_invalid_seq).
    """
    rows = _read_audit_rows(db_path)
    return _verify_rows(rows)


def list_entries_with_status(
    db_path: Path,
    actor: AuditActor | None = None,
) -> tuple[list[AuditEntry], bool, int | None]:
    """Return audit entries (newest first), full chain validity, and first broken seq if any."""
    rows_asc = _read_audit_rows(db_path)
    chain_valid, first_broken_seq = _verify_rows(rows_asc)
    rows_desc = reversed(rows_asc)
    entries = [
        AuditEntry(
            seq=int(row["seq"]),
            ts=str(row["ts"]),
            actor=row["actor"],
            event=str(row["event"]),
            payload=json.loads(str(row["payload"])),
            hash=str(row["hash"]),
            prev_hash=str(row["prev_hash"]),
        )
        for row in rows_desc
        if actor is None or row["actor"] == actor
    ]
    return entries, chain_valid, first_broken_seq


def list_entries(
    db_path: Path,
    actor: AuditActor | None = None,
) -> tuple[list[AuditEntry], bool]:
    """Return audit entries (newest first) alongside full chain validity."""
    entries, chain_valid, _ = list_entries_with_status(db_path, actor=actor)
    return entries, chain_valid
