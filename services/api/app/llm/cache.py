"""Deterministic SHA-256 disk cache for LLM record and replay modes."""

from __future__ import annotations

import hashlib
import json
from pathlib import Path
from typing import Any

DEFAULT_CACHE_DIR = Path(__file__).resolve().parent / "replay_cache"


def cache_key(model: str, prompt: str, schema: dict[str, Any]) -> str:
    """Compute SHA-256 key over (model, prompt, schema)."""
    canonical = json.dumps(
        {"model": model, "prompt": prompt, "schema": schema},
        sort_keys=True,
        separators=(",", ":"),
        ensure_ascii=True,
    )
    return hashlib.sha256(canonical.encode("utf-8")).hexdigest()


def read_cache(key: str, cache_dir: Path = DEFAULT_CACHE_DIR) -> dict[str, Any] | None:
    """Load a cached JSON payload if present."""
    path = cache_dir / f"{key}.json"
    if not path.exists():
        return None
    return json.loads(path.read_text(encoding="utf-8"))


def write_cache(
    key: str,
    payload: dict[str, Any],
    cache_dir: Path = DEFAULT_CACHE_DIR,
) -> Path:
    """Persist a JSON response to the replay cache."""
    cache_dir.mkdir(parents=True, exist_ok=True)
    path = cache_dir / f"{key}.json"
    path.write_text(json.dumps(payload, indent=2, sort_keys=True), encoding="utf-8")
    return path
