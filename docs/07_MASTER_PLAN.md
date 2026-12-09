# 07. Master plan v2 (about 91 tasks, one prompt and one commit each)

Lifelint is a real product built by one person with no deadline. Plan v1 (310 tasks) was too fine-grained; this version has about 90 tasks. With the commits you already have (M1 to M4), the repository ends near 100 commits, each one a real, tested unit of work.

## How to use it
- **One task = one Antigravity prompt = one commit.** Use `/next-task`. The commit message is the line below, plus a short body and `Refs: <id>`.
- Every commit builds and passes `scripts/check`. Tests go in the same commit as the code.
- Work on branches (`type/<phase>-slug`), open one PR per phase chunk, merge with rebase-and-merge (see `08_GIT_WORKFLOW.md`).
- A phase ends with an **exit gate**. Do not start the next phase until it is met.
- If a task turns out too big for one prompt, split it into two commits and add a sub-id (for example B7a, B7b). Do not skip the tests.

## Product modes
- **Sandbox:** seeded workspace served by our MCP servers. For tests, development and trying the app without connecting an account. Always labelled "Sandbox" in the UI, never presented as real data.
- **Live:** real Google Calendar and Gmail through our MCP servers. Read-only by default; writes only after an explicit opt-in.

## Current state (done)
M1 backend core, M2 lint and fix, M3 safety and saga, M4 landing journey (commit cf1ad41) are pushed. The M5 plan exists but is **parked** until A1 to A6, B1 and B1b are committed.

## Release map
| tag | after |
|---|---|
| v0.1.0 | Phase D (sandbox product with polished landing and Loom) |
| v0.2.0 | F1 to F7, F9, F10, F12 (live read-only) |
| v0.3.0 | all of Phase F and Phase G (live writes, better extraction and rules) |
| v0.4.0 | Phase H |
| v0.5.0 | Phase I |
| v1.0.0 | Phase J |

---

## Phase A. Foundation (6)
- [x] A1 docs(design): adopt the apricot palette v2, imagery rules and new landing sections (merged into `04_DESIGN_SYSTEM.md`)
- [x] A2 chore(repo): add .gitattributes, .editorconfig and MIT LICENSE
- [x] A3 docs(readme): replace README for a solo product project (no event or team wording)
- [x] A4 docs(context): remove event, team, demo and 24-hour wording from AGENTS.md and docs; adopt plan v2 and the workflows (A4a, A4b)
- [x] A5 ci(github): add CI (api, web, secrets), PR template, issue templates and dependabot
- [x] A6 chore(scripts): add scripts/check (PowerShell and bash) and pre-commit config (ruff, whitespace, gitleaks, conventional commits) (A6a, A6b)

**Exit gate:** CI green on main; `scripts/check` passes locally; GitHub settings applied (see `08_GIT_WORKFLOW.md`).

