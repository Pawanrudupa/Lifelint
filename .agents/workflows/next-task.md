---
description: Implement the next unchecked task from docs/07_MASTER_PLAN.md as one atomic commit
---
# Next task
1. Open @docs/07_MASTER_PLAN.md. Find the first unchecked task (`- [ ]`) in the current phase, or the task id I name (for example B7).
2. State the task id and the exact commit message. Read the docs it touches. If the task cannot be finished well in one commit, propose a split (B7a, B7b) with messages and wait for my OK.
3. Make sure you are on the phase branch (create it from an up-to-date main if not).
4. Implement only this task. No drive-by edits and no new dependencies without asking.
5. Run `scripts/check` (and the relevant e2e for UI work). Everything must pass.
6. Tick the task's checkbox in the plan.
7. Stage only this task's files and commit with the exact planned message, a short body explaining why, and a `Refs: <task id>` footer.
8. Show `git show --stat` and stop. Do not start the next task until I say "next".
