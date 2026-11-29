# Lifelint

Your life, linted. An MCP-powered agent that finds broken promises, collisions and drift across your mail and calendar, then opens patches you review, merge and undo.

## Run (demo mode, no network, no keys)
```
cp .env.example .env
cd services/api && uv venv --python 3.12 .venv && uv pip install -p .venv -r requirements.txt
.venv/Scripts/python -m uvicorn app.main:app --reload --port 8000
cd ../../apps/web && npm install && npm run dev
```
Open http://localhost:3000 (landing journey) and http://localhost:3000/app (the Loom).

## Docs
See `docs/` (brief, architecture, data model, safety, design system, seed/demo/evals, build plan).
