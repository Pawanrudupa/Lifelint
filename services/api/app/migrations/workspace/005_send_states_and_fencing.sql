-- 005 expanded send states, workspace lease fence, and idempotency tombstones.

CREATE TABLE sends_new (
    id TEXT PRIMARY KEY,
    draft_id TEXT,
    scheduled_at TEXT,
    due_at TEXT,
    state TEXT CHECK(state IN ('scheduled', 'sending', 'sent', 'cancelled', 'expired', 'uncertain')),
    claimed_at TEXT,
    claimed_by TEXT,
    finalized_at TEXT,
    last_error TEXT
);

INSERT INTO sends_new (id, draft_id, scheduled_at, due_at, state, claimed_at, claimed_by, finalized_at, last_error)
SELECT id, draft_id, scheduled_at, due_at, state, NULL, NULL, NULL, NULL FROM sends;

DROP TABLE sends;
ALTER TABLE sends_new RENAME TO sends;

CREATE TABLE IF NOT EXISTS workspace_fence (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    min_epoch INTEGER NOT NULL DEFAULT 0
);

INSERT OR IGNORE INTO workspace_fence (id, min_epoch) VALUES (1, 0);

ALTER TABLE idempotency ADD COLUMN status TEXT NOT NULL DEFAULT 'committed' CHECK(status IN ('committed', 'aborted'));