## Phase B. Palette fix and the Loom app (M5) (15)
- [x] B1 fix(ui): move to palette v2: crimson problem colour, remove turmeric and indigo leftovers, consolidate tokens, fix contrast per the contrast audit in `04_DESIGN_SYSTEM.md`
- [x] B1b fix(journey): apply the landing review fixes L1 to L8 from `11_LANDING_REVIEW_FIXES.md` (label sample figures, remove dark and mint panels, align nav, roller counts, hero size, text sizes); split into B1b-1 and B1b-2 if needed
- [x] B2 feat(web): typed API client, error mapping, SSE helper and a store with toasts; fixture and live modes behave identically
- [x] B3 feat(app): app shell and navigation for /app, /app/audit, with spool score and Scan button (sandbox label shown in sandbox mode)
- [x] B4 feat(loom): WeekLoom semantic grid (per-day lists, focusable events, time rows) with event, work-block and reminder rendering
- [x] B5 feat(loom): snag pins and the snag rail (care labels, urgency order, focus and scroll to slot)
- [x] B5c feat(loom): add week navigation and show-this-week links for off-week snags
- [x] B6 feat(scan): scan flow with lint-roller animation and live progress labels from SSE
- [x] B7 feat(patch): patch list and review layout with StitchPlan, verification label and policy badges
- [x] B8 feat(api): server-computed patch preview (projected week from the shadow world) and its before and after UI
- [x] B9 feat(patch): action edit drawer with validated inputs
- [x] B10 feat(patch): merge flow with needle-and-thread animation driven by the server response, stale (409) and denial handling (merging changes the week, so the other patches become stale: after a merge, re-plan automatically; the next fix in the queue is the primary action)
- [x] B11 feat(patch): settle countdown from the server due time, with cancel
- [x] B12 feat(patch): undo with the seam ripper and recovery messages for sent mail
- [x] B12b feat(api): expose a read-only trusted people display map (id to name) and show real names in drafts, counterparties and audit entries (requires small backend route and contract change)
- [x] B13 feat(audit): audit page with chain status, actor filter and suspicious highlighting; fixture mode shows a "sample data" label (note: `user.reject` is not currently emitted; a future reject feature would add the event)
- [x] B14 feat(ux): empty, loading and error states in plain language
- [ ] B15 test(web): Playwright e2e on fixtures and on the live API (scan, patch, merge, undo, safety check), axe checks and reduced-motion run
- [ ] B16 chore(ci): fix the Playwright webServer hang on Windows with a small Node runner (no gracefulShutdown option exists on Windows)

**Exit gate:** the full flow works in the browser and in e2e on both fixture and live backends; zero serious axe violations; palette audit passes.

## Phase C. Landing v2: photographs, new sections, motion (12)
- [ ] C1 feat(assets): add the curated photo set with CREDITS.md and an optimisation script (AVIF and WebP, sizes, blur placeholders)
- [ ] C2 feat(ui): Photo component (next/image, warm grade, stitched or deckled mask, caption label)
- [ ] C3 feat(journey): hero collage with parallax photos and line-by-line headline reveal
- [ ] C4 feat(journey): chapter backdrops from weave textures and a scroll-linked background wash
- [ ] C5 feat(journey): "see a snag" section: type a promise and watch it become a thread (labelled as an illustration, not your data)
- [ ] C6 feat(journey): before and after week compare slider
- [ ] C7 feat(journey): rules gallery with flip care-label cards for the checks
- [ ] C8 feat(journey): safety section with the suspicious-email interactive
- [ ] C9 feat(journey): privacy section with an honest data-flow diagram (what leaves your computer in each mode)
- [ ] C10 feat(journey): comparison table, honest status strip (what works today), FAQ accordion and footer with photo credits
- [ ] C11 feat(motion): scroll-velocity marquee, count-up stats from fixtures, magnetic CTA, view transition into /app
- [ ] C12 feat(journey): product preview section with real Loom screenshots in a browser frame

**Exit gate:** every new section works with keyboard and reduced motion; image budget met; no claim on the page is untrue for the current state of the product.

## Phase D. Landing quality, settings and release v0.1.0 (3)
- [ ] D1 test(web): landing Playwright tests (desktop, tablet, 390 px, reduced motion, CPU throttle), axe, Lighthouse budgets
- [ ] D2 feat(settings): timezone, working hours, scan window and rule toggles (UI and API)
- [ ] D3 docs(readme): screenshots, status table, CHANGELOG, tag v0.1.0

