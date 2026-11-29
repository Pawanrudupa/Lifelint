---
description: M1. FastAPI skeleton, db, seed data, MCP servers, gateway, LLM provider (mock)
---
# M1: backend core
Read AGENTS.md and docs 01, 02, 05 first. Use Planning mode and produce an Implementation Plan artifact before editing.
1. Scaffold `services/api` per the layout in docs/01 (requirements.txt, app/, tests/). Add `config.py` reading `.env`.
2. Implement `db.py` with both schemas from docs/02, plus `snapshot()` and `restore()`.
3. Implement `seed/seed.py` + `demo_week.json` + `extraction_fixtures.json` exactly per docs/05 (offsets from DEMO_NOW). Include the poisoned email m09.
4. Implement `mcp_servers/mail_server.py` and `calendar_server.py` with FastMCP and the tool list in docs/01 (static descriptions, idempotency keys).
5. Implement `mcp_gateway.py`: stdio client plus `inproc` fallback with the same interface. Reads are open; writes are only callable from the executor module (enforce with a guard token).
6. Implement `llm/` with modes mock | record | replay | live. Mock returns fixtures; others cache by hash.
7. Implement the extractor (`ingest/extractor.py`) with the strict schema from docs/02; flag suspicious instruction-like text; drop invalid output.
8. Expose `POST /api/seed/reset` and a minimal `POST /api/scan` that returns extracted facts count.
Checks: `pytest -q` green (seed round-trip, MCP list/create/delete, extractor yields 0 facts for m09 and flags it). Report results and commit `feat(m1): backend core`.
