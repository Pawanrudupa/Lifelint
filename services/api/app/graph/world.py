"""Immutable world snapshot models and deterministic fact-to-event matching."""

from __future__ import annotations

import re
from dataclasses import dataclass, field

_WORD_RE = re.compile(r"[a-z0-9]{2,}")
_STOPWORDS = frozenset(
    {
        "the",
        "and",
        "for",
        "with",
        "from",
        "into",
        "that",
        "this",
        "your",
        "you",
        "our",
        "are",
        "was",
        "were",
        "will",
        "would",
        "can",
        "could",
        "by",
        "on",
        "in",
        "at",
        "to",
        "of",
        "or",
        "is",
        "it",
        "an",
        "as",
        "be",
        "via",
        "rs",
        "pm",
        "am",
        "focus",
        "reminder",
    }
)


@dataclass
class PersonRecord:
    id: str
    name: str
    email: str
    trusted: bool
    trust_source: str


@dataclass
class FactRecord:
    id: str
    kind: str
    owner: str
    counterparty_id: str | None
    text: str
    due_at: str | None
    effort_min: int | None
    event_ref: str | None
    new_start: str | None
    amount_inr: int | None
    source_message_id: str
    source_quote: str
    confidence: float
    scan_id: str


@dataclass
class EventRecord:
    id: str
    title: str
    start: str
    end: str
    location: str | None
    attendees: list[str]
    movable: bool
    kind: str
    created_by: str
    linked_fact_id: str | None = None
    calendar_id: str = "primary"
    status: str = "confirmed"
    transparency: str = "opaque"
    all_day: bool = False
    series_id: str | None = None
    organizer: str | None = None
    attendee_responses: dict[str, str] = field(default_factory=dict)
    etag: str | None = None


@dataclass
class MessageRecord:
    id: str
    thread_id: str
    direction: str
    from_addr: str
    to_addrs: list[str]
    subject: str
    body: str
    sent_at: str
    provider_id: str | None = None
    labels: list[str] = field(default_factory=list)
    message_id_header: str | None = None
    in_reply_to: str | None = None
    list_unsubscribe: str | None = None
    snippet: str | None = None
    body_text: str | None = None


@dataclass
class DraftRecord:
    id: str
    to_person_id: str
    subject: str
    body: str
    created_at: str


@dataclass
class EdgeRecord:
    src_type: str
    src_id: str
    dst_type: str
    dst_id: str
    rel: str
    valid_from: str | None = None
    valid_to: str | None = None
    meta: dict[str, str] = field(default_factory=dict)


@dataclass
class WorldSnapshot:
    now: str
    graph_version: int
    scan_id: str
    people: dict[str, PersonRecord]
    facts: list[FactRecord]
    events: list[EventRecord]
    messages: list[MessageRecord]
    drafts: list[DraftRecord] = field(default_factory=list)
    edges: list[EdgeRecord] = field(default_factory=list)


def content_words(text: str) -> set[str]:
    """Extract normalized non-stopword content tokens from a title or fact description."""
    normalized = re.sub(r"'s\b", "", text.lower())
    return {tok for tok in _WORD_RE.findall(normalized) if tok not in _STOPWORDS}


def fact_matches_event(fact: FactRecord, event: EventRecord) -> bool:
    """Match a fact to a calendar event via linked_fact_id or >= 2 content-word overlap."""
    if event.linked_fact_id is not None:
        return event.linked_fact_id == fact.id

    fact_tokens = content_words(fact.event_ref or fact.text)
    event_tokens = content_words(event.title)
    return len(fact_tokens & event_tokens) >= 2
