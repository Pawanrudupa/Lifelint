# Lifelint: agent rules (always on)

Lifelint lints your digital life. It is a real personal product built solo with no deadline and no demo path. It reads mail and calendar through MCP, builds a graph of commitments, events and people, checks invariants, and opens reviewable "patches" (change sets) that the user merges and can revert. Sandbox mode (seeded workspace) supports tests, development and trying the app without connecting an account (always labelled "Sandbox" in the UI); live mode connects real Google Calendar and Gmail (read-only by default). A small system that is correct, safe and refined beats a large one that is flaky.

## Read before coding (in this order)
@docs/00_PROJECT_BRIEF.md
@docs/01_ARCHITECTURE.md
@docs/02_DATA_MODEL_AND_INVARIANTS.md
@docs/03_SAFETY_AND_SAGA.md
@docs/04_DESIGN_SYSTEM.md
@docs/05_SEED_DATA_AND_EVALS.md
@docs/07_MASTER_PLAN.md
@docs/12_PLAN_V3_REMAINING.md
@docs/08_GIT_WORKFLOW.md
@docs/09_REAL_INTEGRATIONS.md
@docs/10_QUALITY_SECURITY_OPS.md
Contracts shared by frontend and backend live in `contracts/` (types.ts and fixtures). Treat them as the source of truth for API shapes.

## Non-negotiable safety rules (never break, never "simplify away")
1. The extractor LLM has NO tools. It receives untrusted text and returns schema-validated JSON only.
2. Every write to Gmail/Calendar goes through exactly one path: PolicyGate -> SagaExecutor -> McpGateway. No other module may call MCP write tools.
3. Actions reference people by `person_id` from the trusted `people` table. Raw email addresses taken from message bodies are never valid recipients.
4. Irreversible actions (sending mail) are never auto-merged. They need explicit approval and go through the settle window.
5. Every proposal, approval, denial, execution and compensation is written to the hash-chained audit log.
6. A patch is shown to the user only after it is verified: apply it to a shadow copy of the world and re-run the invariants (it must resolve its violations and introduce none).
7. Never commit secrets. Read keys from `.env` only. Sandbox mode must work with `LLM_MODE=mock` and no network.

## Repo map
- `apps/web`: Next.js (App Router, TypeScript strict, Tailwind, GSAP, Lenis, Zustand). Landing journey at `/`, app at `/app`.
- `services/api`: FastAPI + SQLite + OR-Tools + MCP (FastMCP servers and client). Python 3.12 (fallback 3.11) via `uv`, type hints and pydantic v2 everywhere.
- `contracts`: shared TypeScript types and JSON fixtures.
- `evals`: injection suite, extraction set, fault-injection tests, runner (planned in Phase J).

## Commands
- Setup API env: `cd services/api && uv venv --python 3.12 .venv && uv pip install -p .venv -r requirements.txt -r requirements-dev.txt`
- Full local checks: `.\scripts\check.ps1` (Windows) or `./scripts/check.sh` (Unix); default local run skips `@pytest.mark.slow` tests, pass `-Full` / `--full` to include slow tests (CI always runs all tests including `slow`), pass `-Quick` / `--quick` to skip `pytest` and web build, and pass `-Lighthouse` / `--lighthouse` to also run the CI Lighthouse check (`npx lhci autorun` with `NEXT_PUBLIC_USE_FIXTURES=1`, running the web build even with `-Quick` / `--quick`)
- API server: `cd services/api && .venv\Scripts\python -m uvicorn app.main:app --reload --port 8000` (Unix: `.venv/bin/python -m uvicorn ...`)
- API tests: `cd services/api && .venv\Scripts\python -m pytest -q`
- API lint, format & types: `cd services/api && .venv\Scripts\python -m ruff check . && .venv\Scripts\python -m ruff format --check . && .venv\Scripts\python -m pyright`
- Web setup and dev: `cd apps/web && npm ci && npm run dev` (port 3000)
- Web checks: `cd apps/web && npm run typecheck && npm run build`
- Web E2E & visual: `cd apps/web && npm run test:e2e`, `npm run test:visual`, `npm run test:e2e:live` (`test:e2e` and `test:visual` use `scripts/run-playwright.mjs` against the built fixture app on port 3000; pass `-- --build` to build first)
- Landing preview captures: `cd apps/web && npm run screenshots:landing` (captures deterministic `1440x900` AVIF/WebP/PNG assets in `public/preview/` from the built fixture app)
- Evals (planned, Phase J): `services/api\.venv\Scripts\python evals\run_evals.py`

