"""Unit tests for ClaudeLLMClient ensuring sampling parameters are never sent."""

from __future__ import annotations

from types import SimpleNamespace
from typing import Any

import pytest
from app.llm import claude as claude_mod
from app.llm.claude import ClaudeLLMClient


class _FakeMessages:
    def __init__(self, text_payload: str) -> None:
        self.calls: list[dict[str, Any]] = []
        self._text_payload = text_payload

    def create(self, **kwargs: Any) -> SimpleNamespace:
        self.calls.append(kwargs)
        return SimpleNamespace(content=[SimpleNamespace(type="text", text=self._text_payload)])


class _FakeAnthropic:
    def __init__(self, fake_messages: _FakeMessages) -> None:
        self.messages = fake_messages


def test_claude_client_omits_sampling_parameters(monkeypatch: pytest.MonkeyPatch) -> None:
    fake_messages = _FakeMessages('{"subject": "Re: Deck", "body": "Sent."}')
    monkeypatch.setattr(claude_mod, "Anthropic", lambda api_key: _FakeAnthropic(fake_messages))

    client = ClaudeLLMClient("test-key")
    result = client.call_json(
        model="claude-sonnet-5-5",
        system_prompt="Return JSON.",
        user_prompt="Draft reply",
        schema={"type": "object"},
    )

    assert result == {"subject": "Re: Deck", "body": "Sent."}
    assert len(fake_messages.calls) == 1
    kwargs = fake_messages.calls[0]
    for forbidden in ("temperature", "top_p", "top_k"):
        assert forbidden not in kwargs


def test_claude_client_parses_fenced_json_without_sampling_params(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    fake_messages = _FakeMessages('```json\n{"facts": []}\n```')
    monkeypatch.setattr(claude_mod, "Anthropic", lambda api_key: _FakeAnthropic(fake_messages))

    client = ClaudeLLMClient("test-key")
    result = client.call_json(
        model="claude-haiku-5-5",
        system_prompt="Extract facts.",
        user_prompt="Hello",
        schema={"type": "object"},
    )

    assert result == {"facts": []}
    kwargs = fake_messages.calls[0]
    assert set(kwargs.keys()) == {"model", "max_tokens", "system", "messages"}
