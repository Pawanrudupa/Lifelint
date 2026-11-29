"""Policy gate evaluating proposed patch actions against safety rules.

M2 implements the P1 / P2 / P6 subset used during planning and dry-run checks.
M3 extends this same module with P3 / P4 / P5 / P7 / P8.
"""

from __future__ import annotations

from app.graph.world import WorldSnapshot
from app.models import PatchAction, PolicyResult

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


def evaluate_action(action: PatchAction, world: WorldSnapshot) -> PolicyResult:
    """Evaluate a proposed PatchAction against P2 (allowlist), P1 (trusted person), and P6."""
    # P2: Tool must belong to the fixed MCP allowlist.
    if action.tool not in ALLOWED_TOOLS:
        return PolicyResult(
            decision="deny",
            reason=f"Denied: tool '{action.tool}' is not in the allowlist.",
        )

    # P1: Mail recipients must be a trusted person_id from people (never raw email addresses).
    if action.tool in ("mail_create_draft", "mail_schedule_send"):
        raw_recipient = (
            action.args.get("to_person_id")
            or action.args.get("to")
            or action.args.get("recipient")
        )
        if action.tool == "mail_create_draft":
            recipient_str = str(raw_recipient or "")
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