## Phase E. Core hardening (7)
- [ ] E1 refactor(domain): injected Clock and UTC storage with timezone conversion at the edges (settle already uses the real UTC Clock from app/clock.py; E1 should extend this Clock across the remaining domain/routes)
- [ ] E2 feat(db): migration runner, baseline migration and a migration for real-world calendar and mail fields (note: replace inline ALTER TABLE migrations (sends.scheduled_at) with the versioned runner; audit payloads never contain email addresses; migration must not rewrite existing audit rows)
- [ ] E3 feat(logging): structured logs with request ids and a redaction filter; error taxonomy and uniform errors
- [ ] E4 feat(executor): write-ahead merge journal and startup recovery for patches left merging (patch stuck at merging, steps applied without compensation ids, crash between the workspace write and the compensation record)
- [ ] E5 feat(settle): persistent settle queue; never send late silently (a background finaliser must send due messages even when nobody is looking at the page (real Gmail sends must not wait for a page view). Re-approval past tolerance)
- [ ] E6 test(core): property-based saga and solver tests, policy table tests, audit tamper tests, coverage gate of 90 percent on safety and executor
- [ ] E7 feat(contracts): generate TypeScript types from OpenAPI with a CI drift check (type GET /api/patches/{id}/settle with a Pydantic response_model; remove scoreIsStub from ScanResponse if always false; GET /api/loom should return days for the requested range, not the demo week)

**Exit gate:** merge is crash-safe (tested); UTC everywhere; migrations apply to empty and existing databases; contracts generated.

## Phase F. Real Google integration (12)
- [ ] F1 refactor(adapters): WorkspaceAdapter, SandboxAdapter and a shared contract test suite
- [ ] F2 docs(google): Cloud project, consent screen and test-user guide including the 7-day Testing expiry
- [ ] F3 feat(auth): OAuth code flow with state and PKCE (loopback), incremental scopes (read-only first)
- [ ] F4 feat(auth): encrypted token vault, refresh handling, invalid_grant detection, disconnect and revoke
- [ ] F5 feat(ui): Connect Google screen (scopes in plain language), mode switch with confirmation, reconnect banner
- [ ] F6 feat(gcal): list calendars, full sync with singleEvents, incremental syncToken with 410 fallback, event mapping (all-day, status, transparency, attendees)
- [ ] F7 feat(gcal): create, move and delete only Lifelint-tagged events with etag preconditions and sendUpdates none; policy rules P9 and P10
- [ ] F8 feat(gmail): full sync with filters and history incremental sync with 404 fallback
- [ ] F9 feat(gmail): MIME parsing, HTML to text, quote and signature stripping, bulk-mail filter
- [ ] F10 feat(gmail): threaded reply drafts, send through the settle queue, delete drafts and cancel
- [ ] F11 feat(sync): rate limiting, backoff and resumable sync jobs
- [ ] F12 test(google): recorded-response fixtures, opt-in live tests and a script to seed a dedicated test Google account

**Exit gate:** read-only sync works on the test account (v0.2.0); E4 (merge journal and crash recovery) must be done before any real Google write; writes, undo and policy verified live (v0.3.0).

## Phase G. Extraction and invariants v2 (9)
- [ ] G1 refactor(llm): versioned prompts, strict structured output, response cache and a per-scan cost cap (do not send sampling parameters; check each model's parameters in Anthropic's docs; read text content blocks by type (already done in call_json; add a test with a thinking block first), check stop_reason and raise a clear truncation error instead of a JSON error, disable adaptive thinking or set effort for extraction, and size max_tokens accordingly)
- [ ] G2 feat(extract): deterministic date resolver; English, Hindi and Hinglish handling
- [ ] G3 feat(privacy): redaction of OTPs, cards and phone numbers; sender and label allow and deny lists; local-only heuristic mode
- [ ] G4 feat(extract): confidence thresholds, feedback labels and an extraction review screen
- [ ] G5 test(extract): seeded synthetic email generator, labelled set and metrics script; 40-attack injection regression
- [ ] G6 feat(invariants): recurrence, declined and transparent events, all-day, multiple calendars, per-weekday working hours, DST-safe time
- [ ] G7 feat(violations): stable fingerprints, lifecycle (new, ongoing, resolved, snoozed, dismissed) and dismiss with reasons
- [ ] G8 feat(invariants): payment reminder, waiting-on, focus-floor rules and the declarative custom rule format with preview
- [ ] G9 test(invariants): scenario suite, fuzzing, empty-world property and a six-month performance benchmark

**Exit gate:** measured extraction precision and recall; no email content in logs; violation ids stable across scans.

