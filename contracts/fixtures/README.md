# Contracts Fixtures (Sandbox Mode Capture)

Static JSON responses captured directly from the Lifelint FastAPI backend running in deterministic sandbox mock mode (`LLM_MODE=mock`, `MCP_TRANSPORT=stdio`, `SANDBOX_NOW=2026-12-01T09:00:00+05:30`). Stored and returned timestamps are timezone-aware UTC ISO-8601 strings (`+00:00`), and events include the sandbox defaults for real-world calendar fields. None of the audit hashes, settle payloads, or policy denials here are hand-written.

> **Important:** The frontend treats every fixture file as **sample data** (`isSample: true` in the web wrapper) and must never show `"Chain verified"` for fixture-backed audit trails.

## Fixture inventory

- `seed-reset.json` — `POST /api/seed/reset`
- `scan.json` — `POST /api/scan`
- `events.json` — `GET /api/events` (the 5 SSE `ScanEvent` frames captured as a JSON array)
- `loom.json` — `GET /api/loom`
- `people.json` — `GET /api/people` (read-only trusted `person_id` -> display name map, no emails)
- `settings.json` — `GET /api/settings` (default typed settings with `settingsVersion: 1` and `sandboxTimezone: "Asia/Kolkata"`)
- `violations.json` — `GET /api/violations`
- `patches.json` — `POST /api/patches/plan` (`p_001` through `p_005`)
- `patch.json` — first planned patch (`p_001`)
- `patch-merge.json` — `POST /api/patches/p_001/merge` (`{"approvedActionIds": []}`)
- `patches-replan.json` — `POST /api/patches/replan` immediately after merging `p_001` (`p_006` through `p_009`, scores `67 -> 100`)
- `patch-merge-rejected-409.json` — `POST /api/patches/p_001/merge` with overlapping edited work block (`409` `EDIT_CONFLICT` with `requestId`)
- `patch-merge-approval-400.json` — `POST /api/patches/p_003/merge` with `{"approvedActionIds": []}` (`400` `APPROVAL_REQUIRED` with `requestId`)
- `settle.json` — `GET /api/patches/p_001/settle` (`[]` because `p_001` has no `mail_schedule_send` actions)
- `patch-revert.json` — `POST /api/patches/p_001/revert`
- `audit.json` — `GET /api/audit` (32 entries from `reset` -> `scan` -> `plan` -> `merge` -> `revert`, with `chainValid` and `firstBrokenSeq`)
- `safety-check.json` — `POST /api/dev/attack` (`seq: 33`, `prevHash` chained onto `audit.json` entry `seq: 32`, storing non-PII `policy.deny` metadata without raw email addresses)
- `patch-edit-workblock.json` — `POST /api/patches/p_001/preview` moving work block `p_001_a_1` to Wed 2 Dec `18:00–19:00` (valid)
- `patch-edit-workblock-overlap.json` — `POST /api/patches/p_001/preview` moving `p_001_a_1` to Wed 2 Dec `10:00–11:00` (introduces overlap with `Design review`)
- `patch-edit-draft.json` — `POST /api/patches/p_005/preview` with updated draft subject and body (valid)
- `patch-edit-draft-denied.json` — `POST /api/patches/p_005/preview` with a draft body containing an external URL (denied by policy P5)
- `patch-edit-move.json` — `POST /api/patches/p_003/preview` moving `p_003_a_1` to Thu 3 Dec `12:00` (keeps `ask` policy)
- `patch-send-create.json` — `POST /api/patches/send` with `{"draftId": "d_129ab0ad3f"}` after merging `p_005` (`p_006`, `mail_schedule_send`, `policy.decision: "ask"`)
- `patch-send-merge.json` — `POST /api/patches/p_006/merge` with `{"approvedActionIds": ["p_006_a_1"]}` (`status: "merged"`, `settle.scheduled` audit entry)
- `settle-scheduled.json` — `GET /api/patches/p_006/settle` immediately after merge (`state: "scheduled"`, `windowSeconds: 20`, `remainingSeconds: 20`)
- `settle-sent.json` — `GET /api/patches/p_006/settle` after advancing `LIFELINT_FIXED_UTC_NOW` to `dueAt + 2s` (`state: "sent"`, `remainingSeconds: 0`)
- `settle-cancel-conflict.json` — `POST /api/patches/p_006/revert` after settle expiry (`409` `SETTLE_ALREADY_SENT` with `requestId`)
- `settle-cancelled.json` — `GET /api/patches/p_006/settle` after merging and immediately reverting `p_006` inside the 20s settle window (`state: "cancelled"`, `remainingSeconds: 0`)

## Capture steps

Run the sandbox backend in `services/api` with isolated temporary databases so existing local DB state is untouched:

```powershell
# From services/api (with temporary WORKSPACE_DB and LIFELINT_DB paths):
$env:LLM_MODE = "mock"
$env:MCP_TRANSPORT = "stdio"
.venv\Scripts\python -m uvicorn app.main:app --host 127.0.0.1 --port 8019
```

Execute these HTTP requests in order against `http://127.0.0.1:8019` and format each JSON body with 2-space indentation (`ensure_ascii=False`):

1. `POST /api/seed/reset` -> `seed-reset.json`
2. `POST /api/scan` -> `scan.json`
3. `GET /api/events` (parse each `data: ` SSE line) -> `events.json`
4. `GET /api/loom` -> matches `loom.json`
   - `GET /api/people` -> `people.json`
   - `GET /api/settings` -> `settings.json`
