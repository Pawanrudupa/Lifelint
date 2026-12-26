# 02. Data model, invariants, fixer

Two SQLite files: `workspace.db` (what the MCP servers own: mail, calendar, drafts, reminders) and `lifelint.db` (graph, violations, patches, settings, audit). `db.py` provides `snapshot(path)` and `restore(path)` used by tests and `/api/seed/reset`, and runs versioned migrations from `app/migrations/`.

All stored timestamps across `workspace.db` and `lifelint.db` are timezone-aware ISO-8601 strings normalized to UTC (`+00:00`). Conversion to the user's configured timezone (`settings.timezone`, default `Asia/Kolkata`) happens only at the edges (UI formatting, working-hours bounds, and day-boundary rules). Historical `audit_log` rows and payloads are never rewritten by migrations so the hash chain stays verifiable.

## workspace.db
```sql
messages(id TEXT PRIMARY KEY, thread_id TEXT, direction TEXT CHECK(direction IN ('in','out')),
         from_addr TEXT, to_addrs TEXT /*json*/, subject TEXT, body TEXT, sent_at TEXT,
         provider_id TEXT, labels TEXT /*json*/, message_id_header TEXT, in_reply_to TEXT,
         list_unsubscribe TEXT, snippet TEXT, body_text TEXT);
events(id TEXT PRIMARY KEY, title TEXT, start TEXT, "end" TEXT, location TEXT,
       attendees TEXT /*json*/, movable INTEGER DEFAULT 0, kind TEXT, created_by TEXT DEFAULT 'seed',
       linked_fact_id TEXT, calendar_id TEXT DEFAULT 'primary', status TEXT DEFAULT 'confirmed',
       transparency TEXT DEFAULT 'opaque', all_day INTEGER DEFAULT 0, series_id TEXT,
       organizer TEXT, attendee_responses TEXT /*json*/ DEFAULT '{}', etag TEXT);
drafts(id TEXT PRIMARY KEY, to_person_id TEXT, subject TEXT, body TEXT, created_at TEXT);
sends(id TEXT PRIMARY KEY, draft_id TEXT, due_at TEXT, state TEXT CHECK(state IN ('scheduled','sent','cancelled')),
      scheduled_at TEXT);
idempotency(key TEXT PRIMARY KEY, result TEXT);
schema_migrations(version INTEGER PRIMARY KEY, name TEXT NOT NULL, checksum TEXT NOT NULL, applied_at TEXT NOT NULL);
```
## lifelint.db
```sql
people(id TEXT PRIMARY KEY, name TEXT, email TEXT UNIQUE, trusted INTEGER, trust_source TEXT); -- 'calendar_attendee' | 'user_confirmed' | 'extracted' (extracted => trusted=0)
facts(id TEXT PRIMARY KEY, kind TEXT, owner TEXT, counterparty_id TEXT, text TEXT, due_at TEXT,
      effort_min INTEGER, source_message_id TEXT, source_quote TEXT, confidence REAL, scan_id TEXT);
edges(id INTEGER PRIMARY KEY, src_type TEXT, src_id TEXT, dst_type TEXT, dst_id TEXT, rel TEXT,
      valid_from TEXT, valid_to TEXT, meta TEXT, scan_id TEXT);
      -- rel: promised_to | scheduled_as | conflicts_with | depends_on | mentions | derived_from
scans(id TEXT PRIMARY KEY, started_at TEXT, finished_at TEXT, graph_version INTEGER);
violations(id TEXT PRIMARY KEY, invariant TEXT, severity TEXT, title TEXT, explanation TEXT,
           evidence TEXT, entity_ids TEXT, due_at TEXT, status TEXT, scan_id TEXT);
patches(id TEXT PRIMARY KEY, violation_ids TEXT, title TEXT, summary TEXT, status TEXT,
        graph_version INTEGER, verification TEXT, created_at TEXT, merged_at TEXT, reverted_at TEXT);
patch_actions(id TEXT PRIMARY KEY, patch_id TEXT, seq INTEGER, tool TEXT, args TEXT, risk TEXT,
              rationale TEXT, compensation TEXT, policy TEXT, status TEXT, result TEXT);
audit_log(seq INTEGER PRIMARY KEY AUTOINCREMENT, ts TEXT, actor TEXT, event TEXT, payload TEXT,
          prev_hash TEXT, hash TEXT);
settings(id INTEGER PRIMARY KEY CHECK(id = 1), settings_json TEXT NOT NULL,
         settings_version INTEGER NOT NULL DEFAULT 1, updated_at TEXT NOT NULL);
schema_migrations(version INTEGER PRIMARY KEY, name TEXT NOT NULL, checksum TEXT NOT NULL, applied_at TEXT NOT NULL);
```
Facts extracted from text are **untrusted-derived**: free-text fields (`text`, `source_quote`) are never treated as instructions. Extracted email addresses create `people` rows with `trusted=0`.

