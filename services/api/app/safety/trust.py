"""Provenance and trust-level tracking for CaMeL-style data/control separation."""

from __future__ import annotations

from collections.abc import Iterator
from dataclasses import dataclass
from typing import Any, Literal

TrustLevel = Literal["TRUSTED_USER", "TRUSTED_SYSTEM", "UNTRUSTED"]

_TRUST_RANK: dict[TrustLevel, int] = {
    "UNTRUSTED": 0,
    "TRUSTED_SYSTEM": 1,
    "TRUSTED_USER": 2,
}

QUOTED_FREE_TEXT_ARGS = frozenset({"body", "subject", "title"})
FREE_TEXT_SOURCES = frozenset(
    {
        "mail.body",
        "mail.subject",
        "fact.text",
        "fact.source_quote",
        "event.title",
        "untrusted_text",
    }
)


@dataclass(frozen=True)
class Tagged[T]:
    """A typed value paired with its trust level and provenance sources."""

    value: T
    trust: TrustLevel
    sources: tuple[str, ...] = ()


def lowest_trust(*levels: TrustLevel) -> TrustLevel:
    """Return the lowest trust level among all inputs (defaults to TRUSTED_SYSTEM)."""
    if not levels:
        return "TRUSTED_SYSTEM"
    return min(levels, key=lambda lvl: _TRUST_RANK[lvl])


def derive_tagged[T](value: T, *inputs: Tagged[Any]) -> Tagged[T]:
    """Attach combined trust and merged provenance sources to a derived value."""
    if not inputs:
        return Tagged(value=value, trust="TRUSTED_SYSTEM", sources=())
    levels: Iterator[TrustLevel] = (item.trust for item in inputs)
    trust = lowest_trust(*levels)
    merged_sources: list[str] = []
    for item in inputs:
        for src in item.sources:
            if src not in merged_sources:
                merged_sources.append(src)
    return Tagged(value=value, trust=trust, sources=tuple(merged_sources))


def is_untrusted_free_text_origin(tag: Tagged[Any]) -> bool:
    """True when a tagged value is UNTRUSTED and originated from a free-text field."""
    if tag.trust != "UNTRUSTED":
        return False
    if not tag.sources:
        return True
    return any(
        src in FREE_TEXT_SOURCES
        or src.endswith(".body")
        or src.endswith(".text")
        or src.endswith(".source_quote")
        or src.endswith(".subject")
        for src in tag.sources
    )
