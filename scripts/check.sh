#!/usr/bin/env bash
set -euo pipefail

QUICK=0
FULL=0
LIGHTHOUSE=0
usage() {
  echo "Usage: ./scripts/check.sh [--quick] [--full] [--lighthouse]"
  echo "  --quick       Skip pytest and web production build (unless --lighthouse is set)."
  echo "  --full        Include slow pytest tests (default local run skips tests marked 'slow'; CI always runs them)."
  echo "  --lighthouse  Clear .lighthouseci, build if needed (NEXT_PUBLIC_USE_FIXTURES=1), and run npx lhci autorun."
}

for arg in "$@"; do
  case "$arg" in
    --quick)
      QUICK=1
      ;;
    --full)
      FULL=1
      ;;
    --lighthouse)
      LIGHTHOUSE=1
      ;;
    -h|--help)
      usage
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      usage >&2
      exit 2
      ;;
  esac
done

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/.." && pwd)"
API_DIR="$REPO_ROOT/services/api"
WEB_DIR="$REPO_ROOT/apps/web"

if [[ -x "$API_DIR/.venv/bin/python" ]]; then
  PYTHON="$API_DIR/.venv/bin/python"
elif [[ -x "$API_DIR/.venv/Scripts/python.exe" ]]; then
  PYTHON="$API_DIR/.venv/Scripts/python.exe"
elif command -v python3 >/dev/null 2>&1; then
  PYTHON="python3"
elif command -v python >/dev/null 2>&1; then
  PYTHON="python"
else
  echo "FAILED: Could not find Python in services/api/.venv or on PATH." >&2
  exit 1
fi

run_step() {
  local label="$1"
  local dir="$2"
  shift 2
  echo "==> $label"
  local rc=0
  (cd "$dir" && "$@") || rc=$?
  if [[ "$rc" -ne 0 ]]; then
    echo "FAILED: $label (exit code $rc)" >&2
    exit "$rc"
  fi
}

run_step "API: ruff check" "$API_DIR" "$PYTHON" -m ruff check .
run_step "API: ruff format --check" "$API_DIR" "$PYTHON" -m ruff format --check .
run_step "API: pyright" "$API_DIR" "$PYTHON" -m pyright

if [[ "$QUICK" -eq 0 ]]; then
  if [[ "$FULL" -eq 1 ]]; then
    run_step "API: pytest -q (full, including slow; LLM_MODE=mock, MCP_TRANSPORT=inproc)" "$API_DIR" \
      env LLM_MODE=mock MCP_TRANSPORT=inproc "$PYTHON" -m pytest -q
  else
    run_step "API: pytest -m 'not slow' -q (LLM_MODE=mock, MCP_TRANSPORT=inproc; pass --full for slow tests)" "$API_DIR" \
      env LLM_MODE=mock MCP_TRANSPORT=inproc "$PYTHON" -m pytest -m "not slow" -q
  fi
fi

run_step "Web: npm run lint" "$WEB_DIR" npm run lint
run_step "Web: npm run format:check" "$WEB_DIR" npm run format:check
run_step "Web: npm run typecheck" "$WEB_DIR" npm run typecheck
run_step "Web: npm test" "$WEB_DIR" npm test

if [[ "$QUICK" -eq 1 && "$LIGHTHOUSE" -eq 1 ]]; then
  echo "==> Note: --quick with --lighthouse still runs the Web production build (NEXT_PUBLIC_USE_FIXTURES=1) required by Lighthouse."
fi

if [[ "$QUICK" -eq 0 || "$LIGHTHOUSE" -eq 1 ]]; then
  run_step "Web: npm run build (NEXT_PUBLIC_USE_FIXTURES=1)" "$WEB_DIR" \
    env NEXT_PUBLIC_USE_FIXTURES=1 npm run build
fi

if [[ "$LIGHTHOUSE" -eq 1 ]]; then
  rm -rf "$WEB_DIR/.lighthouseci"
  run_step "Web: npx lhci autorun (NEXT_PUBLIC_USE_FIXTURES=1)" "$WEB_DIR" \
    env NEXT_PUBLIC_USE_FIXTURES=1 npx lhci autorun
fi

if [[ "$QUICK" -eq 1 && "$LIGHTHOUSE" -eq 0 ]]; then
  echo "All quick checks passed."
else
  echo "All checks passed."
fi
