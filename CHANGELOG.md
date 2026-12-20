# Changelog

All notable changes to Lifelint are documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/), and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [Unreleased]

- Core hardening (Phase E: injected clock, versioned SQL migrations, crash-safe merge journal, and background send finaliser).
- Real Google Calendar and Gmail integration (Phase F: read-only OAuth sync first, then Lifelint-tagged writes).

## [0.1.0] - 2026-12-16

First public sandbox release. Today Lifelint runs offline on a deterministic sample week; no real mail or calendar accounts are connected yet.

### Added

#### App & Week Loom
- Added the `/app` workbench with `AppShell`, spool health score meter, open snag severity counts, `Sandbox` and `Sample data` chips, and keyboard-accessible navigation across Week Loom, Audit, Settings, and Story.
- Added the Week Loom 15-minute calendar grid with events, work blocks, reminders, pinned snag markers, snag rail, week navigation (`Previous week`, `This week`, `Next week`), and jump links for off-week snags.
- Added the scan flow state machine with lint-roller sweep, step-by-step disclosure, and single polite live-region announcements.
- Added fix planning and the `/app/patch/[id]` review page with ordered stitch plan, risk tiers, read-only Before/After week preview (`POST /api/patches/{id}/preview`), and inline step editing with server-side re-testing (`POST /api/patches/{id}/preview` with edits).
- Added merge execution with approval gating for immovable events and irreversible sends, needle-and-thread progress tied to the server response, automatic re-planning (`POST /api/patches/replan`), `409` stale-plan recovery, and seam-ripper undo for calendar changes (`POST /api/patches/{id}/revert`).
- Added real-clock settle countdown (`GET /api/patches/{id}/settle`, 20 s default) for simulated outgoing mail with cancellation inside the window and reload-consistent `Sent` / `Cancelled` states.
- Added a read-only trusted people display map (`GET /api/people`) so counterparties, drafts, and audit entries display contact names rather than raw email addresses.
- Added shared plain-language state components (`EmptyState`, `ErrorState`, `LoadingSkeleton`, `StaleBanner`, `OfflineBanner`) and `/app` error and not-found boundaries across all views.

#### Audit trail
- Added `/app/audit` with actor filter chips (`All`, `You`, `System`, `Reader`, `Policy`, `Executor`), debounced search, `Needs attention` filter, pagination (`Show older`), deep links (`/app/audit?patch=...`), and collapsible `Technical details` showing short fingerprints and raw event names.
- Added server-reported `firstBrokenSeq` on `GET /api/audit` so the audit page honestly renders `Chain verified.`, `Chain broken at entry N.` on SQLite tamper, or `Sample data. This chain is not verified.` in fixture mode.
- Removed raw email addresses from policy denial reasons and audit payloads, verified by a full-session audit payload scan test.

#### Settings
- Added typed settings persistence (`GET /api/settings`, `PUT /api/settings`, `POST /api/settings/reset`) with `settings_version`, pydantic validation, per-field `422` errors, `settings.changed` audit entries, and automatic `graph_version` bumps + patch superseding on rule, working-hour, or timezone changes.
- Wired all eight invariants, severity inputs, OR-Tools CP-SAT solver working hours/days off, week boundaries, and web display timezone formatting to the settings store.
- Added `/app/settings` with searchable timezone selector, per-weekday working hours (15-minute steps, day-off toggles, `Copy to weekdays`), look-ahead horizon (`mailLookbackDays` tagged `Planned`), per-rule toggles and thresholds, dirty-state warning, inline two-step reset confirmation, and post-save `Scan again` prompt.

#### Landing journey
- Built the editorial textile landing page (`/`) in palette v2 (cotton, paper, ink, apricot fills, crimson snags paired with knot icon and text, healed green for resolved states only) with scroll-driven story chapters.
- Added the client-side **See a snag** interactive illustration (fixed rules, zero network requests) and the accessible **Before / After** sample week compare slider.
- Added lazy-loaded trust sections driven by a typed capability registry (`Works today` vs `Planned`): privacy data-flow diagram (hosted redacted, local model, heuristics-only — all tagged `Planned`), factual category comparison table, 8-question accessible FAQ accordion, honest status strip, and footer links (`GitHub`, `Docs`, `Licence (MIT)`, `Photo credits`).
- Added the guarded motion pack: scroll-velocity marquee with keyboard pause/play control, count-up sample stats, pointer-only magnetic primary button, progressive View Transitions API navigation into `/app`, and scroll-linked background wash with verified `>= 4.5:1` contrast and reduced-motion alternatives.
- Added deterministic `1440x900` AVIF/WebP/PNG product preview captures (`npm run screenshots:landing`) rendered in an accessible browser-frame tablist.

#### Safety & backend core
- Built the FastAPI + SQLite backend with a deterministic seeded sandbox week (12 emails, 10 calendar events, 8 planted violations, 1 prompt-injection email) and FastMCP mail and calendar servers (`stdio` and `inproc` transports) behind a single `McpGateway`.
- Implemented the tool-less quarantined extractor returning schema-validated JSON only, with prompt-injection flagging that drops untrusted facts.
- Implemented eight invariant rules (`PROMISE_HAS_SLOT`, `DEADLINE_RUNWAY`, `NO_OVERLAP`, `TRAVEL_BUFFER`, `DATE_CONSISTENCY`, `RENEWAL_REMINDER`, `UNANSWERED_REQUEST`, optional `FOCUS_FLOOR`), the Google OR-Tools CP-SAT minimal-displacement solver, and shadow-world re-verification before surfacing fixes.
- Enforced a single write path (`PolicyGate -> SagaExecutor -> McpGateway`) with executor write tokens, `person_id`-only recipients, daily write budget, saga compensations, and SHA-256 hash-chained audit logging.
- Defined shared TypeScript API contracts and captured sandbox JSON fixtures in `contracts/`.

#### CI, testing & release hygiene
- Added GitHub Actions workflows for `api` (Ruff, Pyright strict on `safety/` and `executor/`, Pytest), `web` (ESLint, Prettier, `tsc`, Vitest in `UTC` and `Asia/Kolkata`), `secrets` scan, sharded `web-quality` (`web-quality-1`, `web-quality-2`, aggregate `web-quality`), and `e2e-live` against real `uvicorn` and temporary SQLite.
- Added Playwright E2E coverage including the canonical golden path (fixture, live, keyboard-only, reduced-motion, and 390 px), error-state route mocks, full-route axe accessibility sweep, enforced Linux visual regression baselines (`maxDiffPixelRatio: 0.01`), and 3-run median Lighthouse CI (`>= 0.95`).
- Added cross-platform Playwright server management (`apps/web/scripts/run-playwright.mjs`), manual Linux baseline regeneration workflow (`.github/workflows/update-visual-baselines.yml`), local check scripts (`scripts/check.ps1`, `scripts/check.sh`), pre-commit configuration, grouped Dependabot config, and MIT `LICENSE`.

[Unreleased]: https://github.com/Pawanrudupa/Lifelint/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/Pawanrudupa/Lifelint/releases/tag/v0.1.0
