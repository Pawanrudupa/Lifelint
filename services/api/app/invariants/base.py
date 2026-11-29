"""Base interface for all invariant rules."""

from __future__ import annotations

from abc import ABC, abstractmethod

from app.graph.world import WorldSnapshot
from app.models import InvariantId, Violation


class Invariant(ABC):
    """Abstract invariant rule evaluated against an immutable WorldSnapshot."""

    id: InvariantId

    @abstractmethod
    def check(self, world: WorldSnapshot) -> list[Violation]:
        """Return all open violations of this invariant in world."""
