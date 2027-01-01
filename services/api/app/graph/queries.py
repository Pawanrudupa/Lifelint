"""Read queries for WorldSnapshot, violations, commitments, and patches."""

from __future__ import annotations

import json
from datetime import datetime, timedelta
from pathlib import Path
from typing import Any
from zoneinfo import ZoneInfo

from app.db import connect, get_graph_version, init_all_dbs, init_lifelint_db
from app.graph.builder import compute_edges
from app.graph.world import (
    DraftRecord,
    EventRecord,
    FactRecord,
    MessageRecord,
    PersonRecord,
    WorldSnapshot,
)
from app.mcp_gateway import McpGateway
from app.models import (
    CalEvent,
    ChangeSet,
    Commitment,
    CompensationRef,
    Evidence,
    PatchAction,
    VerificationResult,
    Violation,
)


async def load_world_snapshot(
    *,
    workspace_db: Path,
    lifelint_db: Path,
    now_iso: str,
    gateway: McpGateway | None = None,
) -> WorldSnapshot | None:
    """Load the current WorldSnapshot for the latest scan, or None if not yet scanned."""
    init_all_dbs(workspace_db, lifelint_db)
    with connect(lifelint_db) as lconn:
        scan_row = lconn.execute(
            "SELECT id, graph_version FROM scans ORDER BY graph_version DESC LIMIT 1"
        ).fetchone()
        if scan_row is None:
            return None
        scan_id = str(scan_row["id"])
    graph_version = get_graph_version(lifelint_db)
    with connect(lifelint_db) as lconn:
        people_rows = lconn.execute(
            "SELECT id, name, email, trusted, trust_source FROM people ORDER BY id ASC"
        ).fetchall()
        fact_rows = lconn.execute(
            "SELECT id, kind, owner, counterparty_id, text, due_at, effort_min, "
            "event_ref, new_start, amount_inr, source_message_id, source_quote, "
            "confidence, scan_id FROM facts WHERE scan_id = ? ORDER BY id ASC",
            (scan_id,),
        ).fetchall()

    if gateway is not None:
        raw_events = await gateway.list_events()
        raw_messages = await gateway.list_messages(limit=200)
    else:
        with connect(workspace_db) as wconn:
            ev_rows = wconn.execute(
                'SELECT id, title, start, "end", location, attendees, movable, kind, '
                "created_by, linked_fact_id, calendar_id, status, transparency, all_day, "
                "series_id, organizer, attendee_responses, etag FROM events "
                "ORDER BY start ASC, id ASC"
            ).fetchall()
            msg_rows = wconn.execute(
                "SELECT id, thread_id, direction, from_addr, to_addrs, subject, body, sent_at, "
                "provider_id, labels, message_id_header, in_reply_to, list_unsubscribe, "
                "snippet, body_text FROM messages ORDER BY sent_at ASC, id ASC"
            ).fetchall()
        raw_events = [
            {
                "id": str(r["id"]),
                "title": str(r["title"]),
                "start": str(r["start"]),
                "end": str(r["end"]),
                "location": r["location"],
                "attendees": json.loads(str(r["attendees"] or "[]")),
                "movable": bool(r["movable"]),
                "kind": str(r["kind"]),
                "created_by": str(r["created_by"]),
                "linked_fact_id": r["linked_fact_id"],
                "calendar_id": str(r["calendar_id"] or "primary"),
                "status": str(r["status"] or "confirmed"),
                "transparency": str(r["transparency"] or "opaque"),
                "all_day": bool(r["all_day"]),
                "series_id": r["series_id"],
                "organizer": r["organizer"],
                "attendee_responses": json.loads(str(r["attendee_responses"] or "{}")),
                "etag": r["etag"],
            }
            for r in ev_rows
        ]
        raw_messages = [
            {
                "id": str(r["id"]),
                "thread_id": str(r["thread_id"]),
                "direction": str(r["direction"]),
                "from_addr": str(r["from_addr"]),
                "to_addrs": json.loads(str(r["to_addrs"] or "[]")),
                "subject": str(r["subject"]),
                "body": str(r["body"]),
                "sent_at": str(r["sent_at"]),
                "provider_id": r["provider_id"],
                "labels": json.loads(str(r["labels"] or "[]")),
                "message_id_header": r["message_id_header"],
                "in_reply_to": r["in_reply_to"],
                "list_unsubscribe": r["list_unsubscribe"],
                "snippet": r["snippet"],
                "body_text": r["body_text"],
            }
            for r in msg_rows
        ]

    with connect(workspace_db) as wconn:
        draft_rows = wconn.execute(
            "SELECT id, to_person_id, subject, body, created_at FROM drafts ORDER BY id ASC"
        ).fetchall()

    people = {
        str(r["id"]): PersonRecord(
            id=str(r["id"]),
            name=str(r["name"]),
            email=str(r["email"]),
            trusted=bool(r["trusted"]),
            trust_source=str(r["trust_source"]),
        )
        for r in people_rows
    }
    facts = [
        FactRecord(
            id=str(r["id"]),
            kind=str(r["kind"]),
            owner=str(r["owner"]),
            counterparty_id=r["counterparty_id"],
            text=str(r["text"]),
            due_at=r["due_at"],
            effort_min=r["effort_min"],
            event_ref=r["event_ref"],
            new_start=r["new_start"],
            amount_inr=r["amount_inr"],
            source_message_id=str(r["source_message_id"]),
            source_quote=str(r["source_quote"]),
            confidence=float(r["confidence"]),
            scan_id=str(r["scan_id"]),
        )
        for r in fact_rows
    ]
    events = [
        EventRecord(
            id=str(ev["id"]),
            title=str(ev["title"]),
            start=str(ev["start"]),
            end=str(ev["end"]),
            location=ev.get("location"),
            attendees=list(ev.get("attendees", [])),
            movable=bool(ev.get("movable", False)),
            kind=str(ev["kind"]),
            created_by=str(ev.get("created_by", "seed")),
            linked_fact_id=ev.get("linked_fact_id"),
            calendar_id=str(ev.get("calendar_id") or "primary"),
            status=str(ev.get("status") or "confirmed"),
            transparency=str(ev.get("transparency") or "opaque"),
            all_day=bool(ev.get("all_day", False)),
            series_id=ev.get("series_id"),
            organizer=ev.get("organizer"),
            attendee_responses=dict(ev.get("attendee_responses") or {}),
            etag=ev.get("etag"),
        )
        for ev in raw_events
    ]
    messages = [
        MessageRecord(
            id=str(m["id"]),
            thread_id=str(m["thread_id"]),
            direction=str(m["direction"]),
            from_addr=str(m["from_addr"]),
            to_addrs=list(m.get("to_addrs", [])),
            subject=str(m["subject"]),
            body=str(m["body"]),
            sent_at=str(m["sent_at"]),
            provider_id=m.get("provider_id"),
            labels=list(m.get("labels") or []),
            message_id_header=m.get("message_id_header"),
            in_reply_to=m.get("in_reply_to"),
            list_unsubscribe=m.get("list_unsubscribe"),
            snippet=m.get("snippet"),
            body_text=m.get("body_text"),
        )
        for m in raw_messages
    ]
    drafts = [
        DraftRecord(
            id=str(d["id"]),
            to_person_id=str(d["to_person_id"]),
            subject=str(d["subject"]),
            body=str(d["body"]),
            created_at=str(d["created_at"]),
        )
        for d in draft_rows
    ]

    return WorldSnapshot(
        now=now_iso,
        graph_version=graph_version,
        scan_id=scan_id,
        people=people,
        facts=facts,
        events=events,
        messages=messages,
        drafts=drafts,
        edges=compute_edges(facts, events),
    )


