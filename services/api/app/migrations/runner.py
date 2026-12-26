"""Versioned, forward-only SQLite migration runner for workspace.db and lifelint.db."""

from __future__ import annotations

import hashlib
import importlib.util
import logging
import re
import sqlite3
from dataclasses import dataclass, field
from pathlib import Path
from typing import Literal

from app.clock import Clock, get_settle_clock

logger = logging.getLogger(__name__)

DbKind = Literal["workspace", "lifelint"]

MIGRATIONS_ROOT = Path(__file__).resolve().parent
_MIGRATION_FILE_RE = re.compile(r"^(\d{3})_([a-z0-9_]+)\.(sql|py)$")

SCHEMA_MIGRATIONS_DDL = """
CREATE TABLE IF NOT EXISTS schema_migrations (
    version INTEGER PRIMARY KEY,
    name TEXT NOT NULL,
    checksum TEXT NOT NULL,
    applied_at TEXT NOT NULL
)
"""

# Expected table -> (required columns, optional legacy columns) for stamping an
# unversioned pre-migration database as baseline 001.
_EXPECTED_BASELINE_SCHEMA: dict[DbKind, dict[str, tuple[frozenset[str], frozenset[str]]]] = {
    "workspace": {
        "messages": (
            frozenset(
                {
                    "id",
                    "thread_id",
                    "direction",
                    "from_addr",
                    "to_addrs",
                    "subject",
                    "body",
                    "sent_at",
                }
            ),
            frozenset(),
        ),
        "events": (
            frozenset(
                {
                    "id",
                    "title",
                    "start",
                    "end",
                    "location",
                    "attendees",
                    "movable",
                    "kind",
                    "created_by",
                    "linked_fact_id",
                }
            ),
            frozenset(),
        ),
        "drafts": (
            frozenset({"id", "to_person_id", "subject", "body", "created_at"}),
            frozenset(),
        ),
        "sends": (
            frozenset({"id", "draft_id", "due_at", "state"}),
            frozenset({"scheduled_at"}),
        ),
        "idempotency": (
            frozenset({"key", "result"}),
            frozenset(),
        ),
    },
    "lifelint": {
        "people": (
            frozenset({"id", "name", "email", "trusted", "trust_source"}),
            frozenset(),
        ),
        "facts": (
            frozenset(
                {
                    "id",
                    "kind",
                    "owner",
                    "counterparty_id",
                    "text",
                    "due_at",
                    "effort_min",
                    "event_ref",
                    "new_start",
                    "amount_inr",
                    "source_message_id",
                    "source_quote",
                    "confidence",
                    "scan_id",
                }
            ),
            frozenset(),
        ),
        "edges": (
            frozenset(
                {
                    "id",
                    "src_type",
                    "src_id",
                    "dst_type",
                    "dst_id",
                    "rel",
                    "valid_from",
                    "valid_to",
                    "meta",
                    "scan_id",
                }
            ),
            frozenset(),
        ),
        "scans": (
            frozenset({"id", "started_at", "finished_at", "graph_version"}),
            frozenset(),
        ),
        "violations": (
            frozenset(
                {
                    "id",
                    "invariant",
                    "severity",
                    "title",
                    "explanation",
                    "evidence",
                    "entity_ids",
                    "due_at",
                    "status",
                    "scan_id",
                }
            ),
            frozenset(),
        ),
        "patches": (
            frozenset(
                {
                    "id",
                    "violation_ids",
                    "title",
                    "summary",
                    "status",
                    "graph_version",
                    "verification",
                    "created_at",
                    "merged_at",
                    "reverted_at",
                }
            ),
            frozenset(),
        ),
        "patch_actions": (
            frozenset(
                {
                    "id",
                    "patch_id",
                    "seq",
                    "tool",
                    "args",
                    "risk",
                    "rationale",
                    "compensation",
                    "policy",
                    "status",
                    "result",
                }
            ),
            frozenset(),
        ),
        "audit_log": (
            frozenset({"seq", "ts", "actor", "event", "payload", "prev_hash", "hash"}),
            frozenset(),
        ),
        "graph_state": (
            frozenset({"id", "graph_version"}),
            frozenset(),
        ),
    },
}

_OPTIONAL_LEGACY_TABLES: dict[DbKind, dict[str, frozenset[str]]] = {
    "workspace": {},
    "lifelint": {
        "settings": frozenset({"id", "settings_version", "payload", "updated_at"}),
    },
}


