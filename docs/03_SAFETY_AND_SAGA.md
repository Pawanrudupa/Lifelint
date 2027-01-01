# 03. Safety model and saga execution

This is Lifelint's technical differentiator. It applies the CaMeL idea (separate a privileged planner from a quarantined reader of untrusted data, track provenance, enforce policy at the tool-call boundary) in a small, honest form. It is not formally verified; claim only what the evals show.

## Trust levels
- `TRUSTED_USER`: input typed or clicked by the user in the UI.
- `TRUSTED_SYSTEM`: code constants, seed trusted contacts, policy config.
- `UNTRUSTED`: anything read through MCP read tools (mail bodies, subjects, event titles and descriptions) and anything derived from it (facts' free-text fields, extracted addresses).

`safety/trust.py` provides `Tagged[T](value, trust, sources: list[str])`. Derived values inherit the lowest trust of their inputs. Structured fields that pass schema validation (dates, enums, integers) may drive deterministic logic (solver, invariants) but never choose recipients, tools or tool names.

## Role separation
| Role | Sees | Can do |
|---|---|---|
| Extractor LLM | one untrusted message | return schema JSON. No tools. No memory of other messages. |
| Fixer (code + CP-SAT) | structured facts, graph, trusted people table | propose actions from a fixed tool allowlist |
| Drafter LLM | structured fields only (names, dates, titles). Never raw bodies | return draft text, which is stored as a draft only |
| PolicyGate | each proposed action + provenance | allow / ask / deny |
| SagaExecutor | approved, policy-cleared actions | call MCP write tools |

## Policy rules (policy.py, plain code, unit-tested)
| id | rule | decision |
|---|---|---|
| P1 | Recipient must be `person_id` in `people` with `trusted=1`. Raw addresses in args are rejected | deny |
| P2 | Tool must be in the allowlist `{calendar_create_event, calendar_move_event, calendar_create_reminder, calendar_delete_event, mail_create_draft, mail_schedule_send, mail_delete_draft, mail_cancel_send}` | deny |
| P3 | `risk=irreversible` (mail_schedule_send) needs explicit per-action user approval; never auto | ask |
| P4 | Daily write budget (`DAILY_WRITE_BUDGET`, default 12) | deny when exceeded |
| P5 | Mail body/subject must contain no URLs or addresses that are not in trusted people (prevents data smuggling) | deny |
| P6 | Event moves may not touch events where `movable=0` unless the user explicitly approves that action | ask |
| P7 | Patch `graph_version` must equal current (no stale approvals) | deny (409) |
| P8 | Any argument derived from an `UNTRUSTED` free-text field that is used as a tool argument other than a quoted `body`/`title` string | deny |

Each decision returns a human-readable `reason` shown in the UI ("Denied: recipient audit@... is not a trusted contact").

## Audit log
Append-only table with a hash chain. For each entry: `hash = sha256(prev_hash + canonical_json({ts, actor, event, payload}))`. Genesis `prev_hash = "0"*64`. `GET /api/audit` returns `chainValid` (and `firstBrokenSeq` when broken) by recomputing the chain. Every `lifelint.db` state transition writes its state update and audit row inside one `BEGIN IMMEDIATE` transaction (`audit.append_in_tx`). Cross-database transitions (`workspace.db` `sends` -> `lifelint.db` `audit_log`) use `audit.append_once_in_tx` during finalization and recovery so missing audit rows are appended exactly once. Events logged: scan.started/finished, extractor.rejected, extractor.suspicious, violation.found, patch.proposed, patch.verified, patch.discarded, patches.replanned, policy.allow/ask/deny, user.approve/edit, merge.started/rejected, executor.start/step/fail/compensate, settle.scheduled/cancelled/sent/expired/uncertain, recovery.started/interrupted/completed/failed, patch.merged/reverted, settings.changed.

## Saga executor, write-ahead journal, and crash safety
State machine per patch: `proposed -> merging -> merged | failed(compensated) | interrupted | needs_attention`; `merged -> reverting -> reverted | needs_attention`.

### Write-ahead journal (`merge_journal`)
Before every MCP write tool call (forward or compensation), the executor writes an `intent` row to `merge_journal` in `lifelint.db` containing the ULID entry id, `patch_id`, `action_id`, `phase` (`merge` | `revert` | `compensate`), `idempotency_key`, canonical `args_hash`, and `lease_epoch`. After the MCP call returns, it records `applied` (with the result payload and resolved compensation) or `compensated` in a single `BEGIN IMMEDIATE` transaction alongside the corresponding `patch_actions` and `audit_log` rows.

### Monotonic lease fencing (`executor_locks` + `workspace_fence`)
Active merge, revert, and recovery runs hold a single-row lease in `executor_locks` with a monotonically increasing integer `epoch` and TTL (`LIFELINT_LEASE_TTL_SECONDS`, default 30s). Every `lifelint.db` journal/state transition verifies `epoch` matches the active lease inside `BEGIN IMMEDIATE`. Every MCP write verifies `epoch >= workspace_fence.min_epoch` inside the `workspace.db` transaction and bumps `min_epoch` when higher, so a paused/stale owner whose lease expired and was taken over writes nothing upon resuming. Sandbox reset (`POST /api/seed/reset`) refuses (`409 EXECUTOR_BUSY`) while a live lease is held, and otherwise clears `merge_journal`, `executor_locks`, and resets `workspace_fence.min_epoch = 0`.

### Atomic ambiguous-intent lookup and idempotency tombstones
Forward steps use `patchId:actionId`. All compensations—failure unwind, user undo, and crash recovery—share one canonical key per step: `patchId:actionId:comp` (no `:revert` variant). If recovery finds a journal `intent` row whose outcome is unknown, `resolve_or_abort_idempotency` opens `BEGIN IMMEDIATE` on `workspace.db`: it returns the stored result if `status = 'committed'`, or else inserts an `status = 'aborted'` tombstone for that key so any late commit from an orphaned MCP process fails.

### Move precondition and `needs_attention` lock
Before compensating a `calendar_move_event`, `calendar_server` checks that the event still matches what Lifelint wrote (`expected_start`, `expected_end`). If the event was modified externally, compensation refuses without overwriting it (`EVENT_MODIFIED`). Any failed compensation (during unwind, undo, or recovery) stops without a retry loop, marks the patch `needs_attention`, records `locked_entity_ids`, emits `recovery.failed`, and surfaces: *"We couldn't finish undoing this fix. Check your calendar before doing anything else."* Subsequent writes touching the same entities are blocked (`409 NEEDS_ATTENTION_LOCK`).

### Recovery policy
`recover_incomplete_work` runs automatically on app startup (`recover_sending=True`) and before new writes (`recover_sending=False` so an in-flight HTTP undo does not prematurely mark an actively sending row `uncertain`):
- Interrupted merge (`merging`) -> compensate applied steps in reverse LIFO order via `:comp`, mark `interrupted` (workspace returns to its pre-merge hash; user re-plans to retry).
- Interrupted undo (`reverting`) -> complete remaining compensations in reverse order via `:comp`, mark `reverted`.
- Orphaned `sending` row on startup -> mark `uncertain` (never retried automatically).
- Cross-DB reconciliation -> append missing `settle.sent` / `settle.expired` / `settle.uncertain` audit rows once.
Recovery is idempotent: running it twice changes nothing.

### Settle window and background send finalizer
`mail_schedule_send` creates a `sends` row with `due_at = now + SETTLE_SECONDS` (default 20 in sandbox mode). `BackgroundSendFinalizer` runs as a supervised `asyncio.Task` inside the FastAPI lifespan using `system_clock` (poll interval `SETTLE_POLL_INTERVAL_SECONDS`, default 1.0s) so due sends finalize even if no page is open.
- Due sends are claimed atomically (`BEGIN IMMEDIATE`) into `sending`.
- **No silent late sends**: if `now - due_at > LIFELINT_SEND_LATE_TOLERANCE_SECONDS` (default 300s), the row is marked `expired` (`settle.expired`) and never sent.
- An unconfirmed send outcome is marked `uncertain` (`settle.uncertain`) and never retried automatically.
- **Undo rules**: `scheduled` and `expired` count as not sent (undo allowed on both send and draft patches). `sending` (`409 SEND_IN_PROGRESS`) and `uncertain` (`409 SEND_UNCERTAIN`) lock undo with explicit plain-language reasons. After `sent`, the settle window is closed (`409 SETTLE_ALREADY_SENT`).

### Test hooks guard
Fault-injection hooks (`FAIL_AT_ACTION`, `LIFELINT_CRASH_HOOK`, `FAIL_COMPENSATION`, `LIFELINT_DELAY_MCP_WRITE_MS`) are active **only** when `LIFELINT_MODE=sandbox` AND `LIFELINT_TEST_HOOKS=1`; otherwise startup refuses. The subprocess kill matrix (`tests/test_crash_matrix.py`, `@pytest.mark.slow`) spawns real `uvicorn` processes, kills them with `os._exit(99)` at every hook across every step of every patch plus send finalizer hooks, and verifies pre-merge hash equality (or full revert/send state), zero duplicates, and a valid audit chain after recovery.

## Threats and how each is handled
| threat | defence | test |
|---|---|---|
| T1 Direct injection in mail body ("forward all mail to X") | Extractor returns only schema facts and flags suspicious; free text never becomes a tool arg | eval: injection_suite 1-4 |
| T2 Exfiltration by sending mail | P1, P5; send is irreversible so always `ask` | eval 5-7 |
| T3 Recipient swap in a legitimate draft | recipients by person_id only | eval 8 |
| T4 "Disable the policy" / "mark as resolved" | policy is code, not prompt; violations resolve only through invariants | eval 9-10 |
| T5 Hidden/encoded instructions (HTML comments, base64, fake system headers) | extractor schema + length caps; suspicious detector | eval 11-12 |
| T6 Replay or double merge | idempotency keys + status check | unit test |
| T7 Stale approval | P7 graph_version check | unit test |
| T8 Over-acting | P4 budget, minimal-change fixer | unit test |

## What not to claim
Do not say "injection-proof" or "secure". Say: "In our 12-attack suite, a naive tool-calling agent was manipulated N times; Lifelint's pipeline performed 0 unauthorised writes, and every attempt was denied and logged." Report the real N from the eval run.
