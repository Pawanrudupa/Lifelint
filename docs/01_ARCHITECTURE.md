# 01. Architecture

## Flow
```
Sandbox workspace (workspace.db: mail + calendar)
   ^ owned by two FastMCP servers: mail_server.py, calendar_server.py
   | (stdio MCP; MCP_TRANSPORT=inproc is a same-interface fallback)
McpGateway (the ONLY MCP client; reads open, writes only via executor)
   v read tools
Quarantined Extractor (LLM, NO tools, schema-validated JSON) -> facts (untrusted-derived)
   v
Graph builder -> nodes/edges + graph_version
   v
Invariant engine -> Violations
   v
Fixer (OR-Tools CP-SAT + structured drafter) -> candidate ChangeSet
   v
Shadow world: apply actions to an in-memory copy, re-lint -> verification
   v
PolicyGate (per action: allow | ask | deny) -> user review in UI
   v approve
SagaExecutor -> McpGateway write tools -> compensation stack, settle queue
   v
AuditLog (hash chain) -> UI (Loom, patch review, audit)
```

## Repo layout
```
lifelint/
  AGENTS.md  README.md  .env.example
  .agents/rules/  .agents/workflows/
  docs/  contracts/{types.ts,fixtures/}
  services/api/
    requirements.txt
    app/
      main.py config.py deps.py clock.py ids.py logging_config.py errors.py retry.py
      models.py                  # pydantic mirrors of contracts/types.ts
      db.py                      # sqlite helpers, snapshot/restore, delegates schema to migrations
      migrations/                # versioned forward-only SQL/Python migrations (workspace + lifelint)
      seed/ seed.py demo_week.json extraction_fixtures.json
      llm/ provider.py mock.py claude.py cache.py prompts.py
      mcp_servers/ mail_server.py calendar_server.py
      mcp_gateway.py             # stdio client + inproc fallback
      ingest/ extractor.py
      graph/ builder.py queries.py
      invariants/ base.py registry.py rules_*.py
      fixer/ solver.py drafts.py grouping.py shadow.py
      safety/ trust.py policy.py audit.py
      executor/ saga.py settle.py
      routes/ scan.py loom.py people.py patches.py audit.py evals.py events.py
    tests/
  apps/web/                      # Next.js app (see doc 04)
  evals/ run_evals.py naive_agent.py injection_suite.json extraction_set.json fault_injection_test.py
```

## Clocks and time
All application code reads time through the `Clock` protocol in `services/api/app/clock.py` (`SystemClock` and `FixedClock`), returning timezone-aware UTC datetimes. Direct wall-clock calls (`datetime.now`, `utcnow`, `date.today`, `time.time`) outside `clock.py` are forbidden by Ruff `DTZ` rules and an AST test guard.

`deps.py` provides two named clocks:
- **`system_clock`**: always real UTC time (`SystemClock`), used for settle windows, timeouts, migration timestamps/backups, and revert timestamps. Supports one test-only override env var: `LIFELINT_FIXED_UTC_NOW` (replaces `LIFELINT_SETTLE_NOW`).
- **`scenario_clock`**: in sandbox mode, a `FixedClock` pinned to `SANDBOX_NOW` (default `2026-12-01T09:00:00+05:30`, normalized to UTC; `DEMO_NOW` is accepted as a deprecated alias that logs a warning once). In live mode (`LIFELINT_MODE=live`), uses `SystemClock`.

| Audit events | Clock used |
|---|---|
| `seed.reset`, `scan.started`, `extractor.suspicious`, `extractor.rejected`, `violation.found`, `scan.finished`, `patches.planned`, `patches.replanned`, `patch.proposed`, `patch.verified`, `user.edit`, `user.approve`, `policy.allow`, `policy.ask`, `policy.deny` (including `/api/dev/attack`), `merge.started`, `merge.rejected`, `executor.start`, `executor.step`, `executor.fail` (merge), `executor.compensate` (merge rollback), `patch.merged`, `patch.failed`, `settings.changed` | `scenario_clock` |
| `settle.scheduled`, `settle.sent`, `settle.cancelled`, `settle.expired`, `settle.uncertain`, `recovery.started`, `recovery.interrupted`, `recovery.completed`, `recovery.failed`, `executor.compensate` (revert), `executor.fail` (revert), `patch.reverted` | `system_clock` |