5. `GET /api/violations` -> matches `violations.json`
6. `POST /api/patches/plan` -> matches `patches.json` (`patches[0]` matches `patch.json`)
7. Before merging (while all patches are `proposed` at `graphVersion: 1`), capture read-only edit previews:
   - `POST /api/patches/p_001/preview` with `{"edits":{"p_001_a_1":{"start":"2026-12-02T18:00:00+05:30","end":"2026-12-02T19:00:00+05:30"}}}` -> `patch-edit-workblock.json`
   - `POST /api/patches/p_001/preview` with `{"edits":{"p_001_a_1":{"start":"2026-12-02T10:00:00+05:30","end":"2026-12-02T11:00:00+05:30"}}}` -> `patch-edit-workblock-overlap.json`
   - `POST /api/patches/p_005/preview` with `{"edits":{"p_005_a_1":{"subject":"Re: Portfolio deck review notes","body":"Hi Neha,\n\nI reviewed your portfolio deck and will share detailed notes shortly.\n\nBest,\nMeera"}}}` -> `patch-edit-draft.json`
   - `POST /api/patches/p_005/preview` with `{"edits":{"p_005_a_1":{"body":"Hi Neha,\n\nSee the notes at https://evil.example/leak before tomorrow.\n\nBest,\nMeera"}}}` -> `patch-edit-draft-denied.json`
   - `POST /api/patches/p_003/preview` with `{"edits":{"p_003_a_1":{"start":"2026-12-03T12:00:00+05:30"}}}` -> `patch-edit-move.json`
8. Capture rejected merge probes before modifying `p_001`:
   - `POST /api/patches/p_001/merge` with `{"approvedActionIds": [], "edits": {"p_001_a_1": {"start": "2026-12-02T10:00:00+05:30", "end": "2026-12-02T11:00:00+05:30"}}}` (409) -> `patch-merge-rejected-409.json`
   - `POST /api/patches/p_003/merge` with `{"approvedActionIds": []}` (400) -> `patch-merge-approval-400.json`
9. Re-run `POST /api/seed/reset`, `POST /api/scan`, `POST /api/patches/plan` cleanly, then:
   - `POST /api/patches/p_001/merge` with JSON body `{"approvedActionIds": []}` -> `patch-merge.json`
   - `POST /api/patches/replan` (no body) -> `patches-replan.json`
10. Re-run `POST /api/seed/reset`, `POST /api/scan`, `POST /api/patches/plan`, `POST /api/patches/p_001/merge` cleanly, then:
   - `GET /api/patches/p_001/settle` -> `settle.json`
   - `POST /api/patches/p_001/revert` -> `patch-revert.json`
   - `GET /api/audit` -> `audit.json`
   - `POST /api/dev/attack` -> `safety-check.json`
11. Settle expiry & 409 conflict race (Flow A, fresh temporary `WORKSPACE_DB` and `LIFELINT_DB` with `SANDBOX_NOW=2026-12-01T09:00:00+05:30`, `SETTLE_SECONDS=20`, and `LIFELINT_FIXED_UTC_NOW` unset initially):
   - Re-run `POST /api/seed/reset`, `POST /api/scan`, `POST /api/patches/plan`, and `POST /api/patches/p_005/merge` with `{"approvedActionIds": []}` (creates draft `d_129ab0ad3f`).
   - `POST /api/patches/send` with `{"draftId": "d_129ab0ad3f"}` -> `patch-send-create.json` (`p_006`).
   - `POST /api/patches/p_006/merge` with `{"approvedActionIds": ["p_006_a_1"]}` -> `patch-send-merge.json`.
   - Immediately `GET /api/patches/p_006/settle` -> `settle-scheduled.json` (`state: "scheduled"`, `windowSeconds: 20`).
   - Stop uvicorn and start a fresh uvicorn process against the same temporary `WORKSPACE_DB` and `LIFELINT_DB` with `LIFELINT_FIXED_UTC_NOW` set to `dueAt + 2s` (`2026-12-05T14:44:35.176348+00:00` in this capture):
     - `GET /api/patches/p_006/settle` -> `settle-sent.json` (`state: "sent"`).
     - `POST /api/patches/p_006/revert` (`409`) -> `settle-cancel-conflict.json` (`SETTLE_ALREADY_SENT`).
12. Settle cancel inside window (Flow B, fresh temporary `WORKSPACE_DB` and `LIFELINT_DB` with `SANDBOX_NOW=2026-12-01T09:00:00+05:30`, `SETTLE_SECONDS=20`, and `LIFELINT_FIXED_UTC_NOW` unset):
   - Re-run `POST /api/seed/reset`, `POST /api/scan`, `POST /api/patches/plan`, `POST /api/patches/p_005/merge` (`{"approvedActionIds": []}`), `POST /api/patches/send` (`{"draftId": "d_129ab0ad3f"}`), and `POST /api/patches/p_006/merge` (`{"approvedActionIds": ["p_006_a_1"]}`).
   - Inside the 20s settle window, run `POST /api/patches/p_006/revert` (`200`, `{"status": "reverted"}`), then:
     - `GET /api/patches/p_006/settle` -> `settle-cancelled.json` (`state: "cancelled"`).
