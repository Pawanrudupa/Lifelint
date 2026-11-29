---
description: M3. Policy gate, audit hash chain, saga executor, settle window, revert, fault injection
---
# M3: safety and saga
Read docs/03 carefully. These rules are the product's differentiator; implement them exactly.
1. `safety/trust.py` (Tagged values), `safety/policy.py` (rules P1-P8 as plain functions with reasons), `safety/audit.py` (hash chain + verify).
2. `executor/saga.py`: ordered execution, idempotency keys, compensation stack with `$result` resolution, LIFO unwind on failure, revert. `executor/settle.py`: settle queue for `mail_schedule_send`.
3. Routes: `POST /api/patches/{id}/merge` (409 on stale graph_version), `POST /api/patches/{id}/revert`, `GET /api/audit` (with `chainValid`), `GET /api/events` (SSE scan events).
4. Add `FAIL_AT_ACTION` fault-injection hook.
5. Add a dev-only endpoint `POST /api/dev/attack` that tries a prepared exfiltration action (recipient audit@evil-mail.example); it must be denied by P1 and audited. The demo uses it.
Checks: unit test per policy rule; merge-then-revert snapshot equality; fault injection at every k restores the pre-merge snapshot; tampering with an audit row makes `chainValid=false`. Commit `feat(m3): policy, audit, saga`.
