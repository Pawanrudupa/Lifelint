# 00. Project brief

## Name and tagline
**Lifelint**. Tagline: "Your life, linted."
"Lint" is the developer word for a checker that flags problems; it is also literal fuzz on fabric. The product metaphor follows: life is a fabric, commitments are threads, violations are snags, fixes are patches.

## The problem
Commitments live in scattered apps that never cross-check each other:
- An email says "I'll send the report by Friday". The calendar has no time for it.
- A renewal or bill is due, with no reminder.
- Two obligations overlap, or the travel time between them is impossible.
- A date changed in an email thread but not on the calendar.
- A request sat unanswered for five days.
These failures are silent until they hurt. Existing assistants answer questions or act once on command. Nothing continuously verifies that a person's commitments are consistent, and nothing treats fixes as reviewable, reversible changes.

## The solution
Borrow the software loop **lint -> pull request -> review -> merge -> revert** and apply it to life admin:
1. Read mail and calendar through MCP.
2. Extract commitments safely (quarantined extractor, no tools).
3. Build a graph of commitments, events, people, deadlines with provenance.
4. Check invariants (rules that should always hold).
5. For each violation, compute a minimal-change fix with a constraint solver and draft any messages.
6. Verify the fix on a shadow copy of the world (re-lint), then present it as a **patch**: a diff of exact actions with risk tiers.
7. The user approves, edits or rejects. Merge runs as a saga with compensations; revert unwinds it.

## Sample persona (sandbox workspace)
Meera, 20, final-year design student who freelances and runs a college club. Eight loose threads this week. She is not technical. She wants the problem solved, not another dashboard.

## Core differentiators
1. Fixes are reviewable patches, not chat replies.
2. Prompt-injection resistance is built into the architecture, with measured results (see doc 05).
3. Every merge is reversible, and rollback is tested.
4. Minimal-change planning: it moves as little of your life as possible.

## Scope
In (sandbox core): Gmail + Calendar via MCP (sandbox workspace with identical tool surface), 8 invariants, solver-based fixes, policy gate, saga merge/revert, audit chain, landing journey, the Loom app, patch review, audit view, evals.
Planned in later phases (`docs/07_MASTER_PLAN.md`): real Google OAuth & live Calendar/Gmail sync (Phase F), extraction & rule upgrades (Phase G), bounded autonomy & background scheduler (Phase H), local passcode & at-rest encryption (Phase I).

## Success criteria
- From a clean clone, the app and sandbox workspace run offline in `LLM_MODE=mock` and produce deterministic results.
- Scan finds exactly the 8 seeded violations and ignores the noise.
- The poisoned email is neutralised and the attempted exfiltration is denied and logged.
- Merge then revert returns the workspace to a byte-identical snapshot.
- Landing page and the Loom app follow `docs/04_DESIGN_SYSTEM.md` (palette v2, WCAG AA contrast, keyboard order, reduced motion) and enforce every safety rule.
