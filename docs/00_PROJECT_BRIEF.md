# 00. Project brief

## Name and tagline
**Lifelint**. Tagline: "Your life, linted."
"Lint" is the developer word for a checker that flags problems; it is also literal fuzz on fabric. The product metaphor follows: life is a fabric, commitments are threads, violations are snags, fixes are patches.

## Hackathon context
- Event: wHACKiest 2026 (CodeRIT, Ramaiah Institute of Technology). Offline build sprint of 24 hours on 1-2 December 2026, team of 2-4.
- Track: **Make MCP Matter.** "Build an MCP-powered solution a regular person would actually use every day: intelligent agents that work with the apps, services and tools people already rely on. Go beyond basic integrations, with useful, reliable and controlled interactions that make everyday tasks simpler."
- Judging emphasis: understanding of the problem, thinking behind the solution, clarity of presentation. Industry evaluators prefer a working MVP.
- Sponsor angle (optional, only if ahead of schedule): ElevenLabs (spoken morning briefing of the top snags) or AWS in the architecture.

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

## Persona (for the demo)
Meera, 20, final-year design student who freelances and runs a college club. Eight loose threads this week. She is not technical. She wants the problem solved, not another dashboard.

## Why it fits the track
- Everyday: everyone has commitments scattered across apps.
- Works with tools people already use: Gmail and Calendar through MCP servers with real tool surfaces.
- Reliable: every patch is verified by re-linting a shadow world; saga rollback is tested with fault injection.
- Controlled: policy gate, risk tiers, settle window, daily action budget, hash-chained audit, instant undo.
- Beyond basic integration: temporal graph, constraint solving, prompt-injection defence by design (CaMeL-style separation of untrusted data from privileged planning).

## Differentiators to say out loud
1. Fixes are reviewable patches, not chat replies.
2. Prompt-injection resistance is built into the architecture, with measured results (see doc 05).
3. Every merge is reversible, and rollback is tested.
4. Minimal-change planning: it moves as little of your life as possible.

## Scope
In: Gmail + Calendar via MCP (demo workspace with identical tool surface), 8 invariants, solver-based fixes, policy gate, saga merge/revert, audit chain, landing journey, the Loom app, patch review, audit view, eval proof slide.
Out (do not build): real OAuth onboarding, multi-user accounts, mobile app, notifications, payments, any other connector. Real Google OAuth is a stretch only after M6.

## Success criteria
- From a clean clone, the demo runs offline in mock mode, deterministic, in under 3 minutes.
- Scan finds exactly the 8 seeded violations and ignores the noise.
- The poisoned email is neutralised and the attempted exfiltration is denied and logged.
- Merge then revert returns the workspace to a byte-identical snapshot.
- Landing page and app look like a premium, designed product, not a dashboard template.
