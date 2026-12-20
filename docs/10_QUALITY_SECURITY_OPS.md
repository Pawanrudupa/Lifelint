# 10. Quality, security and operations

## Definition of done (every task)
- Behaviour works and is covered by tests in the same commit.
- `scripts/check` passes: ruff (lint and format), pyright, pytest, eslint, tsc and the web build as relevant.
- No safety rule from `AGENTS.md` and `03_SAFETY_AND_SAGA.md` is weakened.
- User-visible change: docs and `CHANGELOG.md` updated.
- UI: checked at 1440, 1024 and 390 px, keyboard-only and with reduced motion.
- Commit message is the planned line plus a `Refs:` footer with the task id.

## Test strategy
| layer | tools | focus |
|---|---|---|
| Unit | pytest, hypothesis | invariants, solver, policy, saga, parsers, date resolver |
| Contract | adapter contract suite, OpenAPI drift check | sandbox and Google adapters behave identically; types do not drift |
| Integration | pytest with sandbox MCP servers | scan, patch, merge, revert flows |
| Recorded API | respx fixtures | Google calls, 429, 404, 410, invalid_grant |
| E2E | Playwright | scan, patch, merge, undo; reduced motion; keyboard |
| Accessibility | axe-core in e2e | zero serious violations |
| Visual | Playwright snapshots | design-system fidelity |
| Security | gitleaks, pip-audit, npm audit, CodeQL, Schemathesis, injection suite | see checklist below |
| Eval | `evals/` harness | published, reproducible numbers |
Coverage: at least 90 percent on `safety/` and `executor/` (CI gate), at least 80 percent elsewhere in the backend.
Determinism: injected clock, seeded generators, fixed sandbox week.

### Playwright E2E coverage matrix
Every browser test uses the shared `apps/web/tests/fixtures.ts` guard (failing on `console.error`, uncaught `pageerror`, aborted/failed requests, and non-local network calls). `web-quality` runs on every PR (`push` to `main` and `pull_request`), and becomes a required merge check after three consecutive green PR runs; `e2e-live` runs on pull requests (non-required, 12 minute timeout, one retry).

| Journey / state | Fixture suite (`test:e2e`) | Live suite (`test:e2e:live`) |
| --- | --- | --- |
| Landing journey, product preview, motion pack, 404 boundaries, typography | `journey.spec.ts`, `motion-pack.spec.ts`, `landing-gate.spec.ts`, `axe-sweep.spec.ts` | — |
| App shell, navigation, Week Loom, snags, scan SSE | `app-shell.spec.ts`, `devtools-app-shell.spec.ts`, `week-loom.spec.ts`, `snags.spec.ts`, `scan-flow.spec.ts`, `week-navigation.spec.ts` | Covered in `patch-merge-live.spec.ts` |
| Fix review, inline edits, shadow test, policy denial | `patch-review.spec.ts` | Covered in `patch-merge-live.spec.ts` |
| Merge, auto-replan (`p_006..p_009`), 409 stale, double-click guard | `patch-merge.spec.ts` | `patch-merge-live.spec.ts` |
| Settle window countdown, cancel inside window, expiry race (`Sent`) | `settle-countdown.spec.ts` | `patch-merge-live.spec.ts` |
| Seam-ripper undo, sent-mail lock, 409/recovery | `patch-undo.spec.ts` | `patch-merge-live.spec.ts` |
| Trusted people display map (no leaked IDs or emails) | `people-names.spec.ts` | `patch-merge-live.spec.ts` |
| Audit trail (sample vs `Chain verified.` vs SQLite tamper `Chain broken at entry N.`) | `audit-trail.spec.ts` (`sample`) | `patch-merge-live.spec.ts` (`verified` + `broken`) |
| Settings (timezone, working hours, look-ahead, rule toggles, validation, reset, keyboard, `390`, axe) | `settings.spec.ts`, `error-states.spec.ts` (failed save) | `patch-merge-live.spec.ts` (live invariants + OR-Tools working hours) |
| Offline banner, 404/409/500/slow states, partial loads, `/app/error.tsx` | `error-states.spec.ts` | Partial (409/error recovery) |
| Golden path (`1440`, keyboard-only, reduced-motion, `390`) | `golden-path.spec.ts` | `patch-merge-live.spec.ts` (`1440` + `390` + tamper last) |
| Axe WCAG A/AA sweep across all routes/states (`1440` & `390`) | `axe-sweep.spec.ts`, `error-states.spec.ts` | `patch-merge-live.spec.ts` (`audit` verified & broken) |
| Visual screenshot baselines (`1440` & `390`) | `visual.spec.ts` (`test:visual`) | — |

