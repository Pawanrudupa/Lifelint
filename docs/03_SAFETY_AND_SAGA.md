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
Append-only table with a hash chain. For each entry: `hash = sha256(prev_hash + canonical_json({ts, actor, event, payload}))`. Genesis `prev_hash = "0"*64`. `GET /api/audit` returns `chainValid` (and `firstBrokenSeq` when broken) by recomputing the chain. Events to log: scan.started/finished, extractor.rejected, extractor.suspicious, violation.found, patch.proposed, patch.verified, patch.discarded, patches.replanned, policy.allow/ask/deny, user.approve/edit, merge.started/rejected, executor.start/step/fail/compensate, settle.scheduled/cancelled/sent, patch.merged/reverted.

## Saga executor
State machine per patch: `proposed -> merging -> merged | failed(compensated)`; `merged -> reverted`.
Algorithm:
1. For each approved action in `seq` order: call gateway with an idempotency key `patchId:actionId`. On success push `(compensation with $result resolved)` onto a stack and mark `done`.
2. On any failure: mark `failed`, pop and run compensations in reverse (LIFO), mark `compensated`, audit each. Final patch status `failed`.
3. Revert (user): run the same compensation stack in reverse for a `merged` patch.
4. Compensations are idempotent (deleting a missing event is a success).

Settle window: `mail_schedule_send` creates a `sends` row with `due_at = now + SETTLE_SECONDS` (default 20 in sandbox mode). Within the window `mail_cancel_send` compensates it. After the window the send is final and the UI marks it "Sent. Can no longer be undone". The patch review screen must show the countdown.

Fault injection hook: env `FAIL_AT_ACTION=<k>` makes the executor raise before action k. Tests assert that after the failure the workspace snapshot equals the pre-merge snapshot.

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