class MigrationError(RuntimeError):
    """Base error raised when database migration or verification fails."""


class MigrationChecksumError(MigrationError):
    """Raised when an applied migration file's checksum does not match schema_migrations."""


class MigrationDowngradeError(MigrationError):
    """Raised when a database is at a newer schema version than the running application."""


class MigrationSchemaMismatchError(MigrationError):
    """Raised when a legacy DB without schema_migrations does not match baseline 001."""


@dataclass(frozen=True)
class MigrationSpec:
    """Single discovered migration file."""

    version: int
    name: str
    path: Path
    kind: Literal["sql", "python"]
    checksum: str


@dataclass
class MigrationReport:
    """Summary returned by migrate_database."""

    db_kind: DbKind
    db_path: Path
    stamped_baseline: bool = False
    applied_versions: list[int] = field(default_factory=list)
    backup_path: Path | None = None
    row_counts: dict[int, dict[str, int]] = field(default_factory=dict)


def _compute_checksum(path: Path) -> str:
    raw = path.read_bytes().replace(b"\r\n", b"\n")
    return hashlib.sha256(raw).hexdigest()


def discover_migrations(
    db_kind: DbKind,
    migrations_dir: Path | None = None,
) -> list[MigrationSpec]:
    """Return all numbered migrations for db_kind sorted by ascending version."""
    folder = (
        (migrations_dir / db_kind) if migrations_dir is not None else (MIGRATIONS_ROOT / db_kind)
    )
    if not folder.exists():
        raise MigrationError(f"Migrations directory not found: {folder}")

    specs: list[MigrationSpec] = []
    seen_versions: set[int] = set()
    for entry in sorted(folder.iterdir(), key=lambda p: p.name):
        if not entry.is_file():
            continue
        match = _MIGRATION_FILE_RE.match(entry.name)
        if not match:
            continue
        version = int(match.group(1))
        name = f"{match.group(1)}_{match.group(2)}"
        ext = match.group(3)
        if version in seen_versions:
            raise MigrationError(f"Duplicate migration version {version:03d} in {folder}")
        seen_versions.add(version)
        kind: Literal["sql", "python"] = "sql" if ext == "sql" else "python"
        specs.append(
            MigrationSpec(
                version=version,
                name=name,
                path=entry,
                kind=kind,
                checksum=_compute_checksum(entry),
            )
        )

    specs.sort(key=lambda s: s.version)
    if not specs or specs[0].version != 1:
        raise MigrationError(f"Expected 001 baseline migration in {folder}")
    return specs


def _split_sql_statements(sql_text: str) -> list[str]:
    """Split a SQL file into individual complete statements without executescript()."""
    statements: list[str] = []
    buffer: list[str] = []
    for line in sql_text.splitlines():
        stripped = line.strip()
        if not stripped or stripped.startswith("--"):
            continue
        buffer.append(line)
        candidate = "\n".join(buffer)
        if sqlite3.complete_statement(candidate):
            statements.append(candidate.strip())
            buffer.clear()
    remainder = "\n".join(buffer).strip()
    if remainder:
        statements.append(remainder)
    return statements


def _user_tables(conn: sqlite3.Connection) -> set[str]:
    rows = conn.execute(
        "SELECT name FROM sqlite_master WHERE type = 'table' AND name NOT LIKE 'sqlite_%'"
    ).fetchall()
    return {str(row[0]) for row in rows}


def _table_columns(conn: sqlite3.Connection, table: str) -> set[str]:
    rows = conn.execute(f'PRAGMA table_info("{table}")').fetchall()
    return {str(row[1]) for row in rows}