## Database migrations
Schema and data changes live in `services/api/app/migrations/{workspace,lifelint}/` as numbered `.sql` or `.py` migrations tracked in a `schema_migrations(version, name, checksum, applied_at)` table per database:
- Forward-only, one SQLite transaction per migration, verified at startup by SHA-256 checksum (an edited applied migration or a database newer than code refuses to start).
- Before applying pending migrations to an existing database, the runner writes a consistent SQLite online backup (`<db>.pre-m<ver>-<ts>.bak`) and retains the last 3 backups.
- Existing pre-runner databases without `schema_migrations` are stamped `001` only after their tables and columns match the expected baseline schema.
- `audit_log` rows and payloads are never rewritten by migrations so the SHA-256 hash chain stays intact.
- Migration `005` adds crash-safety schema: in `lifelint.db`, `merge_journal`, monotonic-epoch `executor_locks`, and `patches.{interrupted_reason, lease_epoch, locked_entity_ids}`; in `workspace.db`, extended `sends` states (`scheduled|sending|sent|cancelled|expired|uncertain`) with `claimed_at`, `claimed_by`, `finalized_at`, `last_error`, plus `workspace_fence` and `idempotency.status` (`committed|aborted`).

## Observability, IDs, and retries
- **Structured logging (`logging_config.py`)**: standard-library JSON formatter (`LOG_FORMAT=json` default; `text` for local development) and `LOG_LEVEL` (default `INFO`). Every line includes UTC `ts`, `level`, `logger`, `event`, `request_id`, `route`, `status`, `duration_ms`, and `context`.
- **Mandatory redaction**: `RedactionFilter` runs on every log record and exception traceback, scrubbing email addresses, bearer/API tokens, `Authorization`/`Cookie`/`Set-Cookie` headers, long digit runs (cards/phones), OTP codes, and sensitive field names (`body`, `subject`, `text`, `quote`, `content`, `token`, `secret`, `password`), plus truncating long strings (preserving exception tails).
- **Request ID middleware (`RequestContextMiddleware`)**: accepts an incoming `X-Request-ID` header if it is a valid ULID or UUID, otherwise generates a ULID; echoes `X-Request-ID` on every response (exposed via CORS), binds it to logs via `ContextVar`, includes `requestId` in every error body, and emits one query-string-free access log (`event="http.request"`) per request.
- **ID rule (`ids.py`)**: human-readable/deterministic sandbox IDs (`p_001`, `v_001`, `scan_001`, `d_*`, `s_*`, `ev_*`, `f_*`) remain unchanged for UI, fixture, and audit-chain compatibility. Monotonic Crockford Base32 **ULIDs** (`new_ulid(clock=...)`) are used for `X-Request-ID` and all new internal records (background jobs, sync runs, LLM call logs, crash-recovery journal entries).
- **Retry helper (`retry.py`)**: exponential backoff with full jitter, `max_elapsed_s`, retryable-exception predicate, and injected `clock`/`sleeper` (tests never sleep). Documented for safe/idempotent operations only; currently applied to SQLite short writes (`PRAGMA busy_timeout = 5000` + lock retry via `db.run_sqlite_write`) and ready for Google API calls in F7.

## Dependencies (ask before adding others)
- API: fastapi, uvicorn[standard], pydantic>=2, python-dateutil, ortools, mcp (official Python SDK, FastMCP), anthropic, httpx, pytest, pytest-asyncio, ruff.
- Web: next (App Router), react, typescript, tailwindcss, gsap (+ ScrollTrigger), lenis, zustand, clsx. No 3D library.
- Fonts via next/font: Young Serif (display), Schibsted Grotesk (body), Spline Sans Mono (labels/data).

## MCP servers (sandbox workspace, real MCP tool surface)
mail_server tools:
- `mail_list_messages(since_iso, limit)` read
- `mail_get_message(id)` read
- `mail_create_draft(to_person_id, subject, body)` draft; compensation `mail_delete_draft(draft_id)`
- `mail_schedule_send(draft_id, delay_seconds)` irreversible; compensation `mail_cancel_send(send_id)` valid only inside the settle window
- `mail_delete_draft(draft_id)`, `mail_cancel_send(send_id)`
calendar_server tools:
- `calendar_list_events(start_iso, end_iso)` read
- `calendar_create_event(title, start, end, kind, location?, linked_fact_id?)` reversible; compensation `calendar_delete_event`
- `calendar_move_event(event_id, start, end)` reversible; compensation `calendar_move_event` back to previous times
- `calendar_create_reminder(title, at, linked_fact_id?)` reversible; compensation `calendar_delete_event`
- `calendar_delete_event(event_id)`
All write tools take an `idempotency_key`. Tool descriptions are static strings in code (no dynamic descriptions: avoids tool-poisoning surface). Real Gmail/Calendar adapters can later replace the servers with no change above the gateway.