## Working agreement
- Follow plan v3 in `@docs/12_PLAN_V3_REMAINING.md` (Phases C to J; completed Phases A and B are recorded in `@docs/07_MASTER_PLAN.md`) task by task using `/next-task`, and run `/phase-review` at the end of each phase.
- Each task is one prompt with up to four atomic commits (logic, UI, tests, docs), each passing `scripts/check`; no `a/b/c` sub-tasks. For tasks marked **STOP**, post a ten-line design note and wait for "go" before editing.
- After UI work, run the app, take screenshots at 1440px, 1024px and 390px, verify reduced motion and keyboard order, compare against `docs/04_DESIGN_SYSTEM.md`, and fix drift.
- Do not rewrite unrelated files or make drive-by edits.
- Ask before adding any dependency not listed in `docs/01_ARCHITECTURE.md`.
- Do not create extra documentation files. Update the existing docs if a decision changes.
- Determinism first: seeded data, fixed sandbox clock, no randomness in the sandbox path.

## Design in one paragraph
Light, warm, tactile and editorial. Metaphor: life is a fabric; commitments are threads; violations are snags; fixes are patches; merge is stitching; undo is a seam ripper. Orange (apricot) is the brand colour, used mainly as fills; problems are crimson (`#B3123F`) paired with the knot shape and a text label (never colour alone); green (`#237857`) is for resolved states only. No dark mode, no blue or indigo anywhere, no neon, no glass-on-black, no purple gradients, no chat-bubble UI, no emoji in the product UI. Curated photographs of textiles, thread, sewing tools and hands at work (no faces) are allowed with credits in `CREDITS.md`, warm-graded to the palette. Full rules in `docs/04_DESIGN_SYSTEM.md`.

## Definition of done (every task)
Tests pass, no TypeScript or ruff errors, app runs from a clean clone with `LLM_MODE=mock`, UI checked at 1440px, 1024px and 390px, reduced-motion respected, and the task's acceptance criteria in `docs/12_PLAN_V3_REMAINING.md` and `docs/10_QUALITY_SECURITY_OPS.md` are met.

## Project mode
Lifelint is a real product built by one person with no deadline. There is no demo path. Sandbox mode (seeded workspace) exists for tests, development and trying the app without connecting an account; the UI always labels it "Sandbox" and never presents it as real data. Live mode uses real Google accounts.

## Plan and workflows
The active plan is @docs/12_PLAN_V3_REMAINING.md (plan v3: Phases C to J, 44 tasks; completed Phases A and B are recorded in @docs/07_MASTER_PLAN.md). Use `/next-task` for each task (ticking checkboxes in `docs/12_PLAN_V3_REMAINING.md`) and `/phase-review` at the end of each phase. Related: @docs/04_DESIGN_SYSTEM.md, @docs/08_GIT_WORKFLOW.md, @docs/09_REAL_INTEGRATIONS.md, @docs/10_QUALITY_SECURITY_OPS.md.

## Git discipline
- One task, one prompt (up to four atomic commits: logic, UI, tests, docs), using Conventional Commits plus a short body and `Refs: <id>`.
- Every commit builds and passes `scripts/check`; tests are in the same commit as the code.
- Never combine tasks, rewrite pushed history, force-push main, or commit secrets or personal data.
- Branch per phase chunk; PRs merged with rebase-and-merge.
- Tick the task's checkbox in `docs/12_PLAN_V3_REMAINING.md` in the final commit of the task.

## Design rules (palette v2)
Light only. Orange (apricot) is the brand colour, used mainly as fills. Problems are crimson and are always paired with the knot shape and a text label; never rely on colour alone. No blue or indigo anywhere. Real photographs are allowed only from the curated set with credits, graded to the palette. See the design system doc.

## Real-product rules
- No demo-only code paths in production modules. Seed data and fixtures live in the sandbox adapter and tests only. UI copy never says "demo".
- UTC internally; the injected Clock, never the wall clock.
- Everything that touches Google goes through the adapters and MCP servers; every write goes through PolicyGate, SagaExecutor and the gateway. Read-only is the default.
- Never log tokens, email bodies or addresses. Redact before any LLM call. Resolve dates in code.
- Check official documentation for any uncertain API behaviour and say what you verified.
- Report honestly: say what was not run or not verified.
