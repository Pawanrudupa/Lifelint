"""Tests for the versioned SQLite migration runner (E1)."""

from __future__ import annotations

import json
import shutil
import sqlite3
from datetime import UTC, datetime
from pathlib import Path

import pytest
from app.clock import FixedClock
from app.config import get_settings
from app.db import init_all_dbs, restore
from app.main import create_app
from app.migrations import (
    MigrationChecksumError,
    MigrationDowngradeError,
    MigrationSchemaMismatchError,
    migrate_database,
)
from app.safety import audit
from fastapi.testclient import TestClient

FIXTURES_DIR = Path(__file__).resolve().parent / "fixtures"
LEGACY_WORKSPACE_SQL = FIXTURES_DIR / "legacy_v010_workspace.sql"
LEGACY_LIFELINT_SQL = FIXTURES_DIR / "legacy_v010_lifelint.sql"


@pytest.fixture(autouse=True)
def _clear_settings_cache() -> None:
    get_settings.cache_clear()


def _assert_utc_iso(value: str) -> None:
    dt = datetime.fromisoformat(value)
    assert dt.tzinfo is not None, f"Timestamp is naive: {value}"
    assert dt.utcoffset() == UTC.utcoffset(dt), f"Timestamp is not UTC: {value}"
    assert value.endswith("+00:00"), f"Expected +00:00 UTC ISO string, got {value}"