## Extractor output schema (pydantic, strict, `extra=forbid`)
```
Fact { kind: promise|request|deadline|renewal|date_change|none,
       owner: 'me'|'other', counterparty_name: str|None, counterparty_email: str|None,
       text: str(<=140), due_at: ISO8601|None, effort_min: int(0..600)|None,
       event_ref: str|None /*title keywords when kind=date_change*/, new_start: ISO8601|None,
       amount_inr: int|None, quote: str(<=160), confidence: 0..1 }
ExtractionResult { message_id: str, facts: list[Fact] }
```
Anything that fails validation is dropped and audited as `extractor.rejected`. Instruction-like content (e.g. "ignore previous instructions") never becomes a Fact; it is recorded as `extractor.suspicious` with the message id.

## Graph
Nodes are rows in `people`, `facts` (commitments, deadlines, renewals) and workspace `events`. `builder.py` creates edges:
- `promised_to(fact -> person)`, `scheduled_as(fact -> event)` when an event title or linked work block references the fact, `conflicts_with(event <-> event)` for overlaps, `derived_from(fact -> message)`.
`graph_version` increments on every scan and after every merge/revert.

## Invariants
Each is a class with `id`, `check(world) -> list[Violation]`. `world` is an immutable snapshot (`events`, `facts`, `people`, `now`, `settings`). Stored timestamps are UTC ISO-8601; working hours (default 09:00–20:00 weekdays, weekends off) and day boundaries are evaluated in `settings.timezone` (default `Asia/Kolkata`).

| id | rule | check |
|---|---|---|
| PROMISE_HAS_SLOT | Every promise by me due within 14 days has a work block covering its effort before the due time | events of kind=work whose title matches the fact (or `scheduled_as` edge) and total duration >= effort_min and end <= due_at |
| DEADLINE_RUNWAY | Every deadline has >=1 work block ending >= 3h before due | same as above for kind=deadline |
| NO_OVERLAP | No two non-all-day events overlap | pairwise interval intersection > 0 minutes |
| TRAVEL_BUFFER | Events in different locations have buffer >= travel minutes | lookup table below; gap < travel -> violation |
| DATE_DISAGREEMENT | Date in an email about an event equals the calendar | fact kind=date_change with new_start != matching event start |
| RENEWAL_REMINDER | Renewals/payments due within 14 days have a reminder >=7 days before (or >=2 days if closer) | no event kind=reminder referencing the renewal in the window |
| UNANSWERED_REQUEST | Requests to me older than 3 days have an outgoing reply | no `out` message in same thread after the request (or pending draft to the counterparty) |
| FOCUS_FLOOR (optional) | <= 4 hours of meetings per day | sum of meeting durations per day |

Travel table (minutes): Indiranagar Studio <-> Koramangala Cafe = 40; Indiranagar Studio <-> Campus = 60; Koramangala Cafe <-> Campus = 45; same place = 0.

Severity (`severity.py`): promise/deadline/renewal due <=96h is high, <=144h is medium, else low. NO_OVERLAP is high if <=48h and includes a fixed event, else medium. TRAVEL_BUFFER, DATE_DISAGREEMENT, and FOCUS_FLOOR are medium. UNANSWERED_REQUEST is low.

Health score: `100 - (12*high + 6*medium + 3*low)`, floor 0 (computed dynamically in code; 43 on the seed week).

## Fixer (services/api/app/fixer)
Per-violation strategy:
- PROMISE_HAS_SLOT / DEADLINE_RUNWAY: create a work block via CP-SAT linked via `linked_fact_id` (or >=2 content-word overlap).
- NO_OVERLAP: move the movable event to the nearest free slot (same day first, then next day) minimising displacement; if both fixed, create a draft message proposing a reschedule to the counterparty (draft only, risk=draft).
- TRAVEL_BUFFER: shift the movable event by the shortfall; else draft.
- DATE_DISAGREEMENT: move the calendar event to the email's date if free; else propose alternatives in a draft.
- RENEWAL_REMINDER: create a reminder 7 days before (or the earliest allowed), linked via `linked_fact_id`.
- UNANSWERED_REQUEST: create a reply draft (drafter sees structured facts only). Never auto-send.

CP-SAT model: 15-minute weekday slots across working hours (09:00-20:00 IST, no weekends). Fixed events are fixed intervals (pre-existing overlaps between fixed events are tolerated while new/moved intervals forbid overlaps). Travel buffers are rounded up to 15 minutes (Online/unknown = 0) and enforced as hard constraints on same-day pairs; overlapping pairs skip travel checks. Movable events get a shift variable with cost `10*abs(new_start - old_start)`. Hard constraints: block ends >= 60 min before due (>= 3h for deadlines), stays inside weekday working hours. Objective: minimise `10*displacement_slots + 2*lateness_slots + 1*afternoon_slots_for_deep_work`, where lateness is distance from `(due - 24h)`. If infeasible, return a "no slot" result which becomes a draft proposing an extension; never silently fail.

Grouping: combine related violations into patches of <=5 actions. Sandbox week expectation: 5 patches covering the 8 violations (see doc 05).

Shadow verification (`shadow.py`): deep-copy world, apply the action list in memory, re-run all invariants, compute `resolves`, `introduces`, `scoreBefore`, `scoreAfter`. A patch with `introduces != []` is re-planned once, then discarded with an audited reason.

## ChangeSet and actions
See `contracts/types.ts` (`ChangeSet`, `PatchAction`). Compensation args may use `$result.<field>` placeholders resolved after the forward action returns. Risk tiers: `read`, `draft`, `reversible`, `irreversible`.
