"""Structured-facts-only draft generator (never passes raw message bodies)."""

from __future__ import annotations

from app.graph.world import FactRecord, PersonRecord
from app.llm.provider import LLMProvider


def build_structured_draft(
    *,
    llm: LLMProvider,
    person: PersonRecord,
    topic: str,
    kind: str,
    proposed_time: str = "",
) -> dict[str, str]:
    """Generate a draft from structured metadata only."""
    return llm.draft_message(
        {
            "recipient_id": person.id,
            "recipient_name": person.name,
            "topic": topic,
            "kind": kind,
            "proposed_time": proposed_time,
        }
    )


def draft_topic_from_fact(fact: FactRecord) -> str:
    """Short safe topic string derived from a validated FactRecord."""
    return fact.text[:80]
