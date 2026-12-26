"""Pytest fixtures providing isolated temporary SQLite databases per test."""

from __future__ import annotations

from collections.abc import Iterator
from pathlib import Path

import pytest
from app.config import get_settings


@pytest.fixture()
def isolated_env(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Iterator[tuple[Path, Path]]:
    """Point WORKSPACE_DB and LIFELINT_DB to temp files and force deterministic mock mode."""
    workspace_db = tmp_path / "workspace.db"
    lifelint_db = tmp_path / "lifelint.db"
    monkeypatch.setenv("WORKSPACE_DB", str(workspace_db))
    monkeypatch.setenv("LIFELINT_DB", str(lifelint_db))
    monkeypatch.setenv("LLM_MODE", "mock")
    monkeypatch.setenv("MCP_TRANSPORT", "inproc")
    monkeypatch.setenv("SANDBOX_NOW", "2026-12-01T09:00:00+05:30")
    monkeypatch.delenv("DEMO_NOW", raising=False)
    monkeypatch.delenv("LIFELINT_FIXED_UTC_NOW", raising=False)
    get_settings.cache_clear()
    yield workspace_db, lifelint_db
    get_settings.cache_clear()