### Updating Linux visual baselines
`playwright.config.ts` enforces `maxDiffPixelRatio: 0.01`. Linux baselines live under `apps/web/tests/__snapshots__/linux/` separately from `win32/` so host font differences never invalidate CI.

1. Run `.github/workflows/update-visual-baselines.yml` (`workflow_dispatch` on `ubuntu-latest`) or download `linux-visual-snapshots` from a PR run.
2. Pull the artifact locally without touching `win32/`:
   ```bash
   gh run download <run-id> -n linux-visual-snapshots -D apps/web/tests/__snapshots__/linux
   ```
3. Inspect any updated PNG diffs, commit the `linux/` snapshots, and run `web-ci.yml` without `--update-snapshots` once every visual test has a committed Linux baseline.

## Performance budgets (measure, then adjust)
- Scan of 500 messages and 6 months of events in replay mode: under 30 seconds on a laptop.
- Invariant run on 6 months of data: under 1 second.
- Solver: under 2 seconds per patch.
- API p95 under 300 ms for read endpoints.
- Landing: Lighthouse performance 90 or more on desktop; JavaScript under 250 KB gzipped excluding fonts; no layout shift from fonts.

## Security checklist (tick or write an accepted exception)
- [ ] Threat model current (STRIDE plus LLM-specific: injection, tool poisoning, over-agency, data leakage).
- [ ] Single write path enforced and tested; no module other than the executor calls MCP write tools.
- [ ] Recipients only by trusted `person_id`; no raw addresses from message bodies.
- [ ] Policy rules P1 to P10 each have tests with human-readable denials.
- [ ] Audit chain verifies; tampering detected; no content or secrets in audit entries.
- [ ] Tokens encrypted at rest; master key never in the repo; revoke works.
- [ ] Message bodies encrypted at rest and purged by retention.
- [ ] Local login, CSRF, secure cookies, CORS allowlist, security headers, rate limits.
- [ ] No secrets, tokens, bodies or addresses in logs (tested).
- [ ] Prompt-injection suite (40 attacks) passes in CI; ablations recorded.
- [ ] MCP tool descriptions are static and pinned by hash; changes alert.
- [ ] Dependencies pinned with lockfiles; audit reports reviewed; licences checked; SBOM published.
- [ ] Data export and delete-all verified.
- [ ] Consent screen states exactly what is sent to the LLM provider.

## Observability and operations
- Structured JSON logs with request ids; redaction filter on by default.
- `/health` (liveness), `/ready` (database, adapter and scheduler), `/status` (last sync, queue depth, token state).
- Optional metrics endpoint and OpenTelemetry tracing (off by default).
- Backups: SQLite online backup command; restore tested; upgrade test from the previous release database.
- Migrations are forward-only, tested on empty and populated databases.

## Accessibility and UX
WCAG AA contrast; every drag has a button alternative; visible focus; `aria-live` for scan messages and toasts; `prefers-reduced-motion` respected; plain-language errors that say what happened and what to do; colour is never the only signal.

### Landing scroll FPS check (`motion-pack.spec.ts`)
- In CI (`CI=true`), the scripted-scroll test under 4x CPU throttle keeps the strict **median >= 40 fps** gate across three passes (plus the **<= 200 ms** long-task limit).
- On local developer machines (where background apps and Windows/macOS scheduling jitter can swing single runs between ~32 and 46 fps), the test logs all three passes and their median and defaults to failing below **30 fps**. Override locally with `SCROLL_FPS_MIN=40` to run the exact CI threshold.

## Release checklist
1. All tasks for the release ticked; exit gate met.
2. `CHANGELOG.md` updated; version bumped.
3. Full test run including e2e and recorded-API suites; eval numbers regenerated if affected.
4. Tag `vX.Y.Z`; GitHub release created; images built.
5. README status table and results updated.
