"""Anthropic Claude client used only when LLM_MODE is 'live' or 'record'."""

from __future__ import annotations

import json
from typing import Any

from anthropic import Anthropic
from anthropic.types import MessageParam


class ClaudeLLMClient:
    """Thin wrapper over Anthropic Messages API returning JSON output."""

    def __init__(self, api_key: str) -> None:
        if not api_key:
            raise ValueError("ANTHROPIC_API_KEY is required for live or record LLM mode")
        self._client = Anthropic(api_key=api_key)

    def call_json(
        self,
        *,
        model: str,
        system_prompt: str,
        user_prompt: str,
        schema: dict[str, Any],
    ) -> dict[str, Any]:
        messages: list[MessageParam] = [
            {
                "role": "user",
                "content": (
                    f"{user_prompt}\n\n"
                    f"Return ONLY valid JSON matching this schema:\n{json.dumps(schema)}"
                ),
            }
        ]
        response = self._client.messages.create(
            model=model,
            max_tokens=1024,
            system=system_prompt,
            messages=messages,
        )
        text_blocks = [
            getattr(block, "text", "")
            for block in response.content
            if getattr(block, "type", "") == "text"
        ]
        raw_text = "\n".join(text_blocks).strip()
        if raw_text.startswith("```"):
            lines = raw_text.splitlines()
            raw_text = "\n".join(lines[1:-1] if lines[-1].startswith("```") else lines[1:]).strip()
        return json.loads(raw_text)