def list_persisted_violations(
    lifelint_db: Path,
    *,
    scan_id: str | None = None,
    status: str | None = None,
) -> list[Violation]:
    """Read violations from lifelint.db for the active scan (or all)."""
    init_lifelint_db(lifelint_db)
    with connect(lifelint_db) as conn:
        if scan_id is None:
            scan_row = conn.execute(
                "SELECT id FROM scans ORDER BY graph_version DESC LIMIT 1"
            ).fetchone()
            if scan_row is None:
                return []
            scan_id = str(scan_row["id"])

        if status is not None:
            rows = conn.execute(
                "SELECT id, invariant, severity, title, explanation, evidence, "
                "entity_ids, due_at, status FROM violations "
                "WHERE scan_id = ? AND status = ? ORDER BY id ASC",
                (scan_id, status),
            ).fetchall()
        else:
            rows = conn.execute(
                "SELECT id, invariant, severity, title, explanation, evidence, "
                "entity_ids, due_at, status FROM violations "
                "WHERE scan_id = ? ORDER BY id ASC",
                (scan_id,),
            ).fetchall()

    return [
        Violation(
            id=str(r["id"]),
            invariant=r["invariant"],
            severity=r["severity"],
            title=str(r["title"]),
            explanation=str(r["explanation"]),
            evidence=[Evidence.model_validate(item) for item in json.loads(str(r["evidence"]))],
            entity_ids=json.loads(str(r["entity_ids"])),
            due_at=r["due_at"],
            status=r["status"],
        )
        for r in rows
    ]


