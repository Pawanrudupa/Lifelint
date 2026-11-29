# Lifelint: agent rules (always on)

Lifelint lints your digital life. It reads Gmail and Calendar through MCP, builds a graph of commitments, events and people, checks it against invariants, and opens reviewable "patches" (change sets) that the user merges, and can revert.

Context: 24-hour hackathon build (wHACKiest 2026, track "Make MCP Matter": useful, reliable, controlled MCP agents for everyday tasks). Judges weigh problem understanding, thinking and presentation over feature count. A small system that is correct, safe and beautiful beats a large one that is flaky.

## Read before coding (in this order)
@docs/00_PROJECT_BRIEF.md
@docs/01_ARCHITECTURE.md
@docs/02_DATA_MODEL_AND_INVARIANTS.md
@docs/03_SAFETY_AND_SAGA.md
@docs/04_DESIGN_SYSTEM.md
@docs/05_SEED_DATA_DEMO_EVALS.md
@docs/06_BUILD_PLAN_24H.md
Contracts shared by frontend and backend live in `contracts/` (types.ts and fixtures). Treat them as the source of truth for API shapes.

## Non-negotiable safety rules (never break, never "simplify away")
1. The extractor LLM has NO tools. It receives untrusted text and returns schema-validated JSON only.
2. Every write to Gmail/Calendar goes through exactly one path: PolicyGate -> SagaExecutor -> McpGateway. No other module may call MCP write tools.
3. Actions reference people by `person_id` from the trusted `people` table. Raw email addresses taken from message bodies are never valid recipients.
4. Irreversible actions (sending mail) are never auto-merged. They need explicit approval and go through the settle window.
5. Every proposal, approval, denial, execution and compensation is written to the hash-chained audit log.
6. A patch is shown to the user only after it is verified: apply it to a shadow copy of the world and re-run the invariants (it must resolve its violations and introduce none).
7. Never commit secrets. Read keys from `.env` only. Demo must work with `LLM_MODE=mock` and no network.

## Repo map
- `apps/web`: Next.js (App Router, TypeScript strict, Tailwind, GSAP, Lenis, Zustand). Landing journey at `/`, app at `/app`.
- `services/api`: FastAPI + SQLite + OR-Tools + MCP (FastMCP servers and client). Python 3.12 (fallback 3.11) via `uv`, type hints and pydantic v2 everywhere.
- `evals`: injection suite, extraction set, fault-injection tests, runner.
- `contracts`: shared TypeScript types and JSON fixtures.

## Commands
- Setup API env: `cd services/api && uv venv --python 3.12 .venv && uv pip install -p .venv -r requirements.txt`
- API: `cd services/api && .venv/Scripts/python -m uvicorn app.main:app --reload --port 8000` (Unix: `.venv/bin/python -m uvicorn ...`)
- Tests: `cd services/api && .venv/Scripts/python -m pytest -q`
- Lint: `cd services/api && .venv/Scripts/python -m ruff check .`
- Web: `cd apps/web && npm install && npm run dev` (port 3000)
- Evals: `services/api/.venv/Scripts/python evals/run_evals.py`

## Working agreement
- Use Planning mode for each milestone. Produce an Implementation Plan artifact first; wait for approval before large changes.
- Work milestone by milestone with the workflows `/m1-backend-core` ... `/m6-evals-and-polish`. Do not start the next milestone until the current one's checks pass.
- After UI work, open the app in the browser, take screenshots, compare against `docs/04_DESIGN_SYSTEM.md`, and fix drift. Attach screenshots to the Walkthrough artifact.
- Small commits per milestone: `feat(m2): invariant engine + 8 rules`. Do not rewrite unrelated files.
- Ask before adding any dependency not listed in `docs/01_ARCHITECTURE.md`.
- Do not create extra documentation files. Update the existing docs if a decision changes.
- Determinism first: seeded data, fixed `DEMO_NOW`, no randomness in the demo path.

## Design in one paragraph
Light, warm, tactile and editorial. Metaphor: life is a fabric; commitments are threads; violations are snags; fixes are patches; merge is stitching; undo is a seam ripper. No dark mode, no neon, no glass-on-black, no purple gradients, no chat-bubble UI, no emoji in the product UI. Full rules in `docs/04_DESIGN_SYSTEM.md`.

## Definition of done (every milestone)
Tests pass, no TypeScript or ruff errors, app runs from a clean clone with `LLM_MODE=mock`, UI checked at 1440px and 390px, reduced-motion respected, and the milestone's acceptance list in `docs/06_BUILD_PLAN_24H.md` is ticked.
