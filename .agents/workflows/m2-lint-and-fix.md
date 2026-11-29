---
description: M2. Graph, invariants, CP-SAT fixer, shadow verification, patch endpoints
---
# M2: lint and fix
Read docs/02 again. Plan first.
1. `graph/builder.py`: build nodes/edges and increment graph_version.
2. `invariants/`: implement the 7 required rules (FOCUS_FLOOR only if time). One class per rule, each with unit tests using the seed week.
3. Scan must find exactly the 8 expected violations and ignore noise. Add severity and health score.
4. `fixer/solver.py`: OR-Tools CP-SAT per docs/02 (15-minute slots, fixed intervals, movable shift variables, objective). Add tests: feasible, infeasible (returns a "no slot" draft), minimal displacement.
5. `fixer/drafts.py`: structured-facts-only drafter (mock templates in mock mode).
6. `fixer/shadow.py`: apply actions to an in-memory copy, re-run invariants, fill `verification`.
7. `fixer/grouping.py`: produce the 5 expected patches.
8. Routes: `/api/loom`, `/api/violations`, `POST /api/patches`, `GET /api/patches/{id}`, `/api/score`.
Checks: all tests green; every patch has `introduces == []`; JSON matches `contracts/types.ts`. Commit `feat(m2): invariants, solver, patches`.
