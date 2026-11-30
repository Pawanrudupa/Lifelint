#!/usr/bin/env bash
set -euo pipefail

QUICK=0
for arg in "$@"; do
  case "$arg" in
    --quick)
      QUICK=1
      ;;
    -h|--help)
      echo "Usage: ./scripts/check.sh [--quick]"
      exit 0
      ;;
    *)
      echo "Unknown option: $arg" >&2
      echo "Usage: ./scripts/check.sh [--quick]" >&2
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
  if ! (cd "$dir" && "$@"); then
    echo "FAILED: $label" >&2
    exit 1
  fi
}

run_step "API: ruff check" "$API_DIR" "$PYTHON" -m ruff check .
run_step "API: ruff format --check" "$API_DIR" "$PYTHON" -m ruff format --check .
run_step "API: pyright" "$API_DIR" "$PYTHON" -m pyright

if [[ "$QUICK" -eq 0 ]]; then
  run_step "API: pytest -q (LLM_MODE=mock, MCP_TRANSPORT=inproc)" "$API_DIR" \
    env LLM_MODE=mock MCP_TRANSPORT=inproc "$PYTHON" -m pytest -q
fi

run_step "Web: npm run lint" "$WEB_DIR" npm run lint
run_step "Web: npm run format:check" "$WEB_DIR" npm run format:check
run_step "Web: npm run typecheck" "$WEB_DIR" npm run typecheck
run_step "Web: npm test" "$WEB_DIR" npm test

if [[ "$QUICK" -eq 0 ]]; then
  run_step "Web: npm run build (NEXT_PUBLIC_USE_FIXTURES=1)" "$WEB_DIR" \
    env NEXT_PUBLIC_USE_FIXTURES=1 npm run build
fi

if [[ "$QUICK" -eq 1 ]]; then
  echo "All quick checks passed."
else
  echo "All checks passed."
fi
