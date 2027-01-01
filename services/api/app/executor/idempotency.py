"""Canonical idempotency keys, atomic aborted tombstones, and workspace epoch fencing."""

from __future__ import annotations

import hashlib
import json
import sqlite3
from pathlib import Path
from typing import Any, Literal, cast

from app.db import init_workspace_db, run_sqlite_write
from app.executor.leases import StaleLeaseError


def forward_idempotency_key(patch_id: str, action_id: str) -> str:
    """Canonical idempotency key for forward merge steps."""
    return f"{patch_id}:{action_id}"


def compensation_idempotency_key(patch_id: str, action_id: str) -> str:
    """Single canonical compensation key shared by failure unwind, user undo, and recovery."""
    return f"{patch_id}:{action_id}:comp"


def canonical_args_hash(args: dict[str, Any]) -> str:
    """Deterministic SHA-256 hash of canonical JSON tool arguments."""
    encoded = json.dumps(args, sort_keys=True, separators=(",", ":"), ensure_ascii=True)
    return hashlib.sha256(encoded.encode("utf-8")).hexdigest()


def check_workspace_fence_in_tx(
    conn: sqlite3.Connection,
    lease_epoch: int | None,
) -> None:
    """Enforce monotonic lease epoch inside a workspace.db BEGIN IMMEDIATE transaction."""
    if lease_epoch is None:
        return
    row = conn.execute("SELECT min_epoch FROM workspace_fence WHERE id = 1").fetchone()
    min_epoch = int(row["min_epoch"]) if row is not None else 0
    if lease_epoch < min_epoch:
        raise StaleLeaseError(
            f"STALE_LEASE_EPOCH: write epoch {lease_epoch} is older than workspace fence "
            f"{min_epoch}."
        )
    if lease_epoch > min_epoch:
        conn.execute("UPDATE workspace_fence SET min_epoch = ? WHERE id = 1", (lease_epoch,))


def resolve_or_abort_idempotency(
    workspace_db: Path,
    key: str,
    *,
    lease_epoch: int,
) -> tuple[Literal["committed", "aborted"], dict[str, Any] | None]:
    """Atomically resolve an ambiguous intent key under BEGIN IMMEDIATE.

    Returns ``("committed", result_dict)`` if the write already committed.
    Otherwise inserts an ``'aborted'`` tombstone for ``key`` so any late commit
    from an orphaned MCP process fails deterministically, and returns ``("aborted", None)``.
    """
    init_workspace_db(workspace_db)

    def _resolve(
        conn: sqlite3.Connection,
    ) -> tuple[Literal["committed", "aborted"], dict[str, Any] | None]:
        check_workspace_fence_in_tx(conn, lease_epoch)
        row = conn.execute(
            "SELECT status, result FROM idempotency WHERE key = ?",
            (key,),
        ).fetchone()
        if row is not None:
            status = str(row["status"])
            if status == "aborted":
                return "aborted", None
            raw_res = row["result"]
            if raw_res is None:
                return "aborted", None
            parsed = cast(dict[str, Any], json.loads(str(raw_res)))
            return "committed", parsed

        conn.execute(
            "INSERT INTO idempotency (key, result, status) VALUES (?, NULL, 'aborted')",
            (key,),
        )
        return "aborted", None

    return run_sqlite_write(
        workspace_db,
        _resolve,
        operation="sqlite.idempotency_resolve_or_abort",
        immediate=True,
    )
