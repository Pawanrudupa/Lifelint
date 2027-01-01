-- 005 crash-safety write-ahead journal, fenced executor leases, and patch recovery columns.
-- Note: audit_log is NEVER modified or rewritten by any migration.

CREATE TABLE IF NOT EXISTS merge_journal (
    id TEXT PRIMARY KEY,
    patch_id TEXT NOT NULL,
    operation TEXT NOT NULL CHECK(operation IN ('merge', 'compensate')),
    action_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    tool TEXT NOT NULL,
    idempotency_key TEXT NOT NULL UNIQUE,
    args_hash TEXT NOT NULL,
    lease_epoch INTEGER NOT NULL,
    state TEXT NOT NULL CHECK(state IN ('intent', 'applied', 'compensated', 'aborted', 'failed', 'uncertain')),
    result_json TEXT,
    compensation_json TEXT,
    error TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_merge_journal_patch_op_seq
    ON merge_journal (patch_id, operation, seq);

CREATE TABLE IF NOT EXISTS executor_locks (
    lock_key TEXT PRIMARY KEY,
    owner_id TEXT NOT NULL,
    pid INTEGER NOT NULL,
    epoch INTEGER NOT NULL,
    active INTEGER NOT NULL DEFAULT 0 CHECK(active IN (0, 1)),
    acquired_at TEXT NOT NULL,
    heartbeat_at TEXT NOT NULL,
    expires_at TEXT NOT NULL
);

ALTER TABLE patches ADD COLUMN interrupted_reason TEXT;
ALTER TABLE patches ADD COLUMN lease_epoch INTEGER;
ALTER TABLE patches ADD COLUMN locked_entity_ids TEXT;
