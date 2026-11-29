---
description: M5. The Loom app, patch review, merge and undo animations, audit view
---
# M5: the Loom app
Use `NEXT_PUBLIC_USE_FIXTURES=1` until the API is up; then switch to the live API with no component changes.
1. `src/lib/api.ts` client typed from `contracts/types.ts`, with SSE support for `/api/events`.
2. `/app` WeekLoom: warp-thread grid, events, work blocks, snag pins, right rail of care-label snags, spool header, Scan button with lint-roller animation and live scan messages.
3. `/app/patch/[id]`: StitchPlan, before/after preview toggle, verification label, risk care labels, policy results (allowed / needs OK / denied with reason), Merge / Edit / Reject.
4. The merge moment (2.4s needle-and-thread sequence, then spool and toast) and the seam-ripper undo. Provide reduced-motion fallbacks and button alternatives for any drag.
5. `/app/audit`: hangtags, chain status label, actor filter, suspicious entries highlighted.
6. Add a "Run attack demo" control (calls `/api/dev/attack`) shown only when `NEXT_PUBLIC_DEMO_TOOLS=1`; it renders the policy denial in snag red.
Verify with the browser at 1440/1024: full flow scan -> open patch -> merge -> undo -> audit. Screenshot each state. Commit `feat(m5): loom app`.
