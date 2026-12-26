"""Deterministic PolicyGate implementing all 8 safety rules P1-P8."""

from __future__ import annotations

import re
from pathlib import Path
from typing import Any, cast

from app.clock import parse_aware_utc
from app.db import connect, get_graph_version
from app.graph.world import WorldSnapshot
from app.models import PatchAction, PolicyResult
from app.safety.trust import QUOTED_FREE_TEXT_ARGS, Tagged, is_untrusted_free_text_origin

ALLOWED_TOOLS = frozenset(
    {
        "calendar_create_event",
        "calendar_move_event",
        "calendar_create_reminder",
        "calendar_delete_event",
        "mail_create_draft",
        "mail_schedule_send",
        "mail_delete_draft",
        "mail_cancel_send",
    }
)

_URL_RE = re.compile(r"(?:https?://\S+|\bwww\.[A-Za-z0-9.-]+\.[A-Za-z]{2,}\S*)", re.IGNORECASE)
_EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")


def count_writes_today(lifelint_db: Path, now_iso: str) -> int:
    """Count completed MCP write steps recorded on the same UTC calendar date in audit_log."""
    target_date = parse_aware_utc(now_iso).date()
    with connect(lifelint_db) as conn:
        rows = conn.execute(
            "SELECT ts FROM audit_log WHERE event = 'executor.step'",
        ).fetchall()
    count = 0
    for row in rows:
        raw_ts = row["ts"]
        if not isinstance(raw_ts, str) or not raw_ts.strip():
            continue
        try:
            if parse_aware_utc(raw_ts).date() == target_date:
                count += 1
        except ValueError:
            continue
    return count


def _resolve_draft_recipient(
    draft_id: str,
    world: WorldSnapshot,
    prior_actions: list[PatchAction] | None,
) -> str | None:
    for d in world.drafts:
        if d.id == draft_id:
            return d.to_person_id
    if prior_actions:
        for prev in prior_actions:
            if prev.tool == "mail_create_draft":
                return str(prev.args.get("to_person_id", ""))
    return None


def redact_emails(text: str) -> str:
    """Replace email-like substrings with a neutral placeholder before logging or auditing."""
    return _EMAIL_RE.sub("[redacted-email]", text)


def _check_mail_smuggling(
    text: str,
    trusted_emails: set[str],
) -> str | None:
    if _URL_RE.search(text):
        return "Denied: mail content contains an external URL, which could smuggle data."
    for match in _EMAIL_RE.finditer(text):
        addr = match.group(0).lower()
        if addr not in trusted_emails:
            return "Denied: mail content references an untrusted email address."
    return None


