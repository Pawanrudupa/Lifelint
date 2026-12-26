-- 001 baseline workspace.db schema (idempotent)

CREATE TABLE IF NOT EXISTS messages (
    id TEXT PRIMARY KEY,
    thread_id TEXT,
    direction TEXT CHECK(direction IN ('in', 'out')),
    from_addr TEXT,
    to_addrs TEXT,
    subject TEXT,
    body TEXT,
    sent_at TEXT
);

CREATE TABLE IF NOT EXISTS events (
    id TEXT PRIMARY KEY,
    title TEXT,
    start TEXT,
    "end" TEXT,
    location TEXT,
    attendees TEXT,
    movable INTEGER DEFAULT 0,
    kind TEXT,
    created_by TEXT DEFAULT 'seed',
    linked_fact_id TEXT
);

CREATE TABLE IF NOT EXISTS drafts (
    id TEXT PRIMARY KEY,
    to_person_id TEXT,
    subject TEXT,
    body TEXT,
    created_at TEXT
);

CREATE TABLE IF NOT EXISTS sends (
    id TEXT PRIMARY KEY,
    draft_id TEXT,
    due_at TEXT,
    state TEXT CHECK(state IN ('scheduled', 'sent', 'cancelled'))
);

CREATE TABLE IF NOT EXISTS idempotency (
    key TEXT PRIMARY KEY,
    result TEXT
);
