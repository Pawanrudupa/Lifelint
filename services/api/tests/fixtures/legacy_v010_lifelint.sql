CREATE TABLE IF NOT EXISTS people (
    id TEXT PRIMARY KEY,
    name TEXT,
    email TEXT UNIQUE,
    trusted INTEGER,
    trust_source TEXT
);

CREATE TABLE IF NOT EXISTS facts (
    id TEXT PRIMARY KEY,
    kind TEXT,
    owner TEXT,
    counterparty_id TEXT,
    text TEXT,
    due_at TEXT,
    effort_min INTEGER,
    event_ref TEXT,
    new_start TEXT,
    amount_inr INTEGER,
    source_message_id TEXT,
    source_quote TEXT,
    confidence REAL,
    scan_id TEXT
);

CREATE TABLE IF NOT EXISTS edges (
    id INTEGER PRIMARY KEY,
    src_type TEXT,
    src_id TEXT,
    dst_type TEXT,
    dst_id TEXT,
    rel TEXT,
    valid_from TEXT,
    valid_to TEXT,
    meta TEXT,
    scan_id TEXT
);

CREATE TABLE IF NOT EXISTS scans (
    id TEXT PRIMARY KEY,
    started_at TEXT,
    finished_at TEXT,
    graph_version INTEGER
);

CREATE TABLE IF NOT EXISTS violations (
    id TEXT PRIMARY KEY,
    invariant TEXT,
    severity TEXT,
    title TEXT,
    explanation TEXT,
    evidence TEXT,
    entity_ids TEXT,
    due_at TEXT,
    status TEXT,
    scan_id TEXT
);

CREATE TABLE IF NOT EXISTS patches (
    id TEXT PRIMARY KEY,
    violation_ids TEXT,
    title TEXT,
    summary TEXT,
    status TEXT,
    graph_version INTEGER,
    verification TEXT,
    created_at TEXT,
    merged_at TEXT,
    reverted_at TEXT
);

CREATE TABLE IF NOT EXISTS patch_actions (
    id TEXT PRIMARY KEY,
    patch_id TEXT,
    seq INTEGER,
    tool TEXT,
    args TEXT,
    risk TEXT,
    rationale TEXT,
    compensation TEXT,
    policy TEXT,
    status TEXT,
    result TEXT
);

CREATE TABLE IF NOT EXISTS audit_log (
    seq INTEGER PRIMARY KEY AUTOINCREMENT,
    ts TEXT,
    actor TEXT,
    event TEXT,
    payload TEXT,
    prev_hash TEXT,
    hash TEXT
);

CREATE TABLE IF NOT EXISTS graph_state (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    graph_version INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS settings (
    id INTEGER PRIMARY KEY CHECK(id = 1),
    settings_version INTEGER NOT NULL DEFAULT 1,
    payload TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

INSERT OR IGNORE INTO graph_state (id, graph_version) VALUES (1, 0);
