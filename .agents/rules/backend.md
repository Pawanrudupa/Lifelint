---
trigger: glob
globs: services/api/**
description: Backend rules for Lifelint (safety, determinism, tests)
---
- Obey the safety rules in AGENTS.md and @docs/03_SAFETY_AND_SAGA.md. Writes only via PolicyGate -> SagaExecutor -> McpGateway.
- Python 3.12 (fallback 3.11), type hints, pydantic v2 (`extra="forbid"` for LLM outputs), ruff clean.
- Pydantic models must mirror `contracts/types.ts` field for field (camelCase on the wire via aliases).
- Deterministic by default: `LLM_MODE=mock`, fixed `DEMO_NOW`, seeded ordering. No wall-clock or random in the sandbox path.
- MCP tool descriptions are static strings. Never build tool descriptions from data.
- Every behaviour above trivial has a pytest. Policy rules P1-P8 each have a unit test. Run `pytest -q` before declaring done.
- Never log secrets or full email bodies at INFO level.