## Phase H. Fixer v2, autonomy, background operation (8)
- [ ] H1 feat(prefs): preferences (focus windows, no-meeting days, buffers) as soft constraints in the solver
- [ ] H2 feat(solver): split blocks, ranked alternatives, joint planning of all open violations and explanations
- [ ] H3 feat(drafts): tone profiles and edit-before-create
- [ ] H4 feat(autonomy): trust ladder per action type, bounded promotion, automatic demotion, kill switch and settings UI; tests that irreversible actions never auto-merge
- [ ] H5 feat(jobs): scheduler with locking, backoff, circuit breaker and restart recovery; publish real scan progress events from the running job (a background finaliser must send due messages even when nobody is looking at the page (real Gmail sends must not wait for a page view))
- [ ] H6 feat(notify): in-app inbox, browser notifications with quiet hours, local daily summary
- [ ] H7 feat(ops): health, ready and status endpoints, sync panel, retention cleanup with audit checkpoints
- [ ] H8 test(jobs): crash, restart and one-week soak tests on the test account

## Phase I. Security and privacy (7)
- [ ] I1 docs(security): updated threat model (STRIDE and LLM-specific)
- [ ] I2 feat(auth): local passcode login, sessions, CSRF, secure cookies, CORS allowlist, security headers, rate limits
- [ ] I3 feat(security): encrypt message bodies at rest and a master key rotation procedure
- [ ] I4 feat(privacy): first-run consent screen, data export, delete-all and a privacy notice
- [ ] I5 test(security): log redaction tests, API fuzzing, extended injection and tool-poisoning suite
- [ ] I6 feat(mcp): pin tool descriptions by hash, alert on change, per-tool scopes and read-only server mode
- [ ] I7 ci(security): gitleaks, pip-audit, npm audit, CodeQL, lockfiles, licence check, SBOM, and the completed security checklist

## Phase J. Evals, packaging, documentation, release (11)
- [ ] J1 feat(evals): harness with seeds and result schema; extraction, invariant and solver benchmarks
- [ ] J2 feat(evals): 40-attack injection benchmark with a naive baseline and ablations
- [ ] J3 feat(evals): exhaustive saga fault-injection report, latency and cost per scan
- [ ] J4 feat(evals): report generator, nightly replay run in CI, landing and README read the published results
- [ ] J5 build(docker): Dockerfiles, compose, Windows run script, backup and restore, upgrade test
- [ ] J6 ci(release): build and push images on tag; GitHub release with changelog and SBOM
- [ ] J7 docs(user): getting started, violations, patches, Google connection, privacy
- [ ] J8 docs(admin): configuration reference and deployment guide (HTTPS, redirect URIs)
- [ ] J9 docs(arch): final architecture, ADR backfill and API reference
- [ ] J10 docs(readme): final README with results table and the AI-assisted workflow disclosure
- [ ] J11 chore(release): finalise changelog, tag v1.0.0, social preview

## Stretch backlog (issues labelled `stretch`)
Outlook and Microsoft Graph adapter; Todoist and Notion adapters through MCP; spoken morning briefing; multi-user; natural-language custom rules; map-based travel time; CalDAV; mobile app.

## Risk register
| risk | mitigation |
|---|---|
| Refresh tokens expire after 7 days while the OAuth app is in Testing | Publish unverified for personal use or reconnect weekly; handle invalid_grant (F4, F5) |
| Warm palette blurs "brand" and "problem" colours | Crimson problem colour plus knot shape and label, never colour alone (B1) |
| Photos slow the landing page | Image budget, AVIF and WebP, lazy loading, one priority image (C1, C2, D1) |
| Calendar damage by a bad merge | Tagged events only, etags, undo, merge journal, read-only by default |
| Low extraction accuracy or false positives | Deterministic dates, confidence thresholds, feedback, measured evals (G, J) |
| Gmail history gap | 404 means full resync; scans at least weekly (F8, H5) |
| Landing claims run ahead of the product | Honest status strip; sandbox labelled (C10, B3) |
