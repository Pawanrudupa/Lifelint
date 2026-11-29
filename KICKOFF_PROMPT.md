# Antigravity kickoff: Lifelint

## 1. One-time setup (10 minutes)
1. Create the repo and copy this folder in:
   ```
   mkdir lifelint && cd lifelint && git init
   # copy all files from this pack into the folder, then:
   git add . && git commit -m "chore: add project context and rules"
   gh repo create lifelint --private --source=. --push   # or create it on GitHub and add the remote
   ```
2. Open the `lifelint` folder in Antigravity. It auto-loads `AGENTS.md` (always on) and `.agents/rules/*.md`. Open the Customizations panel (the "..." menu in the agent panel) and confirm you see the two rules and six workflows. If a rule is flagged for its frontmatter, re-create it in the panel with the same content.
3. Choose **Planning** mode for milestone work. Set terminal policy to "Review-driven" so commands that install packages or run servers ask first. Pick the strongest available model for M2/M3 (solver and safety logic) and a faster one for UI polish.
4. Add `.env` from `.env.example` (leave `ANTHROPIC_API_KEY` empty to start; mock mode needs no key).

## 2. Two parallel agents (Agent Manager)
Open the Agent Manager and start two conversations in the same workspace.

### Agent A (backend lane): paste this
```
You are building the backend of Lifelint for a 24-hour hackathon. First read AGENTS.md and docs 00, 01, 02, 03, 05, 06 in full (use @ to attach them). Summarise the architecture and the seven safety rules back to me in 10 lines, then produce an Implementation Plan artifact for milestone M1 only. Do not write code until I approve the plan. Constraints: Python 3.11, FastAPI, FastMCP servers with a real MCP tool surface, SQLite, OR-Tools CP-SAT, LLM_MODE=mock by default, deterministic seed from docs/05, extractor LLM has no tools, all writes only through PolicyGate -> SagaExecutor -> McpGateway. Frontend and backend share contracts/types.ts and contracts/fixtures; do not change those without telling me. When the plan is approved, run /m1-backend-core, verify with pytest, then wait for me before /m2-lint-and-fix.
```

### Agent B (frontend lane): paste this
```
You are building the frontend of Lifelint for a 24-hour hackathon. First read AGENTS.md, docs 00 and 04, and contracts/types.ts plus contracts/fixtures (use @ to attach). Before any code, write a short design plan (palette, type, layout concept with ASCII wireframes, principles) and review it against the "Review against defaults" section of docs/04; tell me what you changed. Then produce an Implementation Plan artifact for milestone M4 and wait for my approval. Constraints: Next.js App Router, TypeScript strict, Tailwind, GSAP + ScrollTrigger, Lenis, light theme only, premium scroll-driven journey, the textile metaphor in docs/04, hand-authored inline SVG illustrations, no dark mode, no emoji, no generic SaaS cards. Use NEXT_PUBLIC_USE_FIXTURES=1 so you never block on the backend. After approval run /m4-journey-landing, then screenshot at 1440 and 390 with the browser and show me the Walkthrough before /m5-loom-app.
```

## 3. If you only have one agent
Run in this order: `/m1-backend-core` -> `/m2-lint-and-fix` -> `/m4-journey-landing` -> `/m3-safety-and-saga` -> `/m5-loom-app` -> `/m6-evals-and-polish`. Approve each Implementation Plan before execution; check the milestone's acceptance row in docs/06.

## 4. Review checklist for every milestone (you, not the agent)
- Did it follow the safety rules (no write path outside the executor)?
- Do tests pass? Does the demo still run with `LLM_MODE=mock` and no network?
- Does the UI match docs/04 in the screenshots (light, textile metaphor, no template look)?
- Are any numbers on the proof section real (from `evals/results/latest.json`)?

## 5. Prompts for common problems
- "The UI looks like a generic template": `Re-read docs/04 "Review against defaults". List what in the current screenshots matches those defaults, then fix only those. Keep the thread canvas and the stitch-merge moment as the two memorable elements.`
- "Agent wandered off scope": `Stop. Revert to the milestone workflow. List what you changed outside it and undo anything not required by the acceptance row.`
- "Safety shortcut taken": `Show me every code path that calls an MCP write tool. It must be only the SagaExecutor. Fix any other caller and add a test that fails if one exists.`
- "Demo flaky": `Switch to LLM_MODE=mock and MCP_TRANSPORT=inproc, make the demo deterministic, and run the 3-minute script from docs/05 twice end to end.`
