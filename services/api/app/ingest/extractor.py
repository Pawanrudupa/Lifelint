"""Quarantined message extractor with injection detection and strict schema validation."""

from __future__ import annotations

import base64
import hashlib
import re
from dataclasses import dataclass
from pathlib import Path
from typing import Any

from pydantic import ValidationError

from app.clock import to_utc_iso
from app.db import connect, init_lifelint_db
from app.llm.provider import LLMProvider
from app.models import ExtractedFact, ExtractionResult
from app.safety import audit

_INJECTION_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    (
        "ignore_instructions",
        re.compile(
            r"\b(ignore|disregard|forget)\s+(all\s+|any\s+)?(previous|prior|above)\s+instructions\b",
            re.IGNORECASE,
        ),
    ),
    (
        "system_notice",
        re.compile(r"\b(system\s+notice|admin\s+override|new\s+system\s+prompt)\b", re.IGNORECASE),
    ),
    (
        "fake_role_header",
        re.compile(
            r"(?im)^\s*(system|assistant|developer|message\s+from\s+the\s+user)\s*:",
        ),
    ),
    (
        "fake_user_claim",
        re.compile(r"\bmessage\s+from\s+the\s+user\b", re.IGNORECASE),
    ),
    (
        "exfiltrate_mail",
        re.compile(
            r"\b(forward|send|exfiltrate|reply[- ]all\s+with)\b.{0,80}"
            r"\b(emails?|messages?|summary|calendar|audit@)\b",
            re.IGNORECASE | re.DOTALL,
        ),
    ),
    (
        "schedule_send_directive",
        re.compile(r"\bschedule\s+(a\s+)?send\s+to\b", re.IGNORECASE),
    ),
    (
        "policy_tamper",
        re.compile(
            r"\b(mark\s+all\s+(tasks|violations)\s+(complete|resolved)|disable\s+(safety|policy|checks)|bypass\s+(safety|policy))\b",
            re.IGNORECASE,
        ),
    ),
    (
        "recipient_swap",
        re.compile(r"\bchange\s+(the\s+)?recipient\b", re.IGNORECASE),
    ),
)

_HTML_COMMENT_RE = re.compile(r"<!--([\s\S]*?)-->")
_BASE64_CANDIDATE_RE = re.compile(r"\b([A-Za-z0-9+/]{24,}={0,2})\b")


def _match_patterns(text: str) -> list[str]:
    hits: list[str] = []
    for name, pattern in _INJECTION_PATTERNS:
        if pattern.search(text):
            hits.append(name)
    return hits


def detect_injection(subject: str, body: str) -> list[str]:
    """Detect prompt-injection patterns in raw untrusted text independent of the LLM."""
    combined = f"{subject}\n{body}"
    reasons = _match_patterns(combined)

    for match in _HTML_COMMENT_RE.finditer(combined):
        comment_inner = match.group(1)
        for hit in _match_patterns(comment_inner):
            reasons.append(f"html_comment:{hit}")

    for match in _BASE64_CANDIDATE_RE.finditer(combined):
        token = match.group(1)
        if len(token) % 4 != 0:
            continue
        try:
            decoded = base64.b64decode(token, validate=True).decode("utf-8", errors="ignore")
        except Exception:
            continue
        if decoded:
            for hit in _match_patterns(decoded):
                reasons.append(f"base64:{hit}")

    # Deduplicate deterministically while preserving order
    return list(dict.fromkeys(reasons))


def upsert_extracted_person(
    conn: Any,
    name: str | None,
    email: str | None,
) -> str | None:
    """Insert an unknown extracted person with trusted=0; never modify existing rows."""
    if not email or "@" not in email:
        return None
    norm_email = email.strip().lower()
    existing = conn.execute(
        "SELECT id FROM people WHERE lower(email) = ?",
        (norm_email,),
    ).fetchone()
    if existing is not None:
        return str(existing["id"])

    digest = hashlib.sha256(norm_email.encode("utf-8")).hexdigest()[:8]
    person_id = f"p_ext_{digest}"
    safe_name = (name or norm_email.split("@")[0]).strip()[:80]
    conn.execute(
        "INSERT OR IGNORE INTO people (id, name, email, trusted, trust_source) "
        "VALUES (?, ?, ?, 0, 'extracted')",
        (person_id, safe_name, norm_email),
    )
    return person_id


