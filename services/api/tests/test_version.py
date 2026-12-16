"""Single-source API version checks."""

from __future__ import annotations

import tomllib
from pathlib import Path

from app.main import API_VERSION, create_app


def test_api_version_comes_from_pyproject() -> None:
    pyproject_path = Path(__file__).resolve().parents[1] / "pyproject.toml"
    data = tomllib.loads(pyproject_path.read_text(encoding="utf-8"))
    expected = data["project"]["version"]
    assert expected == "0.1.0"
    assert API_VERSION == expected
    assert create_app().version == expected