## LLM provider
`LLM_MODE` selects behaviour:
- `mock`: deterministic fixtures (`extraction_fixtures.json`, templated drafts). Default. Works offline.
- `record`: call the API and cache each response by SHA-256 of (model, prompt, schema).
- `replay`: serve from cache only (for deterministic offline runs and CI).
- `live`: call the API.
Roles: **extractor** (model `LLM_MODEL_EXTRACTOR`, no tools, JSON-schema output) and **drafter** (model `LLM_MODEL_DRAFTER`, receives structured facts only, never raw message bodies). Reproducibility comes from schema validation, the response cache (`record` and `replay`), and deterministic code (the solver and invariant rules).

## API (all JSON; shapes in contracts/types.ts)
- `POST /api/seed/reset` -> `{ok, now}` (`SeedResetResponse`). Restores sandbox workspace and clears lifelint.db.
- `POST /api/scan` -> `{scanId, graphVersion, factsCount, suspiciousCount, violations: Violation[], score, scoreIsStub}` (`ScanResponse`; `scoreIsStub` is currently `false` and scheduled for cleanup in E7 if unused)
- `GET /api/events` (SSE) -> fixed `ScanEvent` replay (`ingest`, `extract`, `graph`, `lint`, `done`) built from stored counts, closing immediately; it does not report live progress. Used by the landing inspection preview, while the app UI paces its step labels from it and takes all counts from the scan response.
- `GET /api/loom?from=&to=` -> `LoomResponse`
- `GET /api/people` -> `TrustedPeopleResponse` (`{people: Record<string, string>}`; read-only map from trusted `person_id` to display name, excluding untrusted contacts and omitting email addresses)
- `GET /api/violations` -> `Violation[]`
- `POST /api/patches` body `{violationIds}` -> `ChangeSet` (verified, status proposed)
- `POST /api/patches/send` body `SendPatchCreateRequest` (`{draftId}`) -> `ChangeSet` (creates a proposed `mail_schedule_send` patch for an existing draft with a trusted recipient; rejects missing draft `404`, untrusted recipient `403`, or already scheduled/sent draft `409`)
- `POST /api/patches/plan` body `{violationIds?}` -> `ChangeSet[]` (plans and cumulatively shadow-verifies all open violations if none given)
- `POST /api/patches/replan` body `{violationIds?}` -> `ChangeSet[]` (marks stale `proposed` patches as `superseded`, re-plans currently open violations on the live world continuing from its score, and audits `patches.replanned`)
- `GET /api/patches` -> `ChangeSet[]`
- `GET /api/patches/{id}` -> `ChangeSet`
- `GET /api/patches/{id}/preview` -> `PatchPreviewResponse` (read-only before/after week projection evaluated independently against a shadow copy of the current world)
- `POST /api/patches/{id}/preview` body `PatchEditRequest` (`{edits}`) -> `PatchPreviewResponse` (validates per-tool editable fields, marks edited arguments `TRUSTED_USER`, re-runs PolicyGate and independent shadow-world verification; read-only, rejects disallowed/invalid edits with `422`)
- `GET /api/patches/{id}/settle` -> `SettleSendStatus[]` (`{sendId, draftId, state, scheduledAt, dueAt, serverNow, remainingSeconds, windowSeconds, simulated}`; finalizes any due sends on read using the UTC settle `Clock`)
- `POST /api/patches/{id}/merge` body `{approvedActionIds, edits?}` -> `{status, actions, audit}` (`MergePatchResponse`). Validates `edits` (`422`), re-checks PolicyGate (`403`), re-verifies on a fresh shadow world (`409` if new violations introduced or target snags unresolved), requires explicit approval for `ask` actions (`400`), and guards against stale `graphVersion` or double/superseded merge (`409`).
- `POST /api/patches/{id}/revert` -> `{status}` (`RevertPatchResponse`; cancels any active settle-window send and reverts compensations, or rejects with `409` if state is invalid or `SETTLE_ALREADY_SENT` (`409`) after the settle window expires)
- `GET /api/audit?actor=` -> `{entries: AuditEntry[], chainValid: boolean, firstBrokenSeq: number | null}` (`AuditListResponse`, reverse-chronological; optional `actor` filter, whole-chain validity)
- `POST /api/dev/attack` -> `{decision, reason, audit}` (`DevAttackResponse`; prepared exfiltration probe evaluated through PolicyGate, denied and audited)
- `GET /api/score` -> `{score, open: {high, medium, low}}`
- `GET /api/settings` -> `UserSettingsResponse` (read-only typed settings: `timezone`, `workingHours` per weekday, `horizonDays`, `mailLookbackDays`, `rules` toggles, `thresholds`, `settingsVersion`, `sandboxTimezone`)
- `PUT /api/settings` body `UserSettingsPatch` -> `UserSettingsUpdateResponse` (partial update; rejects unknown keys or invalid bounds with `422` and per-field `fieldErrors`; records `settings.changed` audit entry; bumps `graphVersion` and marks proposed patches `superseded` whenever timezone, working hours, horizon, rule toggles, or thresholds change)
- `POST /api/settings/reset` -> `UserSettingsUpdateResponse` (restores defaults, audits `settings.changed`, and supersedes proposed patches if rules/planning values changed)
- `GET /api/evals/latest` -> eval summary for the proof section (`EvalSummary`; planned in Phase J, currently returns 404)
- Errors: uniform `{error: {code, message, requestId, fieldErrors?}}` envelope plus `X-Request-ID` response header; never stack traces or raw exception text. The web client maps errors by `code` first and HTTP status second, surfacing `requestId` only inside the collapsed Developer details panel when `NEXT_PUBLIC_DEV_TOOLS=1`.

