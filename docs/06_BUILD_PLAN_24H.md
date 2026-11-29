# 06. Build plan (24-hour sprint)

Team of 2-4. Two parallel lanes share `contracts/`. Use two agents in the Agent Manager, one per lane.
- **Lane A (backend, safety, evals):** M1, M2, M3, M6-evals.
- **Lane B (frontend, design):** M4, M5 using `contracts/fixtures` and `NEXT_PUBLIC_USE_FIXTURES=1` until the API is ready.
- **Pitch/demo owner:** doc 05 script, proof slide, recording a backup video of the full demo.

## Milestones, hours, acceptance
| M | hours | lane | goal | acceptance |
|---|---|---|---|---|
| M1 backend core | 0-4 | A | FastAPI skeleton, db, seed, 2 FastMCP servers, gateway, LLM provider with mock | `pytest` green; `POST /api/seed/reset` and `/api/scan` return the 8 violations (mock mode); MCP calls visible in logs |
| M2 lint and fix | 4-9 | A | graph, 8 invariants, CP-SAT fixer, shadow verification, patches endpoints | all 8 violations found; 5 patches produced; every patch verified `introduces=[]` |
| M3 safety and saga | 9-13 | A | policy gate, audit chain, saga executor, settle, revert, fault-injection hook | merge/revert tests pass; poisoned email yields 0 facts; attack action denied with reason |
| M4 landing journey | 0-10 | B | scroll journey at `/`, design system components, thread canvas | matches doc 04 chapters; 60fps on laptop; mobile 390px usable; reduced-motion OK |
| M5 Loom app | 10-18 | B | Loom, snag list, patch review, merge/undo animations, audit view | runs on fixtures then live API; merge moment and seam-ripper work; keyboard accessible |
| M6 evals and polish | 18-23 | A+B | eval runner, proof section, seed polish, record/replay cache, final QA | `evals/results/latest.json` real; demo runs offline in `replay`/`mock`; demo script rehearsed twice |
| Buffer | 23-24 | all | backup video, README, repo clean | clean clone runs |

## Cut list (cut in this order if behind)
1. FOCUS_FLOOR and plain-English custom rules.
2. SSE live scan stream (use a timed animation over the real response).
3. Landing chapter 06 (Proof) animation (keep a static chart).
4. Audit view polish (keep the table + chain status).
5. Never cut: safety rules, shadow verification, merge/revert, the merge moment, the thread hero, the proof numbers.

## Offline-venue checklist
- Pre-run `LLM_MODE=record` once with wifi; commit nothing secret; use `replay` at the venue. Also keep `mock` as the final fallback.
- `npm ci` and `pip install` done before leaving; keep a local wheel/node cache.
- Fonts are bundled with next/font (no runtime network).
- `MCP_TRANSPORT=inproc` fallback if stdio spawning misbehaves on the demo laptop.
- Record a 3-minute backup video of the full demo.

## Stretch (only after M6, in this order)
1. ElevenLabs spoken morning briefing of top snags (button in the Loom). Sponsor-prize angle.
2. Real Google Calendar/Gmail adapter behind the same MCP tool surface.
3. Plain-English custom invariants compiled to the DSL with test previews.
4. Adaptive consent: action types you keep approving graduate to auto-merge within limits.