def _verify_legacy_baseline_schema(
    conn: sqlite3.Connection, db_kind: DbKind, db_path: Path
) -> None:
    """Verify an unversioned DB matches the expected v0.1.0 baseline schema before stamping 001."""
    expected = _EXPECTED_BASELINE_SCHEMA[db_kind]
    optional_tables = _OPTIONAL_LEGACY_TABLES[db_kind]
    actual_tables = _user_tables(conn)

    required_table_names = set(expected.keys())
    allowed_table_names = required_table_names | set(optional_tables.keys())

    missing_tables = sorted(required_table_names - actual_tables)
    unexpected_tables = sorted(actual_tables - allowed_table_names)
    if missing_tables or unexpected_tables:
        parts: list[str] = []
        if missing_tables:
            parts.append(f"missing tables {missing_tables}")
        if unexpected_tables:
            parts.append(f"unexpected tables {unexpected_tables}")
        raise MigrationSchemaMismatchError(
            f"Refusing to stamp {db_path} as migration 001 ({db_kind}): " + "; ".join(parts)
        )

    mismatches: list[str] = []
    for table, (req_cols, opt_cols) in expected.items():
        actual_cols = _table_columns(conn, table)
        missing_cols = sorted(req_cols - actual_cols)
        extra_cols = sorted(actual_cols - (req_cols | opt_cols))
        if missing_cols or extra_cols:
            detail: list[str] = []
            if missing_cols:
                detail.append(f"missing columns {missing_cols}")
            if extra_cols:
                detail.append(f"unexpected columns {extra_cols}")
            mismatches.append(f"{table} ({', '.join(detail)})")

    for opt_table, opt_table_cols in optional_tables.items():
        if opt_table in actual_tables:
            actual_cols = _table_columns(conn, opt_table)
            if actual_cols != opt_table_cols:
                mismatches.append(
                    f"{opt_table} (expected columns {sorted(opt_table_cols)}, "
                    f"got {sorted(actual_cols)})"
                )

    if mismatches:
        raise MigrationSchemaMismatchError(
            f"Refusing to stamp {db_path} as migration 001 ({db_kind}): " + "; ".join(mismatches)
        )


def _read_applied_migrations(conn: sqlite3.Connection) -> dict[int, tuple[str, str]]:
    """Return {version: (name, checksum)} from schema_migrations."""
    rows = conn.execute(
        "SELECT version, name, checksum FROM schema_migrations ORDER BY version ASC"
    ).fetchall()
    return {int(row[0]): (str(row[1]), str(row[2])) for row in rows}


def _validate_applied_against_specs(
    applied: dict[int, tuple[str, str]],
    specs: list[MigrationSpec],
    db_path: Path,
) -> list[MigrationSpec]:
    """Verify checksums and forward-only invariant, returning pending migrations."""
    spec_by_version = {s.version: s for s in specs}
    max_known = max(spec_by_version)

    if applied:
        max_applied = max(applied)
        if max_applied > max_known:
            raise MigrationDowngradeError(
                f"Refusing to downgrade {db_path}: database is at migration version "
                f"{max_applied:03d}, but this version of Lifelint only knows up to "
                f"{max_known:03d}."
            )

    for version, (stored_name, stored_checksum) in sorted(applied.items()):
        spec = spec_by_version.get(version)
        if spec is None:
            raise MigrationDowngradeError(
                f"Refusing to start on {db_path}: applied migration {version:03d} "
                f"({stored_name}) is missing from the current codebase."
            )
        if spec.checksum != stored_checksum:
            raise MigrationChecksumError(
                f"Migration checksum mismatch for {db_path} on version {version:03d} "
                f"({spec.name}): expected {stored_checksum[:12]}..., "
                f"found {spec.checksum[:12]}... on disk. Never edit an applied migration."
            )

    return [s for s in specs if s.version not in applied]


def _create_migration_backup(
    db_path: Path,
    *,
    clock: Clock,
    max_backups: int,
) -> Path:
    """Create an online SQLite backup before migrating and retain only the last max_backups."""
    backup_dir = db_path.parent / "backups"
    backup_dir.mkdir(parents=True, exist_ok=True)
    stamp = clock.now_utc().strftime("%Y%m%dT%H%M%SZ")

    seq = 0
    while True:
        candidate = backup_dir / f"{db_path.stem}.{stamp}_{seq:02d}.bak.db"
        if not candidate.exists():
            break
        seq += 1

    src_conn = sqlite3.connect(str(db_path), timeout=30.0)
    dst_conn = sqlite3.connect(str(candidate), timeout=30.0)
    try:
        src_conn.backup(dst_conn)
        dst_conn.commit()
    finally:
        dst_conn.close()
        src_conn.close()

    existing = sorted(backup_dir.glob(f"{db_path.stem}.*.bak.db"), key=lambda p: p.name)
    if max_backups > 0 and len(existing) > max_backups:
        for stale in existing[: len(existing) - max_backups]:
            stale.unlink(missing_ok=True)

    logger.info("Created pre-migration SQLite backup: %s", candidate)
    return candidate