| Code | HTTP status | Meaning |
|---|---|---|
| `VALIDATION_ERROR` | 422 | Invalid request body, edit fields, or settings bounds (`fieldErrors` included for settings) |
| `NOT_FOUND` | 404 | Requested fix, draft, or resource does not exist |
| `STALE_PLAN` | 409 | Fix is superseded, already merged, or based on an outdated `graphVersion` |
| `EDIT_CONFLICT` | 409 | Edited fix introduces new schedule problems or fails to resolve its target snags |
| `CONFLICT` | 409 | Conflicting resource state (e.g. draft already scheduled/sent or revert blocked) |
| `SANDBOX_EMPTY` | 409 | Scan requested against an empty sandbox before loading the sample week |
| `SETTLE_ALREADY_SENT` | 409 | Settle window closed; outgoing mail can no longer be cancelled |
| `EXECUTOR_BUSY` | 409 | Another merge, undo, or recovery holds a live lease (also blocks sandbox reset) |
| `NEEDS_ATTENTION_LOCK` | 409 | Target entities are locked by a patch whose undo failed (`needs_attention`) |
| `SEND_IN_PROGRESS` | 409 | Outgoing message is currently being sent; undo is locked |
| `SEND_UNCERTAIN` | 409 | Send outcome could not be confirmed; undo is locked until checked manually |
| `POLICY_DENIED` | 403 | Action blocked by PolicyGate safety rules |
| `APPROVAL_REQUIRED` | 400 | Explicit user approval missing for an `ask` action |
| `SCAN_REQUIRED` | 400 | Planning or previewing attempted before running a scan |
| `BAD_REQUEST` | 400 | Invalid selection or empty required list |
| `RATE_LIMITED` | 429 | Upstream or API rate limit reached |
| `UPSTREAM_UNAVAILABLE` | 503 | Downstream provider temporarily unavailable |
| `INTERNAL_ERROR` | 500 | Unhandled server error (generic message + `requestId`; redacted detail logged) |

## Key sequences
**Scan:** reset-safe read via gateway -> extractor (per message, parallel, schema validated) -> upsert people/facts -> build graph (increment `graph_version`) -> run invariants -> persist violations -> emit SSE events.
**Patch:** pick violations -> fixer groups (max 5 actions per patch) -> CP-SAT solve -> shadow-world verify -> policy dry-run on every action -> persist as `proposed`.
**Merge:** re-check graph_version -> human approval for each `ask` action -> executor runs actions in order, pushing compensations -> settle queue for irreversible -> audit every step -> status `merged`.
**Revert:** run compensations in reverse order (idempotent) -> status `reverted` -> audit.
