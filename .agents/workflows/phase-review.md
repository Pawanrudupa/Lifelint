---
description: End-of-phase review, exit gate check, changelog and pull request
---
# Phase review
1. List every task in the current phase and whether it is ticked. Stop and ask if any are not.
2. Run all checks: `scripts/check`, the full pytest suite with coverage, web lint, types, build and e2e.
3. Verify the phase's exit gate in @docs/07_MASTER_PLAN.md item by item and report evidence for each.
4. Update CHANGELOG.md under Unreleased (Added, Changed, Fixed, Security).
5. Re-read the safety rules in AGENTS.md and confirm none are weakened (show tests and code paths as evidence).
6. Push the branch and open a pull request with `gh pr create` using the PR template; list the commits.
7. Say whether a release tag is due per the release map. Do not tag without my approval.