def _build_legacy_v010_dbs(tmp_path: Path) -> tuple[Path, Path]:
    """Build v0.1.0 databases from the committed main schema SQL with +05:30 data and audit rows."""
    tmp_path.mkdir(parents=True, exist_ok=True)
    ws_db = tmp_path / "workspace.db"
    ll_db = tmp_path / "lifelint.db"

    wconn = sqlite3.connect(str(ws_db))
    wconn.executescript(LEGACY_WORKSPACE_SQL.read_text(encoding="utf-8"))
    wconn.execute(
        "INSERT INTO messages (id, thread_id, direction, from_addr, to_addrs, "
        "subject, body, sent_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        (
            "m_001",
            "th_001",
            "in",
            "rohan@client.example",
            json.dumps(["me@lifelint.example"]),
            "Deck",
            "Send deck by Friday",
            "2026-11-30T11:30:00+05:30",
        ),
    )
    wconn.execute(
        'INSERT INTO events (id, title, start, "end", location, attendees, movable, kind, '
        "created_by, linked_fact_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (
            "e_001",
            "Team standup",
            "2026-12-01T10:00:00+05:30",
            "2026-12-01T10:30:00+05:30",
            "Zoom",
            json.dumps(["a@b.example"]),
            0,
            "meeting",
            "seed",
            None,
        ),
    )
    wconn.execute(
        "INSERT INTO drafts (id, to_person_id, subject, body, created_at) VALUES (?, ?, ?, ?, ?)",
        ("d_001", "p_rohan", "Re: Deck", "Sending soon.", "2026-12-01T09:00:00+05:30"),
    )
    wconn.execute(
        "INSERT INTO sends (id, draft_id, scheduled_at, due_at, state) VALUES (?, ?, ?, ?, ?)",
        (
            "s_001",
            "d_001",
            "2026-12-01T09:00:00+05:30",
            "2026-12-01T09:00:20+05:30",
            "scheduled",
        ),
    )
    wconn.commit()
    wconn.close()

    lconn = sqlite3.connect(str(ll_db))
    lconn.executescript(LEGACY_LIFELINT_SQL.read_text(encoding="utf-8"))
    lconn.execute(
        "INSERT INTO people (id, name, email, trusted, trust_source) VALUES (?, ?, ?, ?, ?)",
        ("p_rohan", "Rohan", "rohan@client.example", 1, "seed"),
    )
    lconn.execute(
        "INSERT INTO facts (id, kind, owner, counterparty_id, text, due_at, effort_min, "
        "event_ref, new_start, amount_inr, source_message_id, source_quote, confidence, scan_id) "
        "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (
            "f_001",
            "promise",
            "me",
            "p_rohan",
            "Send deck",
            "2026-12-04T17:00:00+05:30",
            90,
            "e_001",
            "2026-12-03T15:00:00+05:30",
            None,
            "m_001",
            "by Friday",
            0.95,
            "scan_001",
        ),
    )
    lconn.execute(
        "INSERT INTO edges (id, src_type, src_id, dst_type, dst_id, rel, valid_from, valid_to, "
        "meta, scan_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (
            1,
            "event",
            "e_001",
            "fact",
            "f_001",
            "blocks",
            "2026-12-01T10:00:00+05:30",
            "2026-12-01T10:30:00+05:30",
            "{}",
            "scan_001",
        ),
    )
    lconn.execute(
        "INSERT INTO scans (id, started_at, finished_at, graph_version) VALUES (?, ?, ?, ?)",
        ("scan_001", "2026-12-01T09:00:00+05:30", "2026-12-01T09:00:00+05:30", 1),
    )
    lconn.execute(
        "INSERT INTO violations (id, invariant, severity, title, explanation, evidence, "
        "entity_ids, due_at, status, scan_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (
            "v_001",
            "PROMISE_HAS_SLOT",
            "high",
            "No slot",
            "No work block",
            "[]",
            "[]",
            "2026-12-04T17:00:00+05:30",
            "open",
            "scan_001",
        ),
    )
    lconn.execute(
        "INSERT INTO patches (id, violation_ids, title, summary, status, graph_version, "
        "verification, created_at, merged_at, reverted_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (
            "p_001",
            '["v_001"]',
            "Reserve work block",
            "Adds 90m block",
            "proposed",
            1,
            "{}",
            "2026-12-01T09:00:00+05:30",
            None,
            None,
        ),
    )
    lconn.execute(
        "INSERT INTO patch_actions (id, patch_id, seq, tool, args, risk, rationale, "
        "compensation, policy, status, result) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (
            "a_001",
            "p_001",
            1,
            "calendar.create_event",
            json.dumps(
                {
                    "title": "Deck prep",
                    "start": "2026-12-02T10:00:00+05:30",
                    "end": "2026-12-02T11:30:00+05:30",
                }
            ),
            "reversible",
            "Reserve time",
            None,
            '{"decision":"allow","reason":"ok"}',
            "pending",
            None,
        ),
    )
    lconn.execute(
        "INSERT INTO settings (id, settings_version, payload, updated_at) VALUES (1, 1, ?, ?)",
        ('{"timezone":"Asia/Kolkata"}', "2026-12-01T09:00:00+05:30"),
    )

    # Write a real SHA-256 hash-chained audit_log with legacy +05:30 ts AND payload strings.
    prev_hash = audit.GENESIS_HASH
    for idx, (actor, event, payload, ts) in enumerate(
        [
            (
                "system",
                "seed.reset",
                {"now": "2026-12-01T09:00:00+05:30"},
                "2026-12-01T09:00:00+05:30",
            ),
            ("user", "scan.start", {"scan_id": "scan_001"}, "2026-12-01T09:00:00+05:30"),
            ("executor", "send.scheduled", {"send_id": "s_001"}, "2026-12-01T03:30:05+00:00"),
        ],
        start=1,
    ):
        payload_json = json.dumps(payload, sort_keys=True, separators=(",", ":"), ensure_ascii=True)
        entry_hash = audit.compute_entry_hash(prev_hash, ts, actor, event, payload)
        lconn.execute(
            "INSERT INTO audit_log (seq, ts, actor, event, payload, prev_hash, hash) "
            "VALUES (?, ?, ?, ?, ?, ?, ?)",
            (idx, ts, actor, event, payload_json, prev_hash, entry_hash),
        )
        prev_hash = entry_hash

    lconn.commit()
    lconn.close()
    return ws_db, ll_db


