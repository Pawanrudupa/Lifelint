"""Deterministic seeding and reset for workspace.db and lifelint.db."""

from __future__ import annotations

import json
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any

from app.db import connect, init_all_dbs
from app.safety import audit

SEED_DIR = Path(__file__).resolve().parent
DEMO_WEEK_PATH = SEED_DIR / "demo_week.json"
EXTRACTION_FIXTURES_PATH = SEED_DIR / "extraction_fixtures.json"


def _resolve_iso(base_now: datetime, day_offset: int, hhmm: str) -> str:
    hour, minute = (int(part) for part in hhmm.split(":"))
    target_date = (base_now + timedelta(days=day_offset)).date()
    dt = datetime(
        year=target_date.year,
        month=target_date.month,
        day=target_date.day,
        hour=hour,
        minute=minute,
        second=0,
        tzinfo=base_now.tzinfo,
    )
    return dt.isoformat()


def load_demo_week() -> dict[str, Any]:
    """Load the deterministic demo_week.json descriptor."""
    return json.loads(DEMO_WEEK_PATH.read_text(encoding="utf-8"))


def load_extraction_fixtures(now_iso: str) -> dict[str, dict[str, Any]]:
    """Resolve offset-based extraction fixtures relative to now_iso."""
    base_now = datetime.fromisoformat(now_iso)
    raw = json.loads(EXTRACTION_FIXTURES_PATH.read_text(encoding="utf-8"))
    resolved: dict[str, dict[str, Any]] = {}

    for msg_id, payload in raw.items():
        facts: list[dict[str, Any]] = []
        for item in payload["facts"]:
            due_at = (
                _resolve_iso(base_now, int(item["due_at_offset_days"]), item["due_at_time"])
                if item.get("due_at_offset_days") is not None and item.get("due_at_time")
                else None
            )
            new_start = (
                _resolve_iso(base_now, int(item["new_start_offset_days"]), item["new_start_time"])
                if item.get("new_start_offset_days") is not None and item.get("new_start_time")
                else None
            )
            facts.append(
                {
                    "kind": item["kind"],
                    "owner": item["owner"],
                    "counterparty_name": item.get("counterparty_name"),
                    "counterparty_email": item.get("counterparty_email"),
                    "text": item["text"],
                    "due_at": due_at,
                    "effort_min": item.get("effort_min"),
                    "event_ref": item.get("event_ref"),
                    "new_start": new_start,
                    "amount_inr": item.get("amount_inr"),
                    "quote": item["quote"],
                    "confidence": item["confidence"],
                }
            )
        resolved[msg_id] = {"message_id": payload["message_id"], "facts": facts}
    return resolved


def reset_seed(workspace_db: Path, lifelint_db: Path, now_iso: str) -> str:
    """Restore workspace.db and clear/seed lifelint.db deterministically."""
    init_all_dbs(workspace_db, lifelint_db)
    base_now = datetime.fromisoformat(now_iso)
    spec = load_demo_week()

    with connect(workspace_db) as wconn:
        for table in ("messages", "events", "drafts", "sends", "idempotency"):
            wconn.execute(f"DELETE FROM {table}")

        for ev in spec["events"]:
            start_iso = _resolve_iso(base_now, int(ev["day_offset"]), ev["start_time"])
            end_iso = _resolve_iso(base_now, int(ev["day_offset"]), ev["end_time"])
            wconn.execute(
                'INSERT INTO events (id, title, start, "end", location, attendees, '
                "movable, kind, created_by) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'seed')",
                (
                    ev["id"],
                    ev["title"],
                    start_iso,
                    end_iso,
                    ev.get("location"),
                    json.dumps(ev.get("attendees", [])),
                    int(ev.get("movable", 0)),
                    ev["kind"],
                ),
            )

        for msg in spec["messages"]:
            sent_iso = _resolve_iso(base_now, int(msg["day_offset"]), msg["time"])
            wconn.execute(
                "INSERT INTO messages (id, thread_id, direction, from_addr, to_addrs, "
                "subject, body, sent_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    msg["id"],
                    msg["thread_id"],
                    msg["direction"],
                    msg["from_addr"],
                    json.dumps(msg["to_addrs"]),
                    msg["subject"],
                    msg["body"],
                    sent_iso,
                ),
            )

    with connect(lifelint_db) as lconn:
        for table in (
            "patch_actions",
            "patches",
            "violations",
            "edges",
            "facts",
            "scans",
            "people",
            "audit_log",
        ):
            lconn.execute(f"DELETE FROM {table}")
        lconn.execute("DELETE FROM sqlite_sequence WHERE name = 'audit_log'")
        lconn.execute("UPDATE graph_state SET graph_version = 0 WHERE id = 1")

        for person in spec["people"]:
            lconn.execute(
                "INSERT INTO people (id, name, email, trusted, trust_source) "
                "VALUES (?, ?, ?, ?, ?)",
                (
                    person["id"],
                    person["name"],
                    person["email"],
                    int(person["trusted"]),
                    person["trust_source"],
                ),
            )

    audit.append(
        lifelint_db,
        actor="system",
        event="seed.reset",
        payload={"now": now_iso, "events": len(spec["events"]), "messages": len(spec["messages"])},
        ts=now_iso,
    )
    return base_now.isoformat()
