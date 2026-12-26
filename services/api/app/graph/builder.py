"""Graph builder constructing WorldSnapshot nodes and typed edges."""

from __future__ import annotations

import json
from datetime import datetime
from pathlib import Path
from typing import Any

from app.clock import to_utc_iso
from app.db import connect, init_all_dbs
from app.graph.world import (
    DraftRecord,
    EdgeRecord,
    EventRecord,
    FactRecord,
    MessageRecord,
    PersonRecord,
    WorldSnapshot,
    fact_matches_event,
)


def compute_edges(
    facts: list[FactRecord],
    events: list[EventRecord],
) -> list[EdgeRecord]:
    """Compute derived_from, promised_to, scheduled_as, and conflicts_with edges."""
    edges: list[EdgeRecord] = []

    for fact in facts:
        edges.append(
            EdgeRecord(
                src_type="fact",
                src_id=fact.id,
                dst_type="message",
                dst_id=fact.source_message_id,
                rel="derived_from",
            )
        )
        if fact.counterparty_id:
            edges.append(
                EdgeRecord(
                    src_type="fact",
                    src_id=fact.id,
                    dst_type="person",
                    dst_id=fact.counterparty_id,
                    rel="promised_to",
                )
            )
        for ev in events:
            if fact.kind in ("promise", "deadline") and ev.kind == "work":
                if fact_matches_event(fact, ev):
                    edges.append(
                        EdgeRecord(
                            src_type="fact",
                            src_id=fact.id,
                            dst_type="event",
                            dst_id=ev.id,
                            rel="scheduled_as",
                            valid_from=ev.start,
                            valid_to=ev.end,
                        )
                    )
            elif fact.kind == "renewal" and ev.kind == "reminder":
                if fact_matches_event(fact, ev):
                    edges.append(
                        EdgeRecord(
                            src_type="fact",
                            src_id=fact.id,
                            dst_type="event",
                            dst_id=ev.id,
                            rel="scheduled_as",
                            valid_from=ev.start,
                            valid_to=ev.end,
                        )
                    )
            elif fact.kind == "date_change" and fact_matches_event(fact, ev):
                edges.append(
                    EdgeRecord(
                        src_type="fact",
                        src_id=fact.id,
                        dst_type="event",
                        dst_id=ev.id,
                        rel="scheduled_as",
                        valid_from=ev.start,
                        valid_to=ev.end,
                    )
                )

    parsed_events = [
        (ev, datetime.fromisoformat(ev.start), datetime.fromisoformat(ev.end)) for ev in events
    ]
    for i, (ev_a, start_a, end_a) in enumerate(parsed_events):
        for ev_b, start_b, end_b in parsed_events[i + 1 :]:
            if start_a < end_b and start_b < end_a:
                edges.append(
                    EdgeRecord(
                        src_type="event",
                        src_id=ev_a.id,
                        dst_type="event",
                        dst_id=ev_b.id,
                        rel="conflicts_with",
                        valid_from=max(start_a, start_b).isoformat(),
                        valid_to=min(end_a, end_b).isoformat(),
                    )
                )

    return edges


def build_graph(
    *,
    workspace_db: Path,
    lifelint_db: Path,
    scan_id: str,
    graph_version: int,
    now_iso: str,
    raw_events: list[dict[str, Any]],
    raw_messages: list[dict[str, Any]],
) -> WorldSnapshot:
    """Build edges for scan_id, persist them in lifelint.db, and return WorldSnapshot."""
    init_all_dbs(workspace_db, lifelint_db)

    with connect(workspace_db) as wconn:
        draft_rows = wconn.execute(
            "SELECT id, to_person_id, subject, body, created_at FROM drafts ORDER BY id ASC"
        ).fetchall()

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

    edges = compute_edges(facts, events)

    with connect(lifelint_db) as lconn:
        lconn.execute("DELETE FROM edges WHERE scan_id = ?", (scan_id,))
        for edge in edges:
            lconn.execute(
                "INSERT INTO edges (src_type, src_id, dst_type, dst_id, rel, "
                "valid_from, valid_to, meta, scan_id) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    edge.src_type,
                    edge.src_id,
                    edge.dst_type,
                    edge.dst_id,
                    edge.rel,
                    to_utc_iso(edge.valid_from) if edge.valid_from else None,
                    to_utc_iso(edge.valid_to) if edge.valid_to else None,
                    json.dumps(edge.meta),
                    scan_id,
                ),
            )

    return WorldSnapshot(
        now=now_iso,
        graph_version=graph_version,
        scan_id=scan_id,
        people=people,
        facts=facts,
        events=events,
        messages=messages,
        drafts=drafts,
        edges=edges,
    )
