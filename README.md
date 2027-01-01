<div align="center">

# Lifelint

**Your life, linted.**

An MCP-powered agent that checks mail and calendar commitments for snags, then prepares verified, reversible fixes you can review, merge, and undo.

> **Current status (`v0.1.0`):** Today Lifelint runs on a sample week; no real accounts are connected yet. Live Google Calendar and Gmail sync is planned next.

![Python 3.12](https://img.shields.io/badge/Python-3.12-B84B17?style=flat-square)
![FastAPI](https://img.shields.io/badge/FastAPI-backend-B84B17?style=flat-square)
![Next.js](https://img.shields.io/badge/Next.js-frontend-B84B17?style=flat-square)
![MCP](https://img.shields.io/badge/Model_Context_Protocol-tools-B84B17?style=flat-square)
![OR-Tools](https://img.shields.io/badge/OR--Tools-CP--SAT-B84B17?style=flat-square)
[![License: MIT](https://img.shields.io/badge/License-MIT-B84B17?style=flat-square)](LICENSE)

</div>

## Preview (Sandbox sample week)

All screenshots below are generated deterministically from the built app running on the seeded sandbox week (`npm run screenshots:landing`).

### Week Loom after scan and plan
![Week Loom showing the sample week grid, 8 open snags in the rail, and 5 planned fixes with Sandbox and Sample data badges](apps/web/public/preview/week-loom.png)

### Fix review with stitch plan and Before / After preview
![Fix review page showing the ordered stitch plan, risk tiers, Edit controls, and Before/After week preview raising the score from 43 to 67](apps/web/public/preview/fix-review.png)

### Hash-chained audit trail
![Audit trail page with actor filter chips, search, plain-language hangtag entries, and expandable technical fingerprints](apps/web/public/preview/audit-trail.png)

## Status: what works today vs. what is planned

| Capability | Status | Details |
|---|---|---|
| Sandbox sample week (12 emails, 10 events, 8 planted snags) | **Works today** | Offline, deterministic (`LLM_MODE=mock`); UI always labels it **Sandbox** |
| Week Loom, snag rail, and week navigation | **Works today** | Displays events, work blocks, reminders, pinned snags, and off-week jump links |
| 8 invariant rules & OR-Tools CP-SAT fixer | **Works today** | Plans minimal-change fixes and shadow-verifies each fix before showing it |
| Fix review, step editing, re-testing, merge & undo for calendar changes | **Works today** | PolicyGate -> SagaExecutor -> MCP gateway; calendar changes can be undone |
| Outgoing mail approval & settle countdown (20 s default) | **Works today (sandbox)** | Simulated send with explicit approval and cancel window; no real email is sent |
| Hash-chained audit trail (`/app/audit`) | **Works today** | Plain-language log, actor filters, search, tamper detection (`Chain broken at entry N`) |
| Typed settings (`/app/settings`) | **Works today** | Timezone, per-weekday working hours, scan horizon, rule toggles and thresholds |
| Landing journey (`/`) | **Works today** | Interactive "See a snag" illustration, Before/After compare slider, privacy flow, FAQ |
| Crash-safe merge journal & background send finaliser | **Planned (Phase E)** | Hard prerequisite before any real Google write |
| Real Google Calendar & Gmail sync (read-only first, then writes) | **Planned (Phase F)** | OAuth PKCE, encrypted token vault, incremental sync, Lifelint-tagged writes |
| Real LLM modes (hosted redacted, local model, heuristics-only) | **Planned (Phase G)** | Local redaction of OTPs, cards, and phone numbers before any hosted call |
| Bounded autonomy, background scheduler, local passcode & encryption | **Planned (Phases H–I)** | Trust ladder for reversible actions, encrypted bodies with retention, security hardening |
| Formal eval benchmarks & Docker/self-host packaging | **Planned (Phase J)** | 40-attack injection benchmark, fault-injection report, container packaging |

Full roadmap: [Plan v3 (`docs/12_PLAN_V3_REMAINING.md`)](docs/12_PLAN_V3_REMAINING.md) · Completed Phases A–B: [`docs/07_MASTER_PLAN.md`](docs/07_MASTER_PLAN.md) · Release notes: [`CHANGELOG.md`](CHANGELOG.md).

## Try it

Sandbox mode needs no network and no API keys. It exposes the same MCP tool surface a real Gmail and Calendar adapter will use.

**Prerequisites:** [Git](https://git-scm.com/), [uv](https://docs.astral.sh/uv/) (installs Python 3.12 automatically), and [Node.js 22+](https://nodejs.org/).

```bash
git clone https://github.com/Pawanrudupa/Lifelint.git
cd Lifelint
cp .env.example .env
```

### 1. Start the API backend (Terminal 1)

Windows (PowerShell):

```powershell
cd services/api
uv venv --python 3.12 .venv
uv pip install -p .venv -r requirements.txt -r requirements-dev.txt
.venv\Scripts\python -m uvicorn app.main:app --reload --port 8000
```

macOS / Linux:

```bash
cd services/api
uv venv --python 3.12 .venv
uv pip install -p .venv -r requirements.txt -r requirements-dev.txt
.venv/bin/python -m uvicorn app.main:app --reload --port 8000
```

> **Windows TLS note:** If `uv pip install` fails with `invalid peer certificate: UnknownIssuer` behind a local or corporate TLS proxy, pass `--system-certs` (`uv pip install --system-certs -p .venv -r requirements.txt -r requirements-dev.txt`).

### 2. Start the web app (Terminal 2)

```bash
cd apps/web
npm ci
npm run dev
```

Open <http://localhost:3000> for the landing journey, <http://localhost:3000/app> for the Week Loom, <http://localhost:3000/app/audit> for the audit trail, and <http://localhost:3000/app/settings> for settings.

> **First run on a fresh clone:** Open `/app` and click **Load the sample week** (or call `POST http://localhost:8000/api/seed/reset`) once to populate the seeded 12-email / 10-event sample week, then click **Scan my week**. Calling `POST /api/scan` before loading returns `409 SANDBOX_EMPTY`.

### 3. Run local checks

Windows (PowerShell, from repo root):

```powershell
.\scripts\check.ps1 -Quick     # ruff, pyright, eslint, prettier, tsc, Vitest
.\scripts\check.ps1            # default check (skips @pytest.mark.slow tests; includes Next.js fixture build)
.\scripts\check.ps1 -Full      # full check including slow pytest tests (what CI runs)
```

macOS / Linux (from repo root):

```bash
./scripts/check.sh --quick     # ruff, pyright, eslint, prettier, tsc, Vitest
./scripts/check.sh             # default check (skips @pytest.mark.slow tests; includes Next.js fixture build)
./scripts/check.sh --full      # full check including slow pytest tests (what CI runs)
```

Optional browser and preview checks (from `apps/web`, after installing Chromium once with `npx playwright install chromium`):

```bash
npm run test:e2e               # Playwright fixture E2E suite
npm run test:visual            # Playwright visual regression suite
npm run test:e2e:live          # Playwright live-backend E2E suite (temp SQLite, mock LLM)
npm run screenshots:landing    # Regenerate 1440x900 AVIF/WebP/PNG assets in public/preview/
```

Useful environment variables (see [`.env.example`](.env.example)):

| Variable | Default | Purpose |
|---|---|---|
| `LLM_MODE` | `mock` | `mock` (offline sandbox), `replay`, `record`, or `live` |
| `MCP_TRANSPORT` | `stdio` | `stdio` (subprocess FastMCP servers) or `inproc` (faster local scans, same MCP protocol) |
| `SANDBOX_NOW` | `2026-12-01T09:00:00+05:30` | Fixed sandbox clock for deterministic runs (`DEMO_NOW` accepted as deprecated alias) |
| `SETTLE_SECONDS` | `20` | Cancel window in seconds for outgoing mail |
| `LOG_LEVEL` | `INFO` | Backend logging level (`DEBUG`, `INFO`, `WARNING`, `ERROR`) |
| `LOG_FORMAT` | `json` | Structured JSON logs (`json`, default) or local dev text (`text`), always redacted |
| `NEXT_PUBLIC_API_URL` | `http://localhost:8000` | Backend base URL used by the web app |
| `NEXT_PUBLIC_USE_FIXTURES` | `0` | Set `1` to run the web app purely against captured JSON fixtures |
| `NEXT_PUBLIC_DEV_TOOLS` | `0` | Set `1` to show the sandbox safety-check trigger and developer details |

## The problem & idea

Your commitments live in apps that never check each other: an email promises delivery by Friday with no work block on your calendar, two meetings overlap, a commute is impossible, a date shifts in a thread, or a renewal goes unnoticed.

Lifelint applies **lint, pull request, review, merge, revert** to everyday commitments:

1. Read mail and calendar through MCP tools.
2. Extract commitments with a quarantined reader that has no tools.
3. Build a temporal graph of commitments, events, people, and deadlines with provenance back to source messages.
4. Check eight invariants driven by your typed settings.
5. Plan minimal-change fixes with a CP-SAT constraint solver and structured drafter.
6. Verify every fix on a shadow copy of your week by re-linting it before showing it.
7. Present the fix with risk tiers and Before/After preview. You approve, edit, merge, or undo.

## Architecture

```mermaid
flowchart LR
  A["Mail and Calendar<br/>MCP servers"] --> B["Quarantined extractor<br/>no tools, schema-only output"]
  B --> C["Temporal graph<br/>commitments, events, people"]
  S["Settings store<br/>timezone, hours, rules"] --> D["Invariant engine"]
  S --> E["Fixer<br/>CP-SAT solver + structured drafter"]
  C --> D
  D --> E
  E --> F["Shadow world<br/>re-lint before showing"]
  F --> G["Policy gate"]
  G --> H["Saga executor<br/>merge, settle window, revert"]
  H --> A
  H --> I[("Hash-chained audit log")]
```

The orchestrator is the only MCP client. Reads are open; every write passes through exactly one path: **PolicyGate -> SagaExecutor -> MCP gateway**.

## Safety model

Lifelint applies the idea behind [CaMeL](https://arxiv.org/abs/2503.18813) (separating a privileged planner from the reader of untrusted data, tracking provenance, and enforcing policy at the tool-call boundary):

| Threat | Control |
|---|---|
| Instructions hidden in an email body | Extractor has no tools and returns schema-validated JSON only; suspicious text is flagged and its facts are dropped |
| Exfiltration by sending mail | Recipients resolve only by `person_id` from the trusted `people` table; raw addresses from message bodies are rejected; sends always require explicit approval |
| Over-acting | Minimal-change solver, daily write budget, risk tiers on every action |
| Bad fixes | Every fix is verified on a shadow copy of your week and must introduce zero new violations |
| Mistakes after merge | Saga compensations, a 20-second default settle window for sends, undo for calendar changes |
| Tampering or silent changes | Append-only SQLite audit log with SHA-256 hash chain verification and no raw email addresses in payloads |

**Limits.** Lifelint is not formally verified and does not claim to be injection-proof. It reduces the attack surface by design; formal safety and extraction benchmarks are scheduled for Phase J (`evals/`).

## Tech stack

| Layer | Choices |
|---|---|
| Backend | Python 3.12, FastAPI, pydantic v2, SQLite |
| MCP | Official Python SDK (FastMCP mail and calendar servers, single gateway client) |
| Planning | Google OR-Tools CP-SAT (15-minute slot model, minimal displacement) |
| LLM | Provider abstraction with `mock`, `replay`, `record`, and `live` modes |
| Frontend | Next.js 15 (App Router), React 19, TypeScript (strict), Tailwind CSS, Zustand, GSAP, Lenis |
| Quality & CI | Ruff, Pyright, Pytest, ESLint, Prettier, Vitest, Playwright (E2E, axe, visual), Lighthouse CI |
| Contracts | Shared TypeScript types and captured JSON fixtures in [`contracts/`](contracts/) |

## Repository layout

```text
apps/web/        Next.js app: landing journey (/), Week Loom (/app), Audit (/app/audit), Settings (/app/settings)
services/api/    FastAPI API, MCP servers and gateway, invariants, CP-SAT solver, policy gate, saga executor, settings
contracts/       Shared TypeScript API types and captured sandbox JSON fixtures
docs/            Architecture, data model, safety model, design system, plans, quality & ops
scripts/         Local check runners (check.ps1, check.sh)
```

## Documentation

- [Project brief](docs/00_PROJECT_BRIEF.md)
- [Architecture](docs/01_ARCHITECTURE.md)
- [Data model and invariants](docs/02_DATA_MODEL_AND_INVARIANTS.md)
- [Safety and saga](docs/03_SAFETY_AND_SAGA.md)
- [Design system](docs/04_DESIGN_SYSTEM.md)
- [Seed data and evals](docs/05_SEED_DATA_AND_EVALS.md)
- [Master plan (Phases A–B)](docs/07_MASTER_PLAN.md)
- [Plan v3 (Phases C–J)](docs/12_PLAN_V3_REMAINING.md)
- [Git workflow](docs/08_GIT_WORKFLOW.md)
- [Real integrations design](docs/09_REAL_INTEGRATIONS.md)
- [Quality, security, and ops](docs/10_QUALITY_SECURITY_OPS.md)
- [Changelog](CHANGELOG.md) · [Photo credits](CREDITS.md) · [Licence (MIT)](LICENSE)

## Author & Licence

Built solo by [Pawanrudupa](https://github.com/Pawanrudupa). Released under the [MIT License](LICENSE).
