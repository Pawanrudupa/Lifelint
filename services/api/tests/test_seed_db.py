"""Tests for database schemas, deterministic seeding, snapshot/restore, and state hashing."""

from __future__ import annotations

from pathlib import Path

from app.db import connect, restore, snapshot, workspace_state_hash
from app.safety import audit
from app.seed.seed import reset_seed


def test_seed_reset_deterministic(isolated_env: tuple[Path, Path]) -> None:
    workspace_db, lifelint_db = isolated_env
    now = "2026-12-01T09:00:00+05:30"

    reset_seed(workspace_db, lifelint_db, now)
    first_hash = workspace_state_hash(workspace_db)

    with connect(workspace_db) as conn:
        event_count = conn.execute("SELECT COUNT(*) AS c FROM events").fetchone()["c"]
        msg_count = conn.execute("SELECT COUNT(*) AS c FROM messages").fetchone()["c"]
    with connect(lifelint_db) as conn:
        people_count = conn.execute("SELECT COUNT(*) AS c FROM people").fetchone()["c"]
        trusted_count = conn.execute(
            "SELECT COUNT(*) AS c FROM people WHERE trusted = 1"
        ).fetchone()["c"]

    assert event_count == 10
    assert msg_count == 12
    assert people_count == 7
    assert trusted_count == 5

    reset_seed(workspace_db, lifelint_db, now)
    second_hash = workspace_state_hash(workspace_db)
    assert first_hash == second_hash


def test_snapshot_and_restore_with_sqlite_backup(
    isolated_env: tuple[Path, Path], tmp_path: Path
) -> None:
    workspace_db, lifelint_db = isolated_env
    now = "2026-12-01T09:00:00+05:30"
    reset_seed(workspace_db, lifelint_db, now)

    baseline_hash = workspace_state_hash(workspace_db)
    backup_file = tmp_path / "workspace_backup.db"
    snapshot(workspace_db, backup_file)

    with connect(workspace_db) as conn:
        conn.execute("DELETE FROM events WHERE id = 'e01'")
    assert workspace_state_hash(workspace_db) != baseline_hash

    restore(backup_file, workspace_db)
    assert workspace_state_hash(workspace_db) == baseline_hash


def test_snapshot_hash_excludes_idempotency_cancelled_sends_and_audit(
    isolated_env: tuple[Path, Path],
) -> None:
    workspace_db, lifelint_db = isolated_env
    now = "2026-12-01T09:00:00+05:30"
    reset_seed(workspace_db, lifelint_db, now)
    baseline_hash = workspace_state_hash(workspace_db)

    # Non-user-visible mutations must not alter workspace_state_hash
    with connect(workspace_db) as conn:
        conn.execute(
            "INSERT INTO idempotency (key, result) VALUES ('k1', '{\"ok\":true}')"
        )
        conn.execute(
            "INSERT INTO sends (id, draft_id, due_at, state) "
            "VALUES ('s_cancelled', 'd_none', ?, 'cancelled')",
            (now,),
        )
    audit.append(lifelint_db, actor="system", event="test.note", payload={"k": 1}, ts=now)
    assert workspace_state_hash(workspace_db) == baseline_hash

    # User-visible mutations (draft, scheduled send, event) MUST change hash
    with connect(workspace_db) as conn:
        conn.execute(
            "INSERT INTO drafts (id, to_person_id, subject, body, created_at) "
            "VALUES ('d_1', 'p_neha', 'Hi', 'Hello', ?)",
            (now,),
        )
    draft_hash = workspace_state_hash(workspace_db)
    assert draft_hash != baseline_hash

    with connect(workspace_db) as conn:
        conn.execute(
            "INSERT INTO sends (id, draft_id, due_at, state) "
            "VALUES ('s_sched', 'd_1', ?, 'scheduled')",
            (now,),
        )
    assert workspace_state_hash(workspace_db) != draft_hash
