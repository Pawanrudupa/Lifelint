"""Unified LLM provider routing between mock, replay, record, and live modes."""

from __future__ import annotations

import json
from pathlib import Path
from typing import Any

from app.config import LLMMode
from app.llm.cache import DEFAULT_CACHE_DIR, cache_key, read_cache, write_cache
from app.llm.claude import ClaudeLLMClient
from app.llm.mock import MockLLMClient
from app.llm.prompts import DRAFTER_SYSTEM_PROMPT, EXTRACTOR_SYSTEM_PROMPT, build_extractor_prompt
from app.models import ExtractionResult

DRAFT_SCHEMA: dict[str, Any] = {
    "type": "object",
    "properties": {
        "subject": {"type": "string"},
        "body": {"type": "string"},
    },
    "required": ["subject", "body"],
    "additionalProperties": False,
}


class ReplayCacheMissError(RuntimeError):
    """Raised when LLM_MODE=replay encounters an uncached prompt."""


class LLMProvider:
    """Role-separated LLM facade for extractor (no tools) and drafter (facts only)."""

    def __init__(
        self,
        *,
        mode: LLMMode,
        now_iso: str,
        extractor_model: str,
        drafter_model: str,
        api_key: str = "",
        cache_dir: Path = DEFAULT_CACHE_DIR,
    ) -> None:
        self._mode = mode
        self._now_iso = now_iso
        self._extractor_model = extractor_model
        self._drafter_model = drafter_model
        self._api_key = api_key
        self._cache_dir = cache_dir
        self._mock = MockLLMClient(now_iso) if mode == "mock" else None
        self._claude: ClaudeLLMClient | None = None

    def _get_claude(self) -> ClaudeLLMClient:
        if self._claude is None:
            self._claude = ClaudeLLMClient(self._api_key)
        return self._claude

    def extract_message(self, message: dict[str, Any]) -> dict[str, Any]:
        """Extract candidate facts from one untrusted message."""
        if self._mode == "mock":
            assert self._mock is not None
            return self._mock.extract_message(message)

        schema = ExtractionResult.model_json_schema()
        prompt = build_extractor_prompt(message, self._now_iso)
        key = cache_key(self._extractor_model, prompt, schema)

        if self._mode == "replay":
            cached = read_cache(key, self._cache_dir)
            if cached is None:
                raise ReplayCacheMissError(f"Replay cache miss for extractor key {key}")
            return cached

        result = self._get_claude().call_json(
            model=self._extractor_model,
            system_prompt=EXTRACTOR_SYSTEM_PROMPT,
            user_prompt=prompt,
            schema=schema,
        )
        if self._mode == "record":
            write_cache(key, result, self._cache_dir)
        return result

    def draft_message(self, spec: dict[str, Any]) -> dict[str, str]:
        """Draft a message from structured fields only (never raw email bodies)."""
        if self._mode == "mock":
            assert self._mock is not None
            return self._mock.draft_message(spec)

        prompt = json.dumps(spec, sort_keys=True)
        key = cache_key(self._drafter_model, prompt, DRAFT_SCHEMA)

        if self._mode == "replay":
            cached = read_cache(key, self._cache_dir)
            if cached is None:
                raise ReplayCacheMissError(f"Replay cache miss for drafter key {key}")
            return {str(k): str(v) for k, v in cached.items()}

        result = self._get_claude().call_json(
            model=self._drafter_model,
            system_prompt=DRAFTER_SYSTEM_PROMPT,
            user_prompt=prompt,
            schema=DRAFT_SCHEMA,
        )
        if self._mode == "record":
            write_cache(key, result, self._cache_dir)
        return {str(k): str(v) for k, v in result.items()}
