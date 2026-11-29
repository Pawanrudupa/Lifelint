---
description: M6. Evals, proof section, record/replay, final QA and demo readiness
---
# M6: evals and polish
1. `evals/run_evals.py` and files per docs/05: extraction metrics, the 12-attack injection suite (naive baseline in `naive_agent.py`, only with `LLM_MODE=live` and a key; otherwise mark `not_run`), fault-injection test across all patches, patch verification rate, solver comparison. Write `evals/results/latest.json` and serve it at `/api/evals/latest`.
2. Never invent numbers. Report real results; mark anything not run.
3. Run `LLM_MODE=record` once (if a key exists) so `replay` works offline. Verify the full demo in `replay` and `mock` with the network off.
4. Final QA: run the 3-minute demo script from docs/05 twice; check landing chapter 6 shows real numbers; check `chainValid`; check clean-clone setup from the README.
5. Cleanup: remove dead code, ensure `.env` is git-ignored, README accurate. Commit `chore(m6): evals and polish`.
