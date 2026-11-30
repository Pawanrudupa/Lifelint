# Contracts Fixtures (Sandbox Mode Capture)

Static JSON responses captured directly from the Lifelint FastAPI backend running in deterministic sandbox mock mode (`LLM_MODE=mock`, `MCP_TRANSPORT=stdio`, `DEMO_NOW=2026-12-01T09:00:00+05:30`). None of the audit hashes, settle payloads, or policy denials here are hand-written.

> **Important:** The frontend treats every fixture file as **sample data** (`isSample: true` in the web wrapper) and must never show `"Chain verified"` for fixture-backed audit trails.

## Fixture inventory

- `seed-reset.json` — `POST /api/seed/reset`
- `scan.json` — `POST /api/scan`
- `events.json` — `GET /api/events` (the 5 SSE `ScanEvent` frames captured as a JSON array)
- `loom.json` — `GET /api/loom`
- `violations.json` — `GET /api/violations`
- `patches.json` — `POST /api/patches/plan` (`p_001` through `p_005`)
- `patch.json` — first planned patch (`p_001`)
- `patch-merge.json` — `POST /api/patches/p_001/merge` (`{"approvedActionIds": []}`)
- `settle.json` — `GET /api/patches/p_001/settle` (`[]` because `p_001` has no `mail_schedule_send` actions)
- `patch-revert.json` — `POST /api/patches/p_001/revert`
- `audit.json` — `GET /api/audit` (31 entries from `reset` -> `scan` -> `plan` -> `merge` -> `revert`)
- `safety-check.json` — `POST /api/dev/attack` (`seq: 32`, `prevHash` chained onto `audit.json` entry `seq: 31`)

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
5. `GET /api/violations` -> matches `violations.json`
6. `POST /api/patches/plan` -> matches `patches.json` (`patches[0]` matches `patch.json`)
7. `POST /api/patches/p_001/merge` with JSON body `{"approvedActionIds": []}` -> `patch-merge.json`
8. `GET /api/patches/p_001/settle` -> `settle.json`
9. `POST /api/patches/p_001/revert` -> `patch-revert.json`
10. `GET /api/audit` -> `audit.json`
11. `POST /api/dev/attack` -> `safety-check.json`
