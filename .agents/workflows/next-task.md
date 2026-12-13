---
description: Implement the next unchecked task from docs/12_PLAN_V3_REMAINING.md
---
# Next task
1. Open @docs/12_PLAN_V3_REMAINING.md. Find the first unchecked task (`- [ ]`) in the current phase, or the task id I name (for example `C1` or `E3`).
2. Read the docs it touches. State the task id and your commit plan in five lines (tests come first; up to four atomic commits per task: logic, UI, tests, docs — no `a/b/c` sub-tasks). If the task is marked **STOP**, post a ten-line design note (data flow, failure modes, tests you will write first) and wait for "go" before editing.
3. Make sure you are on the phase branch (create it from an up-to-date `main` if not).
4. Implement only this task. No drive-by edits and no new dependencies without asking.
5. Run `scripts/check` (and the relevant e2e for UI work). Every commit must pass `scripts/check`.
6. Tick the task's checkbox in `docs/12_PLAN_V3_REMAINING.md` in the final commit of the task.
7. Stage only this task's files and commit with a Conventional Commits message, a short body explaining why, and a `Refs: <task id>` footer.
8. Show `git show --stat` for each commit and stop. Push only after approval, and do not start the next task until I say "next".
