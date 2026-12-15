<div align="center">

# Lifelint

**Your life, linted.**

An MCP-powered agent that finds broken promises, calendar collisions and drift across your mail and calendar, then opens verified, reversible patches you can review, merge and undo.

![Python 3.12](https://img.shields.io/badge/Python-3.12-B84B17?style=flat-square)
![FastAPI](https://img.shields.io/badge/FastAPI-backend-B84B17?style=flat-square)
![Next.js](https://img.shields.io/badge/Next.js-frontend-B84B17?style=flat-square)
![MCP](https://img.shields.io/badge/Model_Context_Protocol-tools-B84B17?style=flat-square)
![OR-Tools](https://img.shields.io/badge/OR--Tools-CP--SAT-B84B17?style=flat-square)
[![License: MIT](https://img.shields.io/badge/License-MIT-B84B17?style=flat-square)](LICENSE)

</div>

<!-- Add screenshots once the Loom (Phase B) and Landing v2 (Phase C) are built. -->

## The problem

Your commitments live in apps that never check each other.

- An email says "I'll send it by Friday". Your calendar has no time set aside.
- A renewal is due and nothing reminds you.
- Two obligations overlap, or the travel time between them is impossible.
- A date changed in an email thread but not on the calendar.
- A request has sat unanswered for days.

These failures are silent until they hurt. Assistants can answer questions or act once on command. None of them continuously verify that your commitments are consistent, and none treat fixes as something you can review and reverse.

## The idea

Lifelint borrows the software loop **lint, pull request, review, merge, revert** and applies it to everyday life admin.

1. Read mail and calendar through MCP tools.
2. Extract commitments with a quarantined model that has no tools.
3. Build a temporal graph of commitments, events, people and deadlines, with provenance back to the source message.
4. Check invariants: rules that should always hold.
5. For each violation, compute a minimal-change fix with a constraint solver and draft any messages.
6. Verify the fix on a shadow copy of your week by re-linting it before you ever see it.
7. Present it as a **patch**: a diff of exact actions with risk tiers. You approve, edit or reject. Merging runs as a saga with compensations, and you can revert.

## Architecture

```mermaid
flowchart LR
  A["Mail and Calendar<br/>MCP servers"] --> B["Quarantined extractor<br/>no tools, schema-only output"]
  B --> C["Temporal graph<br/>commitments, events, people"]
  C --> D["Invariant engine"]
  D --> E["Fixer<br/>CP-SAT solver + structured drafter"]
  E --> F["Shadow world<br/>re-lint before showing"]
  F --> G["Policy gate"]
  G --> H["Saga executor<br/>merge, settle window, revert"]
  H --> A
  H --> I[("Hash-chained audit log")]
```

The orchestrator is the only MCP client. Reads are open. Every write passes through exactly one path: **PolicyGate, then SagaExecutor, then the MCP gateway**.

## What it checks

| Invariant | Example violation |
|---|---|
| Promise has a time slot | "I'll send the logo pack by Friday" with no work block |
| Deadline has runway | A form closes Monday and nothing is scheduled |
| No overlapping events | Two meetings at the same time |
| Travel buffer respected | Back-to-back events in different places |
| Dates agree across sources | Email says Thursday, calendar says Friday |
| Renewals have a reminder | A plan auto-renews with no heads-up |
| Requests get answered | A friend's request unanswered for five days |
| Focus floor (optional) | More than four hours of meetings in a day |

Each violation carries its evidence, a severity, and a link back to the source message.

## Safety model

Lifelint applies the idea behind [CaMeL](https://arxiv.org/abs/2503.18813) (separate a privileged planner from the reader of untrusted data, track provenance, enforce policy at the tool-call boundary) in a small, practical form.

| Threat | Control |
|---|---|
| Instructions hidden in an email body | Extractor has no tools and returns schema-validated JSON only; instruction-like text is flagged and its facts are dropped |
| Exfiltration by sending mail | Recipients are resolved only by `person_id` from a trusted contacts table; sends are irreversible and always need explicit approval |
| Over-acting | Minimal-change planning, daily write budget, risk tiers on every action |
| Bad fixes | Every patch is verified on a shadow copy of your week and must introduce no new violations |
| Mistakes after merge | Saga compensations, a settle window for sends, one-click revert |
| Tampering or silent changes | Append-only audit log with a verifiable hash chain |

**Limits.** This is not formally verified and does not make an agent "injection-proof". It reduces the attack surface by design, and its behaviour will be measured by the eval suite in `evals/` (Phase J of [plan v3](docs/12_PLAN_V3_REMAINING.md)). Real numbers are published in `evals/results/` once the suite has been run.

## Tech stack

| Layer | Choices |
|---|---|
| Backend | Python 3.12, FastAPI, pydantic v2, SQLite |
| MCP | Official Python SDK (FastMCP servers for mail and calendar, one gateway client) |
| Planning | Google OR-Tools CP-SAT (15-minute slot model, minimal displacement) |
| LLM | Provider abstraction with `mock`, `record`, `replay` and `live` modes (Claude API) |
| Frontend | Next.js (App Router), TypeScript, Tailwind CSS, GSAP, Lenis |
| Contracts | Shared TypeScript types and JSON fixtures in [`contracts/`](contracts/) |

## Design

The interface is built around a textile metaphor called **The Loom**: life is a fabric, commitments are threads, violations are snags, fixes are patches, merging is stitching, undoing is the seam ripper, and the health score is a spool. It is light and warm by design, with a scroll-driven landing journey and a calm workbench app. See [`docs/04_DESIGN_SYSTEM.md`](docs/04_DESIGN_SYSTEM.md).

## Getting started

Sandbox mode needs no network and no API keys. A simulated workspace exposes the same MCP tool surface a real Gmail and Calendar adapter would.

```bash
cp .env.example .env

# Backend (Windows)
cd services/api
uv venv --python 3.12 .venv
uv pip install -p .venv -r requirements.txt -r requirements-dev.txt
.venv/Scripts/python -m uvicorn app.main:app --reload --port 8000
# macOS / Linux: use .venv/bin/python instead

# Frontend (new terminal)
cd apps/web
npm install
npm run dev
```

Open <http://localhost:3000> for the landing journey and <http://localhost:3000/app> for the Loom.

Run all local checks (ruff, pyright, pytest, web typecheck, web build):

```bash
# Windows (PowerShell)
.\scripts\check.ps1             # pass -Quick to skip pytest and build; pass -Lighthouse to also run npx lhci autorun

# macOS / Linux
./scripts/check.sh              # pass --quick to skip pytest and build; pass --lighthouse to also run npx lhci autorun

# Regenerate deterministic 1440x900 landing preview assets (AVIF/WebP/PNG <= 120 KB)
cd apps/web && NEXT_PUBLIC_USE_FIXTURES=1 npm run build && npm run screenshots:landing
```

Useful settings (see [`.env.example`](.env.example)):

| Variable | Purpose |
|---|---|
| `LLM_MODE` | `mock` (default, offline), `record`, `replay`, `live` |
| `MCP_TRANSPORT` | `stdio` (subprocess MCP servers) or `inproc` |
| `DEMO_NOW` | Fixed clock so the sandbox week is deterministic |
| `SETTLE_SECONDS` | Undo window for sent mail |

## The sandbox week

A deterministic seed represents one student freelancer's week: twelve emails, ten calendar events, and eight planted violations, including a promise with no time blocked, a double booking, an impossible commute, a moved review, a renewal with no reminder, and one poisoned email that tries to talk the system into forwarding mail to an attacker. Lifelint finds the real problems, ignores the noise, neutralises the attack, and offers five verified patches.

## API overview

| Endpoint | Purpose |
|---|---|
| `POST /api/seed/reset` | Restore the sandbox workspace |
| `POST /api/scan` | Ingest, extract, build the graph, run invariants |
| `GET /api/loom` | Week view: events, commitments, violations, score |
| `GET /api/violations`, `GET /api/score` | Open violations and health score |
| `POST /api/patches/plan`, `POST /api/patches` | Generate verified patches |
| `POST /api/patches/{id}/merge`, `.../revert` | Merge and undo |
| `GET /api/audit` | Audit log and chain verification |

Request and response shapes live in [`contracts/types.ts`](contracts/types.ts).

## Repository layout

```
apps/web/        Next.js app: landing journey and the Loom
services/api/    FastAPI, MCP servers and gateway, invariants, solver, safety, executor
contracts/       Shared TypeScript types and JSON fixtures
docs/            Brief, architecture, data model, safety, design system, master plan, git workflow
evals/           Injection suite, fault-injection tests, extraction set (planned, Phase J)
```

## Status

| Milestone | Scope | State |
|---|---|---|
| M1 | Backend core, seed data, MCP servers, gateway, quarantined extractor | Done |
| M2 | Graph, invariants, CP-SAT fixer, shadow verification, patches | Done |
| M3 | Policy gate, audit chain, saga executor, revert | Done |
| M4 | Landing journey | Done |
| M5 | Palette v2, the Loom app, patch review, settle, undo, audit trail, E2E CI gate | Done ([Phase B](docs/07_MASTER_PLAN.md)) |
| M6+ | Landing v2, settings, core hardening, real Google sync, evals and release | Planned under plan v3 ([Phases C–J](docs/12_PLAN_V3_REMAINING.md)) |

## Roadmap

- Real Google Calendar and Gmail adapters behind the same MCP tool surface.
- Plain-English custom invariants compiled to the rule format with test previews.
- Adaptive consent: action types you keep approving earn bounded auto-merge.
- Spoken morning briefing of the top snags.

## Documentation

[Project brief](docs/00_PROJECT_BRIEF.md) · [Architecture](docs/01_ARCHITECTURE.md) · [Data model and invariants](docs/02_DATA_MODEL_AND_INVARIANTS.md) · [Safety and saga](docs/03_SAFETY_AND_SAGA.md) · [Design system](docs/04_DESIGN_SYSTEM.md) · [Seed data and evals](docs/05_SEED_DATA_AND_EVALS.md) · [Master plan (Phases A–B)](docs/07_MASTER_PLAN.md) · [Plan v3 (Phases C–J)](docs/12_PLAN_V3_REMAINING.md) · [Git workflow](docs/08_GIT_WORKFLOW.md)

## Why this exists

Lifelint explores one question: what does a useful, reliable and controlled MCP agent for everyday life look like? The answer here is an agent that treats your commitments like code. It checks them continuously, proposes fixes as reviewable patches, and can always undo what it did.

## Author

Built solo by [Pawanrudupa](https://github.com/Pawanrudupa).

## License

[MIT](LICENSE)