def to_cal_events(events: list[EventRecord]) -> list[CalEvent]:
    """Convert internal EventRecords to API CalEvent models."""
    return [
        CalEvent(
            id=ev.id,
            title=ev.title,
            start=ev.start,
            end=ev.end,
            location=ev.location,
            movable=ev.movable,
            kind=ev.kind,  # type: ignore[arg-type]
            linked_fact_id=ev.linked_fact_id,
            calendar_id=ev.calendar_id,
            status=ev.status,  # type: ignore[arg-type]
            transparency=ev.transparency,  # type: ignore[arg-type]
            all_day=ev.all_day,
            series_id=ev.series_id,
            organizer=ev.organizer,
            attendee_responses=ev.attendee_responses,
            etag=ev.etag,
        )
        for ev in events
    ]


def to_commitments(facts: list[FactRecord]) -> list[Commitment]:
    """Convert internal commitment facts (excluding date_change/none) to Commitment models."""
    commitments: list[Commitment] = []
    for f in facts:
        if f.kind in ("promise", "request", "deadline", "renewal"):
            commitments.append(
                Commitment(
                    id=f.id,
                    kind=f.kind,  # type: ignore[arg-type]
                    text=f.text,
                    counterparty_id=f.counterparty_id,
                    due_at=f.due_at,
                    effort_min=f.effort_min,
                    source_message_id=f.source_message_id,
                    confidence=f.confidence,
                )
            )
    return commitments


def load_patch(lifelint_db: Path, patch_id: str) -> ChangeSet | None:
    """Load a ChangeSet and its ordered actions from lifelint.db."""
    with connect(lifelint_db) as conn:
        row = conn.execute(
            "SELECT id, violation_ids, title, summary, status, graph_version, verification, "
            "interrupted_reason FROM patches WHERE id = ?",
            (patch_id,),
        ).fetchone()
        if row is None:
            return None
        action_rows = conn.execute(
            "SELECT id, seq, tool, args, risk, rationale, compensation, policy, status "
            "FROM patch_actions WHERE patch_id = ? ORDER BY seq ASC",
            (patch_id,),
        ).fetchall()

    actions: list[PatchAction] = []
    for ar in action_rows:
        comp_raw: dict[str, Any] | None = (
            json.loads(str(ar["compensation"])) if ar["compensation"] else None
        )
        comp_ref = CompensationRef.model_validate(comp_raw) if comp_raw is not None else None
        actions.append(
            PatchAction(
                id=str(ar["id"]),
                seq=int(ar["seq"]),
                tool=str(ar["tool"]),
                args=json.loads(str(ar["args"])),
                risk=ar["risk"],
                rationale=str(ar["rationale"]),
                compensation=comp_ref,
                policy=json.loads(str(ar["policy"])),
                status=ar["status"],
            )
        )

    return ChangeSet(
        id=str(row["id"]),
        title=str(row["title"]),
        summary=str(row["summary"]),
        violation_ids=json.loads(str(row["violation_ids"])),
        actions=actions,
        verification=VerificationResult.model_validate(json.loads(str(row["verification"]))),
        graph_version=int(row["graph_version"]),
        status=row["status"],
        interrupted_reason=str(row["interrupted_reason"]) if row["interrupted_reason"] else None,
    )


def week_days_for(now_iso: str, *, tz_name: str | None = None) -> list[str]:
    """Return the seven ISO date strings (Monday..Sunday) containing `now_iso` in `tz_name`."""
    dt = datetime.fromisoformat(now_iso)
    if tz_name:
        dt = dt.astimezone(ZoneInfo(tz_name))
    now_date = dt.date()
    monday = now_date - timedelta(days=now_date.weekday())
    return [(monday + timedelta(days=i)).isoformat() for i in range(7)]


def list_patches(lifelint_db: Path) -> list[ChangeSet]:
    """List all persisted patches ordered numerically by id."""
    with connect(lifelint_db) as conn:
        rows = conn.execute("SELECT id FROM patches ORDER BY id ASC").fetchall()

    def _sort_key(pid: str) -> tuple[int, str]:
        if pid.startswith("p_") and pid[2:].isdigit():
            return (0, f"{int(pid[2:]):012d}")
        return (1, pid)

    ids = sorted((str(row["id"]) for row in rows), key=_sort_key)
    result: list[ChangeSet] = []
    for pid in ids:
        loaded = load_patch(lifelint_db, pid)
        if loaded is not None:
            result.append(loaded)
    return result
