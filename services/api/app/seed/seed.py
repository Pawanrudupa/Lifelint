"""Deterministic seeding and reset for workspace.db and lifelint.db."""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

from app.clock import Clock, get_system_clock, parse_aware_utc, to_utc_iso
from app.db import connect, init_all_dbs
from app.executor.leases import ExecutorBusyError, check_live_lease_in_tx
from app.safety import audit

SEED_DIR = Path(__file__).resolve().parent
DEMO_WEEK_PATH = SEED_DIR / "demo_week.json"
EXTRACTION_FIXTURES_PATH = SEED_DIR / "extraction_fixtures.json"
SANDBOX_TZ = ZoneInfo("Asia/Kolkata")


def _resolve_iso(base_now: datetime, day_offset: int, hhmm: str) -> str:
    """Resolve a demo_week.json wall-clock time in Asia/Kolkata and return UTC ISO-8601."""
    hour, minute = (int(part) for part in hhmm.split(":"))
    base_local = base_now.astimezone(SANDBOX_TZ)
    target_date = (base_local + timedelta(days=day_offset)).date()
    dt_local = datetime(
        year=target_date.year,
        month=target_date.month,
        day=target_date.day,
        hour=hour,
        minute=minute,
        second=0,
        tzinfo=SANDBOX_TZ,
    )
    return dt_local.astimezone(UTC).isoformat()


def load_demo_week() -> dict[str, Any]:
    """Load the deterministic demo_week.json descriptor."""
    return json.loads(DEMO_WEEK_PATH.read_text(encoding="utf-8"))


def load_extraction_fixtures(now_iso: str) -> dict[str, dict[str, Any]]:
    """Resolve offset-based extraction fixtures relative to now_iso (stored in UTC)."""
    base_now = parse_aware_utc(now_iso)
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


def reset_seed(
    workspace_db: Path,
    lifelint_db: Path,
    now_iso: str,
    *,
    system_clock: Clock | None = None,
) -> str:
    """Restore workspace.db and clear/seed lifelint.db deterministically with UTC timestamps.

    Refuses with ExecutorBusyError while a live executor lease is held.
    Clears merge_journal, executor_locks, and resets workspace_fence.min_epoch to 0.
    """
    init_all_dbs(workspace_db, lifelint_db)
    active_clock = system_clock if system_clock is not None else get_system_clock()
    base_now = parse_aware_utc(now_iso)
    now_utc_iso = to_utc_iso(base_now)
    spec = load_demo_week()

    # Check live lease atomically inside BEGIN IMMEDIATE before touching either database.
    with connect(lifelint_db, immediate=True) as lconn:
        if check_live_lease_in_tx(lconn, clock=active_clock):
            raise ExecutorBusyError(
                "Cannot reset sandbox while another change is still running. Wait and try again."
            )
        for table in (
            "merge_journal",
            "executor_locks",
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
        audit.append_in_tx(
            lconn,
            actor="system",
            event="seed.reset",
            payload={
                "now": now_utc_iso,
                "events": len(spec["events"]),
                "messages": len(spec["messages"]),
            },
            ts=now_utc_iso,
        )

    with connect(workspace_db, immediate=True) as wconn:
        for table in ("messages", "events", "drafts", "sends", "idempotency"):
            wconn.execute(f"DELETE FROM {table}")
        wconn.execute("UPDATE workspace_fence SET min_epoch = 0 WHERE id = 1")

        for ev in spec["events"]:
            start_iso = _resolve_iso(base_now, int(ev["day_offset"]), ev["start_time"])
            end_iso = _resolve_iso(base_now, int(ev["day_offset"]), ev["end_time"])
            attendees = list(ev.get("attendees", []))
            attendee_responses = {addr: "accepted" for addr in attendees}
            wconn.execute(
                'INSERT INTO events (id, title, start, "end", location, attendees, '
                "movable, kind, created_by, calendar_id, status, transparency, all_day, "
                "series_id, organizer, attendee_responses, etag) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'seed', ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    ev["id"],
                    ev["title"],
                    start_iso,
                    end_iso,
                    ev.get("location"),
                    json.dumps(attendees),
                    int(ev.get("movable", 0)),
                    ev["kind"],
                    ev.get("calendar_id", "primary"),
                    ev.get("status", "confirmed"),
                    ev.get("transparency", "opaque"),
                    int(ev.get("all_day", 0)),
                    ev.get("series_id"),
                    ev.get("organizer"),
                    json.dumps(attendee_responses),
                    ev.get("etag"),
                ),
            )

        for msg in spec["messages"]:
            sent_iso = _resolve_iso(base_now, int(msg["day_offset"]), msg["time"])
            body = str(msg["body"])
            labels = ["SENT"] if msg["direction"] == "out" else ["INBOX"]
            snippet = body[:120].strip()
            wconn.execute(
                "INSERT INTO messages (id, thread_id, direction, from_addr, to_addrs, "
                "subject, body, sent_at, provider_id, labels, message_id_header, "
                "in_reply_to, list_unsubscribe, snippet, body_text) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    msg["id"],
                    msg["thread_id"],
                    msg["direction"],
                    msg["from_addr"],
                    json.dumps(msg["to_addrs"]),
                    msg["subject"],
                    body,
                    sent_iso,
                    f"sandbox:{msg['id']}",
                    json.dumps(labels),
                    f"<{msg['id']}@sandbox.lifelint.local>",
                    msg.get("in_reply_to"),
                    msg.get("list_unsubscribe"),
                    snippet,
                    body,
                ),
            )

    return now_utc_iso