def _run_python_migration(spec: MigrationSpec, conn: sqlite3.Connection) -> dict[str, int]:
    module_name = f"lifelint_migration_{spec.path.parent.name}_{spec.name}"
    loader_spec = importlib.util.spec_from_file_location(module_name, spec.path)
    if loader_spec is None or loader_spec.loader is None:
        raise MigrationError(f"Unable to load Python migration: {spec.path}")
    module = importlib.util.module_from_spec(loader_spec)
    loader_spec.loader.exec_module(module)
    migrate_fn = getattr(module, "migrate", None)
    if not callable(migrate_fn):
        raise MigrationError(f"Python migration {spec.path} does not define migrate(conn)")
    result = migrate_fn(conn)
    if isinstance(result, dict):
        return {str(k): int(v) for k, v in result.items()}
    return {}


def _apply_one_migration(
    conn: sqlite3.Connection,
    spec: MigrationSpec,
    applied_at: str,
) -> dict[str, int]:
    """Execute a single migration and record it in schema_migrations inside one transaction."""
    row_counts: dict[str, int] = {}
    conn.execute("BEGIN IMMEDIATE")
    try:
        if spec.kind == "sql":
            sql_text = spec.path.read_text(encoding="utf-8")
            for stmt in _split_sql_statements(sql_text):
                conn.execute(stmt)
        else:
            row_counts = _run_python_migration(spec, conn)

        conn.execute(
            "INSERT INTO schema_migrations (version, name, checksum, applied_at) "
            "VALUES (?, ?, ?, ?)",
            (spec.version, spec.name, spec.checksum, applied_at),
        )
        conn.execute("COMMIT")
    except Exception:
        conn.execute("ROLLBACK")
        raise
    return row_counts


def migrate_database(
    db_path: Path,
    db_kind: DbKind,
    *,
    migrations_dir: Path | None = None,
    clock: Clock | None = None,
    max_backups: int = 3,
) -> MigrationReport:
    """Verify checksums and apply any pending forward-only migrations to db_path."""
    specs = discover_migrations(db_kind, migrations_dir=migrations_dir)
    active_clock = clock if clock is not None else get_settle_clock()
    report = MigrationReport(db_kind=db_kind, db_path=db_path)

    # Read-only fast path: if DB exists and is already at latest version with valid checksums,
    # return without opening a write transaction (keeps GET endpoints strictly read-only).
    existed_with_data = db_path.exists() and db_path.stat().st_size > 0
    if existed_with_data:
        ro_conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=30.0)
        try:
            tables = _user_tables(ro_conn)
            if "schema_migrations" in tables:
                applied = _read_applied_migrations(ro_conn)
                pending = _validate_applied_against_specs(applied, specs, db_path)
                if not pending:
                    return report
        finally:
            ro_conn.close()

    db_path.parent.mkdir(parents=True, exist_ok=True)
    # Inspect existing state before mutating so we can verify legacy schema and take a backup.
    needs_stamp = False
    if existed_with_data:
        check_conn = sqlite3.connect(f"file:{db_path}?mode=ro", uri=True, timeout=30.0)
        try:
            tables = _user_tables(check_conn)
            if tables and "schema_migrations" not in tables:
                _verify_legacy_baseline_schema(check_conn, db_kind, db_path)
                needs_stamp = True
        finally:
            check_conn.close()

        # Take an online backup before any schema modification or stamping on an existing DB.
        report.backup_path = _create_migration_backup(
            db_path,
            clock=active_clock,
            max_backups=max_backups,
        )

    conn = sqlite3.connect(str(db_path), timeout=30.0, isolation_level=None)
    try:
        conn.execute("BEGIN IMMEDIATE")
        try:
            conn.execute(SCHEMA_MIGRATIONS_DDL)
            if needs_stamp:
                baseline = specs[0]
                conn.execute(
                    "INSERT INTO schema_migrations (version, name, checksum, applied_at) "
                    "VALUES (?, ?, ?, ?)",
                    (
                        baseline.version,
                        baseline.name,
                        baseline.checksum,
                        active_clock.now_utc_iso(),
                    ),
                )
                report.stamped_baseline = True
            conn.execute("COMMIT")
        except Exception:
            conn.execute("ROLLBACK")
            raise

        applied = _read_applied_migrations(conn)
        pending = _validate_applied_against_specs(applied, specs, db_path)
        for spec in pending:
            counts = _apply_one_migration(conn, spec, active_clock.now_utc_iso())
            report.applied_versions.append(spec.version)
            if counts:
                report.row_counts[spec.version] = counts
    finally:
        conn.close()

    return report