def test_empty_databases_migrate_to_latest(tmp_path: Path) -> None:
    ws_db = tmp_path / "workspace.db"
    ll_db = tmp_path / "lifelint.db"
    clock = FixedClock("2026-12-26T12:00:00+00:00")

    ws_report, ll_report = init_all_dbs(ws_db, ll_db, clock=clock)
    assert ws_report.stamped_baseline is False
    assert ws_report.applied_versions == [1, 2, 3, 4, 5]
    assert ws_report.backup_path is None
    assert ll_report.stamped_baseline is False
    assert ll_report.applied_versions == [1, 3, 4, 5]
    assert ll_report.backup_path is None

    wconn = sqlite3.connect(str(ws_db))
    event_cols = {str(r[1]) for r in wconn.execute("PRAGMA table_info(events)").fetchall()}
    assert {
        "calendar_id",
        "status",
        "transparency",
        "all_day",
        "series_id",
        "organizer",
        "attendee_responses",
        "etag",
    }.issubset(event_cols)
    msg_cols = {str(r[1]) for r in wconn.execute("PRAGMA table_info(messages)").fetchall()}
    assert {
        "provider_id",
        "labels",
        "message_id_header",
        "in_reply_to",
        "list_unsubscribe",
        "snippet",
        "body_text",
    }.issubset(msg_cols)
    send_cols = {str(r[1]) for r in wconn.execute("PRAGMA table_info(sends)").fetchall()}
    assert "scheduled_at" in send_cols
    ws_migs = wconn.execute(
        "SELECT version, applied_at FROM schema_migrations ORDER BY version"
    ).fetchall()
    assert [int(r[0]) for r in ws_migs] == [1, 2, 3, 4, 5]
    for _, applied_at in ws_migs:
        _assert_utc_iso(str(applied_at))
    wconn.close()

    lconn = sqlite3.connect(str(ll_db))
    tables = {str(r[0]) for r in lconn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    assert "settings" in tables
    assert "schema_migrations" in tables
    gv = lconn.execute("SELECT graph_version FROM graph_state WHERE id = 1").fetchone()
    assert gv is not None and int(gv[0]) == 0
    lconn.close()


def test_legacy_v010_database_migrates_without_data_loss_and_preserves_audit_chain(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    ws_db, ll_db = _build_legacy_v010_dbs(tmp_path)

    # Snapshot exact audit_log bytes before migration.
    pre_conn = sqlite3.connect(str(ll_db))
    audit_before = pre_conn.execute(
        "SELECT seq, ts, actor, event, payload, prev_hash, hash FROM audit_log ORDER BY seq ASC"
    ).fetchall()
    pre_conn.close()
    assert len(audit_before) == 3

    clock = FixedClock("2026-12-26T12:00:00+00:00")
    ws_report, ll_report = init_all_dbs(ws_db, ll_db, clock=clock)

    assert ws_report.stamped_baseline is True
    assert ws_report.applied_versions == [2, 3, 4, 5]
    assert ws_report.backup_path is not None and ws_report.backup_path.exists()
    assert ws_report.row_counts[4] == {"messages": 1, "events": 1, "drafts": 1, "sends": 1}

    assert ll_report.stamped_baseline is True
    assert ll_report.applied_versions == [3, 4, 5]
    assert ll_report.backup_path is not None and ll_report.backup_path.exists()
    assert ll_report.row_counts[4] == {
        "facts": 1,
        "edges": 1,
        "scans": 1,
        "violations": 1,
        "patches": 1,
        "patch_actions": 1,
        "settings": 1,
    }

    # Verify workspace timestamps are UTC and real-world defaults populated.
    wconn = sqlite3.connect(str(ws_db))
    msg = wconn.execute("SELECT sent_at, labels FROM messages WHERE id = 'm_001'").fetchone()
    assert msg == ("2026-11-30T06:00:00+00:00", "[]")
    ev = wconn.execute(
        'SELECT start, "end", calendar_id, status, transparency, all_day, attendee_responses '
        "FROM events WHERE id = 'e_001'"
    ).fetchone()
    assert ev == (
        "2026-12-01T04:30:00+00:00",
        "2026-12-01T05:00:00+00:00",
        "primary",
        "confirmed",
        "opaque",
        0,
        "{}",
    )
    draft = wconn.execute("SELECT created_at FROM drafts WHERE id = 'd_001'").fetchone()
    assert draft == ("2026-12-01T03:30:00+00:00",)
    send = wconn.execute("SELECT scheduled_at, due_at FROM sends WHERE id = 's_001'").fetchone()
    assert send == ("2026-12-01T03:30:00+00:00", "2026-12-01T03:30:20+00:00")
    wconn.close()

    # Verify lifelint timestamps are UTC AND audit_log is byte-for-byte unchanged with valid chain.
    lconn = sqlite3.connect(str(ll_db))
    fact = lconn.execute("SELECT due_at, new_start FROM facts WHERE id = 'f_001'").fetchone()
    assert fact == ("2026-12-04T11:30:00+00:00", "2026-12-03T09:30:00+00:00")
    edge = lconn.execute("SELECT valid_from, valid_to FROM edges WHERE id = 1").fetchone()
    assert edge == ("2026-12-01T04:30:00+00:00", "2026-12-01T05:00:00+00:00")
    scan = lconn.execute(
        "SELECT started_at, finished_at FROM scans WHERE id = 'scan_001'"
    ).fetchone()
    assert scan == ("2026-12-01T03:30:00+00:00", "2026-12-01T03:30:00+00:00")
    viol = lconn.execute("SELECT due_at FROM violations WHERE id = 'v_001'").fetchone()
    assert viol == ("2026-12-04T11:30:00+00:00",)
    patch = lconn.execute("SELECT created_at FROM patches WHERE id = 'p_001'").fetchone()
    assert patch == ("2026-12-01T03:30:00+00:00",)
    action_args = json.loads(
        str(lconn.execute("SELECT args FROM patch_actions WHERE id = 'a_001'").fetchone()[0])
    )
    assert action_args["start"] == "2026-12-02T04:30:00+00:00"
    assert action_args["end"] == "2026-12-02T06:00:00+00:00"
    setting = lconn.execute("SELECT updated_at FROM settings WHERE id = 1").fetchone()
    assert setting == ("2026-12-01T03:30:00+00:00",)

    audit_after = lconn.execute(
        "SELECT seq, ts, actor, event, payload, prev_hash, hash FROM audit_log ORDER BY seq ASC"
    ).fetchall()
    lconn.close()
    assert audit_after == audit_before
    chain_valid, first_broken = audit.verify(ll_db)
    assert chain_valid is True
    assert first_broken is None

    # Verify GET /api/audit reports chainValid=true and firstBrokenSeq=null after migration.
    monkeypatch.setenv("WORKSPACE_DB", str(ws_db))
    monkeypatch.setenv("LIFELINT_DB", str(ll_db))
    monkeypatch.setenv("LLM_MODE", "mock")
    monkeypatch.setenv("MCP_TRANSPORT", "inproc")
    monkeypatch.setenv("LIFELINT_BACKGROUND_FINALIZER", "0")
    get_settings.cache_clear()
    with TestClient(create_app()) as client:
        resp = client.get("/api/audit")
        assert resp.status_code == 200
        body = resp.json()
        assert body["chainValid"] is True
        assert body["firstBrokenSeq"] is None
        assert len(body["entries"]) == 3


def test_idempotent_rerun_and_read_only_fast_path(tmp_path: Path) -> None:
    ws_db = tmp_path / "workspace.db"
    ll_db = tmp_path / "lifelint.db"
    init_all_dbs(ws_db, ll_db)

    ws_mtime_before = ws_db.stat().st_mtime_ns
    ll_mtime_before = ll_db.stat().st_mtime_ns
    ws_second, ll_second = init_all_dbs(ws_db, ll_db)
    assert ws_second.applied_versions == []
    assert ws_second.backup_path is None
    assert ll_second.applied_versions == []
    assert ll_second.backup_path is None
    assert ws_db.stat().st_mtime_ns == ws_mtime_before
    assert ll_db.stat().st_mtime_ns == ll_mtime_before


def test_unmatched_legacy_database_refuses_stamp(tmp_path: Path) -> None:
    bad_db = tmp_path / "workspace.db"
    conn = sqlite3.connect(str(bad_db))
    conn.execute("CREATE TABLE stray_table (id TEXT PRIMARY KEY)")
    conn.commit()
    conn.close()

    with pytest.raises(MigrationSchemaMismatchError, match="Refusing to stamp"):
        migrate_database(bad_db, "workspace")


def test_checksum_mismatch_refuses_startup(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> None:
    # Copy real migrations into a temp directory so we can tamper with 002 after applying.
    mig_copy = tmp_path / "migrations"
    src_migs = Path(__file__).resolve().parents[1] / "app" / "migrations"
    shutil.copytree(src_migs / "workspace", mig_copy / "workspace")
    shutil.copytree(src_migs / "lifelint", mig_copy / "lifelint")

    ws_db = tmp_path / "workspace.db"
    migrate_database(ws_db, "workspace", migrations_dir=mig_copy)

    # Tamper with an already-applied migration file.
    target = mig_copy / "workspace" / "002_real_world_fields.sql"
    target.write_text(target.read_text(encoding="utf-8") + "\n-- tampered\n", encoding="utf-8")

    with pytest.raises(MigrationChecksumError, match="checksum mismatch"):
        migrate_database(ws_db, "workspace", migrations_dir=mig_copy)

    # Also prove FastAPI lifespan startup refuses to boot on checksum mismatch.
    ll_db = tmp_path / "lifelint.db"
    init_all_dbs(tmp_path / "clean_ws.db", ll_db)
    conn = sqlite3.connect(str(ll_db))
    conn.execute("UPDATE schema_migrations SET checksum = 'deadbeef' WHERE version = 1")
    conn.commit()
    conn.close()
    monkeypatch.setenv("WORKSPACE_DB", str(tmp_path / "clean_ws.db"))
    monkeypatch.setenv("LIFELINT_DB", str(ll_db))
    get_settings.cache_clear()
    with pytest.raises(MigrationChecksumError):
        with TestClient(create_app()):
            pass


def test_downgrade_refused(tmp_path: Path) -> None:
    ws_db = tmp_path / "workspace.db"
    migrate_database(ws_db, "workspace")

    conn = sqlite3.connect(str(ws_db))
    conn.execute(
        "INSERT INTO schema_migrations (version, name, checksum, applied_at) "
        "VALUES (99, '099_future', 'abc', '2026-12-26T00:00:00+00:00')"
    )
    conn.commit()
    conn.close()

    with pytest.raises(MigrationDowngradeError, match="Refusing to downgrade"):
        migrate_database(ws_db, "workspace")


def test_backup_is_restorable_and_retains_last_three(tmp_path: Path) -> None:
    mig_copy = tmp_path / "migrations"
    src_migs = Path(__file__).resolve().parents[1] / "app" / "migrations"
    shutil.copytree(src_migs / "workspace", mig_copy / "workspace")

    ws_db = tmp_path / "workspace.db"
    migrate_database(ws_db, "workspace", migrations_dir=mig_copy)

    # Add 5 sequential migrations to verify backup rotation keeps only the last 3.
    last_backup: Path | None = None
    for idx in range(6, 11):
        mig_file = mig_copy / "workspace" / f"{idx:03d}_extra_{idx}.sql"
        mig_file.write_text(
            f"CREATE TABLE extra_{idx} (id TEXT PRIMARY KEY);\n",
            encoding="utf-8",
        )
        rep = migrate_database(
            ws_db,
            "workspace",
            migrations_dir=mig_copy,
            clock=FixedClock(f"2026-12-26T12:00:0{idx - 5}+00:00"),
            max_backups=3,
        )
        assert rep.backup_path is not None and rep.backup_path.exists()
        last_backup = rep.backup_path

    backups = sorted((tmp_path / "backups").glob("workspace.*.bak.db"))
    assert len(backups) == 3
    assert last_backup is not None and last_backup in backups

    # Restore from the latest backup (taken right before migration 010) and verify extra_10 is gone.
    restored_db = tmp_path / "restored.db"
    restore(last_backup, restored_db)
    rconn = sqlite3.connect(str(restored_db))
    tables = {str(r[0]) for r in rconn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    rconn.close()
    assert "extra_9" in tables
    assert "extra_10" not in tables


def test_failed_migration_rolls_back_atomically(tmp_path: Path) -> None:
    mig_copy = tmp_path / "migrations"
    src_migs = Path(__file__).resolve().parents[1] / "app" / "migrations"
    shutil.copytree(src_migs / "workspace", mig_copy / "workspace")

    ws_db = tmp_path / "workspace.db"
    migrate_database(ws_db, "workspace", migrations_dir=mig_copy)

    bad_mig = mig_copy / "workspace" / "006_broken.sql"
    bad_mig.write_text(
        "CREATE TABLE should_rollback (id TEXT PRIMARY KEY);\n"
        "ALTER TABLE nonexistent_table ADD COLUMN oops TEXT;\n",
        encoding="utf-8",
    )

    with pytest.raises(sqlite3.OperationalError):
        migrate_database(ws_db, "workspace", migrations_dir=mig_copy)

    conn = sqlite3.connect(str(ws_db))
    tables = {str(r[0]) for r in conn.execute("SELECT name FROM sqlite_master WHERE type='table'")}
    versions = [
        int(r[0])
        for r in conn.execute("SELECT version FROM schema_migrations ORDER BY version").fetchall()
    ]
    conn.close()
    assert "should_rollback" not in tables
    assert versions == [1, 2, 3, 4, 5]


def test_v010_pre_migration_backup_restores_and_app_remigrates_cleanly(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    ws_db, ll_db = _build_legacy_v010_dbs(tmp_path / "orig")
    clock = FixedClock("2026-12-26T12:00:00+00:00")
    ws_report, ll_report = init_all_dbs(ws_db, ll_db, clock=clock)

    assert ws_report.backup_path is not None and ws_report.backup_path.exists()
    assert ll_report.backup_path is not None and ll_report.backup_path.exists()

    # Restore both pre-migration backups into a fresh directory.
    restored_dir = tmp_path / "restored"
    restored_dir.mkdir()
    restored_ws = restored_dir / "workspace.db"
    restored_ll = restored_dir / "lifelint.db"
    restore(ws_report.backup_path, restored_ws)
    restore(ll_report.backup_path, restored_ll)

    # Confirm restored DBs are genuine pre-migration v0.1.0 snapshots.
    r_ws = sqlite3.connect(str(restored_ws))
    ws_tables = {
        str(r[0]) for r in r_ws.execute("SELECT name FROM sqlite_master WHERE type='table'")
    }
    pre_sent_at = str(r_ws.execute("SELECT sent_at FROM messages WHERE id = 'm_001'").fetchone()[0])
    r_ws.close()
    assert "schema_migrations" not in ws_tables
    assert pre_sent_at == "2026-11-30T11:30:00+05:30"

    r_ll = sqlite3.connect(str(restored_ll))
    ll_tables = {
        str(r[0]) for r in r_ll.execute("SELECT name FROM sqlite_master WHERE type='table'")
    }
    audit_before = r_ll.execute(
        "SELECT seq, ts, actor, event, payload, prev_hash, hash FROM audit_log ORDER BY seq ASC"
    ).fetchall()
    r_ll.close()
    assert "schema_migrations" not in ll_tables

    # Start the FastAPI app against the restored v0.1.0 DBs; it must migrate cleanly again.
    monkeypatch.setenv("WORKSPACE_DB", str(restored_ws))
    monkeypatch.setenv("LIFELINT_DB", str(restored_ll))
    monkeypatch.setenv("LLM_MODE", "mock")
    monkeypatch.setenv("MCP_TRANSPORT", "inproc")
    monkeypatch.setenv("LIFELINT_BACKGROUND_FINALIZER", "0")
    get_settings.cache_clear()
    with TestClient(create_app()) as client:
        resp = client.get("/api/audit")
        assert resp.status_code == 200
        body = resp.json()
        assert body["chainValid"] is True
        assert body["firstBrokenSeq"] is None
        assert len(body["entries"]) == 3

    post_ws = sqlite3.connect(str(restored_ws))
    assert [
        int(r[0]) for r in post_ws.execute("SELECT version FROM schema_migrations ORDER BY version")
    ] == [1, 2, 3, 4, 5]
    assert (
        str(post_ws.execute("SELECT sent_at FROM messages WHERE id = 'm_001'").fetchone()[0])
        == "2026-11-30T06:00:00+00:00"
    )
    post_ws.close()

    post_ll = sqlite3.connect(str(restored_ll))
    assert [
        int(r[0]) for r in post_ll.execute("SELECT version FROM schema_migrations ORDER BY version")
    ] == [1, 3, 4, 5]
    audit_after = post_ll.execute(
        "SELECT seq, ts, actor, event, payload, prev_hash, hash FROM audit_log ORDER BY seq ASC"
    ).fetchall()
    post_ll.close()
    assert audit_after == audit_before


def test_migration_004_halfway_failure_rolls_back_and_next_start_succeeds(
    tmp_path: Path,
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    ws_db, ll_db = _build_legacy_v010_dbs(tmp_path)

    # Add a second row to events and messages so migration 004 processes multiple rows.
    wconn = sqlite3.connect(str(ws_db))
    wconn.execute(
        "INSERT INTO messages (id, thread_id, direction, from_addr, to_addrs, "
        "subject, body, sent_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
        (
            "m_002",
            "th_002",
            "in",
            "dev@client.example",
            json.dumps(["me@lifelint.example"]),
            "PR",
            "Please review PR",
            "2026-11-30T15:00:00+05:30",
        ),
    )
    wconn.execute(
        'INSERT INTO events (id, title, start, "end", location, attendees, movable, kind, '
        "created_by, linked_fact_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
        (
            "e_002",
            "Design review",
            "2026-12-02T10:00:00+05:30",
            "2026-12-02T11:00:00+05:30",
            "Studio",
            "[]",
            0,
            "meeting",
            "seed",
            None,
        ),
    )
    wconn.commit()
    wconn.close()

    # Copy migrations and inject a failure in workspace/004_utc_timestamps.py after updating
    # all messages and the first of two events (halfway through the data migration).
    mig_copy = tmp_path / "migrations"
    src_migs = Path(__file__).resolve().parents[1] / "app" / "migrations"
    shutil.copytree(src_migs / "workspace", mig_copy / "workspace")
    ws_004 = mig_copy / "workspace" / "004_utc_timestamps.py"
    orig_004_src = ws_004.read_text(encoding="utf-8")
    anchor = "            updated += 1\n"
    assert anchor in orig_004_src
    broken_004_src = orig_004_src.replace(
        anchor,
        anchor
        + '            if table == "events" and updated == 1:\n'
        + '                raise RuntimeError("injected halfway failure in migration 004")\n',
        1,
    )
    ws_004.write_text(broken_004_src, encoding="utf-8")

    with pytest.raises(RuntimeError, match="injected halfway failure in migration 004"):
        migrate_database(ws_db, "workspace", migrations_dir=mig_copy)

    # Confirm migration 004 rolled back completely: messages stay +05:30 and v4 is unrecorded.
    check_conn = sqlite3.connect(str(ws_db))
    versions_after_fail = [
        int(r[0])
        for r in check_conn.execute("SELECT version FROM schema_migrations ORDER BY version")
    ]
    msg_rows_after_fail = check_conn.execute(
        "SELECT id, sent_at FROM messages ORDER BY id"
    ).fetchall()
    ev_rows_after_fail = check_conn.execute(
        'SELECT id, start, "end" FROM events ORDER BY id'
    ).fetchall()
    check_conn.close()

    assert versions_after_fail == [1, 2, 3]
    assert msg_rows_after_fail == [
        ("m_001", "2026-11-30T11:30:00+05:30"),
        ("m_002", "2026-11-30T15:00:00+05:30"),
    ]
    assert ev_rows_after_fail == [
        ("e_001", "2026-12-01T10:00:00+05:30", "2026-12-01T10:30:00+05:30"),
        ("e_002", "2026-12-02T10:00:00+05:30", "2026-12-02T11:00:00+05:30"),
    ]

    # Next start with the real codebase succeeds cleanly and completes migration 004.
    monkeypatch.setenv("WORKSPACE_DB", str(ws_db))
    monkeypatch.setenv("LIFELINT_DB", str(ll_db))
    monkeypatch.setenv("LLM_MODE", "mock")
    monkeypatch.setenv("MCP_TRANSPORT", "inproc")
    monkeypatch.setenv("LIFELINT_BACKGROUND_FINALIZER", "0")
    get_settings.cache_clear()
    with TestClient(create_app()) as client:
        resp = client.get("/api/audit")
        assert resp.status_code == 200
        assert resp.json()["chainValid"] is True

    final_conn = sqlite3.connect(str(ws_db))
    versions_final = [
        int(r[0])
        for r in final_conn.execute("SELECT version FROM schema_migrations ORDER BY version")
    ]
    msg_rows_final = final_conn.execute("SELECT id, sent_at FROM messages ORDER BY id").fetchall()
    ev_rows_final = final_conn.execute('SELECT id, start, "end" FROM events ORDER BY id').fetchall()
    final_conn.close()

    assert versions_final == [1, 2, 3, 4, 5]
    assert msg_rows_final == [
        ("m_001", "2026-11-30T06:00:00+00:00"),
        ("m_002", "2026-11-30T09:30:00+00:00"),
    ]
    assert ev_rows_final == [
        ("e_001", "2026-12-01T04:30:00+00:00", "2026-12-01T05:00:00+00:00"),
        ("e_002", "2026-12-02T04:30:00+00:00", "2026-12-02T05:30:00+00:00"),
    ]