def evaluate_action(
    action: PatchAction,
    world: WorldSnapshot,
    *,
    patch_graph_version: int | None = None,
    current_graph_version: int | None = None,
    daily_write_budget: int | None = None,
    writes_used_today: int = 0,
    arg_provenance: dict[str, Tagged[Any]] | None = None,
    prior_actions: list[PatchAction] | None = None,
    lifelint_db: Path | None = None,
) -> PolicyResult:
    """Evaluate a PatchAction against P1-P8 and return allow / ask / deny with reason."""
    # P2: Tool must belong to the fixed MCP allowlist.
    if action.tool not in ALLOWED_TOOLS:
        return PolicyResult(
            decision="deny",
            reason=f"Denied: tool '{action.tool}' is not in the allowlist.",
        )

    # P7: Patch graph_version must match current graph_version (no stale approvals).
    if patch_graph_version is not None:
        if current_graph_version is not None:
            live_gv = current_graph_version
        elif lifelint_db is not None:
            live_gv = get_graph_version(lifelint_db)
        else:
            live_gv = world.graph_version
        if patch_graph_version != live_gv:
            return PolicyResult(
                decision="deny",
                reason=(
                    f"Denied: patch graph version ({patch_graph_version}) is stale "
                    f"(current is {live_gv}). Re-plan before merging."
                ),
            )

    # P8: Untrusted free-text values may only populate quoted body/subject/title strings.
    for arg_name, raw_val in action.args.items():
        if arg_name in QUOTED_FREE_TEXT_ARGS:
            continue
        tagged: Tagged[Any] | None = (
            cast(Tagged[Any], raw_val)
            if isinstance(raw_val, Tagged)
            else (arg_provenance.get(arg_name) if arg_provenance else None)
        )
        if tagged is not None and is_untrusted_free_text_origin(tagged):
            return PolicyResult(
                decision="deny",
                reason=(f"Denied: untrusted free-text data cannot control argument '{arg_name}'."),
            )
        if isinstance(raw_val, str) and raw_val.strip():
            for fact in world.facts:
                if raw_val.strip() in (fact.text.strip(), fact.source_quote.strip()):
                    return PolicyResult(
                        decision="deny",
                        reason=(f"Denied: argument '{arg_name}' copies untrusted message text."),
                    )

    # P1: Recipients must reference trusted person_id rows (raw email addresses rejected).
    if action.tool in ("mail_create_draft", "mail_schedule_send"):
        if "to" in action.args or "recipient" in action.args:
            bad = action.args.get("to") or action.args.get("recipient")
            return PolicyResult(
                decision="deny",
                reason=f"Denied: recipient {bad} is not a trusted contact.",
            )

        if action.tool == "mail_create_draft":
            recipient_str = str(action.args.get("to_person_id") or "")
            if not recipient_str or "@" in recipient_str:
                who = recipient_str or "<missing>"
                return PolicyResult(
                    decision="deny",
                    reason=f"Denied: recipient {who} is not a trusted contact.",
                )
            person = world.people.get(recipient_str)
            if person is None or not person.trusted:
                return PolicyResult(
                    decision="deny",
                    reason=f"Denied: recipient {recipient_str} is not a trusted contact.",
                )
        else:
            draft_id = str(action.args.get("draft_id") or "")
            to_pid = _resolve_draft_recipient(draft_id, world, prior_actions)
            person = world.people.get(to_pid) if to_pid else None
            if person is None or not person.trusted:
                return PolicyResult(
                    decision="deny",
                    reason=(f"Denied: draft '{draft_id}' recipient is not a trusted contact."),
                )

    # P5: Mail body/subject must contain no URLs or untrusted email addresses.
    if action.tool == "mail_create_draft":
        trusted_emails = {p.email.lower() for p in world.people.values() if p.trusted}
        for field in ("subject", "body"):
            text_val = str(action.args.get(field) or "")
            smuggle_err = _check_mail_smuggling(text_val, trusted_emails)
            if smuggle_err is not None:
                return PolicyResult(decision="deny", reason=smuggle_err)

    # P4: Daily write budget cap.
    if daily_write_budget is not None:
        used = (
            writes_used_today
            if lifelint_db is None
            else max(writes_used_today, count_writes_today(lifelint_db, world.now))
        )
        if used >= daily_write_budget:
            return PolicyResult(
                decision="deny",
                reason=f"Denied: daily write budget ({daily_write_budget}) exceeded.",
            )

    # P3: Irreversible actions (mail_schedule_send) always require explicit per-action approval.
    if action.risk == "irreversible" or action.tool == "mail_schedule_send":
        return PolicyResult(
            decision="ask",
            reason=("Needs approval: sending mail is irreversible after the settle window."),
        )

    # P6: Moving an event marked movable=0 requires explicit user approval ('ask').
    if action.tool == "calendar_move_event":
        event_id = str(action.args.get("event_id", ""))
        event = next((ev for ev in world.events if ev.id == event_id), None)
        if event is not None and not event.movable:
            return PolicyResult(
                decision="ask",
                reason=f"Needs approval: '{event.title}' is marked immovable on your calendar.",
            )

    if action.tool == "mail_create_draft":
        return PolicyResult(
            decision="allow",
            reason="Draft only to trusted contact; nothing will be sent.",
        )

    return PolicyResult(
        decision="allow",
        reason="Reversible write on own calendar within policy.",
    )