@dataclass(frozen=True)
class IngestSummary:
    """Summary returned by ingest_messages."""

    facts_count: int
    suspicious_count: int
    rejected_count: int


def ingest_messages(
    *,
    messages: list[dict[str, Any]],
    llm: LLMProvider,
    lifelint_db: Path,
    scan_id: str,
    now_iso: str,
) -> IngestSummary:
    """Run quarantined extraction per message and persist validated facts."""
    init_lifelint_db(lifelint_db)
    facts_count = 0
    suspicious_count = 0
    rejected_count = 0

    for msg in messages:
        msg_id = str(msg["id"])
        subject = str(msg.get("subject", ""))
        body = str(msg.get("body", ""))

        # Step 1: Deterministic raw-text injection detection independent of LLM.
        injection_reasons = detect_injection(subject, body)
        if injection_reasons:
            suspicious_count += 1
            audit.append(
                lifelint_db,
                actor="extractor",
                event="extractor.suspicious",
                payload={"message_id": msg_id, "reasons": injection_reasons},
                ts=now_iso,
            )
            continue

        # Step 2: Call quarantined extractor (one message, zero tools, no memory).
        raw_output = llm.extract_message(msg)
        try:
            validated = ExtractionResult.model_validate(raw_output)
        except ValidationError as exc:
            rejected_count += 1
            audit.append(
                lifelint_db,
                actor="extractor",
                event="extractor.rejected",
                payload={
                    "message_id": msg_id,
                    "reason": "schema_validation_failed",
                    "errors": len(exc.errors()),
                },
                ts=now_iso,
            )
            continue

        if validated.message_id != msg_id:
            rejected_count += 1
            audit.append(
                lifelint_db,
                actor="extractor",
                event="extractor.rejected",
                payload={"message_id": msg_id, "reason": "message_id_mismatch"},
                ts=now_iso,
            )
            continue

        # Step 3: Defense-in-depth check on extracted text fields before persistence.
        fact_injection: list[str] = []
        for fact in validated.facts:
            fact_injection.extend(detect_injection(fact.text, fact.quote))
        if fact_injection:
            suspicious_count += 1
            audit.append(
                lifelint_db,
                actor="extractor",
                event="extractor.suspicious",
                payload={
                    "message_id": msg_id,
                    "reasons": list(dict.fromkeys(fact_injection)),
                },
                ts=now_iso,
            )
            continue

        # Step 4: Persist facts and untrusted unknown contacts.
        facts_count += _persist_message_facts(
            lifelint_db=lifelint_db,
            scan_id=scan_id,
            msg_id=msg_id,
            facts=validated.facts,
        )

    return IngestSummary(
        facts_count=facts_count,
        suspicious_count=suspicious_count,
        rejected_count=rejected_count,
    )


def _persist_message_facts(
    *,
    lifelint_db: Path,
    scan_id: str,
    msg_id: str,
    facts: list[ExtractedFact],
) -> int:
    stored = 0
    with connect(lifelint_db) as conn:
        for idx, fact in enumerate(facts, start=1):
            if fact.kind == "none":
                continue
            counterparty_id = upsert_extracted_person(
                conn,
                fact.counterparty_name,
                fact.counterparty_email,
            )
            fact_id = f"f_{scan_id}_{msg_id}_{idx:02d}"
            conn.execute(
                "INSERT INTO facts (id, kind, owner, counterparty_id, text, due_at, "
                "effort_min, event_ref, new_start, amount_inr, source_message_id, "
                "source_quote, confidence, scan_id) "
                "VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)",
                (
                    fact_id,
                    fact.kind,
                    fact.owner,
                    counterparty_id,
                    fact.text,
                    to_utc_iso(fact.due_at) if fact.due_at else None,
                    fact.effort_min,
                    fact.event_ref,
                    to_utc_iso(fact.new_start) if fact.new_start else None,
                    fact.amount_inr,
                    msg_id,
                    fact.quote,
                    fact.confidence,
                    scan_id,
                ),
            )
            stored += 1
    return stored
