"""Offline deterministic mock responses for extractor and drafter roles."""

from __future__ import annotations

from typing import Any

from app.seed.seed import load_extraction_fixtures


class MockLLMClient:
    """Zero-network deterministic mock LLM returning fixture JSON and templates."""

    def __init__(self, now_iso: str) -> None:
        self._now_iso = now_iso
        self._fixtures = load_extraction_fixtures(now_iso)

    def extract_message(self, message: dict[str, Any]) -> dict[str, Any]:
        msg_id = str(message.get("id", ""))
        if msg_id in self._fixtures:
            return self._fixtures[msg_id]
        return {"message_id": msg_id, "facts": []}

    def draft_message(self, spec: dict[str, Any]) -> dict[str, str]:
        recipient_name = str(spec.get("recipient_name", "there")).split()[0]
        topic = str(spec.get("topic", "our upcoming schedule"))
        proposed = str(spec.get("proposed_time", ""))
        kind = str(spec.get("kind", "reply"))

        if kind == "reschedule":
            subject = f"Rescheduling: {topic}"
            body = (
                f"Hi {recipient_name},\n\n"
                f"Could we move {topic} to {proposed}? Let me know if that works for you.\n\n"
                "Thanks,\nMeera"
            )
            return {"subject": subject, "body": body}

        subject = f"Re: {topic}"
        body = (
            f"Hi {recipient_name},\n\n"
            f"Thanks for checking in about {topic}. "
            "I took a look and will share detailed notes shortly.\n\n"
            "Best,\nMeera"
        )
        return {"subject": subject, "body": body}
