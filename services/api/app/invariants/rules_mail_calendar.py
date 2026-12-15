"""Cross-channel invariants: DATE_DISAGREEMENT, RENEWAL_REMINDER, UNANSWERED_REQUEST."""

from __future__ import annotations

from datetime import datetime, timedelta

from app.graph.world import WorldSnapshot, fact_matches_event
from app.invariants.base import Invariant
from app.invariants.severity import (
    date_disagreement_severity,
    due_severity,
    unanswered_severity,
)
from app.models import Evidence, Violation
from app.settings_store import UserSettings


class DateDisagreementInvariant(Invariant):
    """Email date_change facts must match the calendar event start time."""

    id = "DATE_DISAGREEMENT"

    def check(
        self,
        world: WorldSnapshot,
        *,
        user_settings: UserSettings | None = None,
    ) -> list[Violation]:
        active = user_settings or UserSettings()
        tz = active.zone_info()
        violations: list[Violation] = []
        for fact in world.facts:
            if fact.kind != "date_change" or not fact.new_start:
                continue
            new_dt = datetime.fromisoformat(fact.new_start)
            for ev in world.events:
                if ev.kind == "reminder":
                    continue
                if not fact_matches_event(fact, ev):
                    continue
                ev_dt = datetime.fromisoformat(ev.start)
                if ev_dt != new_dt:
                    new_disp = new_dt.astimezone(tz)
                    ev_disp = ev_dt.astimezone(tz)
                    violations.append(
                        Violation(
                            id=f"tmp_{self.id}_{ev.id}",
                            invariant=self.id,
                            severity=date_disagreement_severity(),
                            title=(
                                f"{ev.title} moved in email, still {ev_disp.strftime('%a %H:%M')} "
                                "on calendar"
                            ),
                            explanation=(
                                f"Email states {new_disp.strftime('%a %d %b %H:%M')}, "
                                f"while calendar event '{ev.title}' is on "
                                f"{ev_disp.strftime('%a %d %b %H:%M')}."
                            ),
                            evidence=[
                                Evidence(
                                    source_type="mail",
                                    source_id=fact.source_message_id,
                                    quote=fact.source_quote,
                                    trust="untrusted",
                                ),
                                Evidence(
                                    source_type="event",
                                    source_id=ev.id,
                                    trust="untrusted",
                                ),
                            ],
                            entity_ids=[ev.id, fact.id],
                            due_at=fact.new_start,
                            status="open",
                        )
                    )
        return violations


class RenewalReminderInvariant(Invariant):
    """Renewals due within the configured horizon need a reminder ahead of time."""

    id = "RENEWAL_REMINDER"

    def check(
        self,
        world: WorldSnapshot,
        *,
        user_settings: UserSettings | None = None,
    ) -> list[Violation]:
        active = user_settings or UserSettings()
        tz = active.zone_info()
        now_dt = datetime.fromisoformat(world.now)
        horizon = now_dt + timedelta(days=active.horizon_days)
        lead_days = active.thresholds.renewal_reminder_lead_days
        short_lead = min(2, lead_days)
        violations: list[Violation] = []

        for fact in world.facts:
            if fact.kind != "renewal" or not fact.due_at:
                continue
            due_dt = datetime.fromisoformat(fact.due_at)
            if due_dt < now_dt or due_dt > horizon:
                continue

            lead = (
                timedelta(days=lead_days)
                if (due_dt - now_dt) >= timedelta(days=lead_days)
                else timedelta(days=short_lead)
            )
            latest_reminder = due_dt - lead if lead < (due_dt - now_dt) else due_dt

            has_reminder = False
            for ev in world.events:
                if ev.kind != "reminder":
                    continue
                if not fact_matches_event(fact, ev):
                    continue
                rem_dt = datetime.fromisoformat(ev.start)
                if rem_dt <= latest_reminder and rem_dt <= due_dt:
                    has_reminder = True
                    break

            if not has_reminder:
                due_disp = due_dt.astimezone(tz)
                violations.append(
                    Violation(
                        id=f"tmp_{self.id}_{fact.id}",
                        invariant=self.id,
                        severity=due_severity(world.now, fact.due_at),
                        title=f"{fact.text} — no reminder set",
                        explanation=(
                            f"Renewal is due {due_disp.strftime('%a %d %b %H:%M')} with no "
                            "reminder scheduled ahead of time."
                        ),
                        evidence=[
                            Evidence(
                                source_type="mail",
                                source_id=fact.source_message_id,
                                quote=fact.source_quote,
                                trust="untrusted",
                            ),
                            Evidence(
                                source_type="fact",
                                source_id=fact.id,
                                quote=fact.text,
                                trust="untrusted",
                            ),
                        ],
                        entity_ids=[fact.id],
                        due_at=fact.due_at,
                        status="open",
                    )
                )

        return violations


class UnansweredRequestInvariant(Invariant):
    """Requests to me older than the configured window need an outgoing reply or pending draft."""

    id = "UNANSWERED_REQUEST"

    def check(
        self,
        world: WorldSnapshot,
        *,
        user_settings: UserSettings | None = None,
    ) -> list[Violation]:
        active = user_settings or UserSettings()
        now_dt = datetime.fromisoformat(world.now)
        unanswered_delta = timedelta(days=active.thresholds.unanswered_request_days)
        msg_by_id = {m.id: m for m in world.messages}
        violations: list[Violation] = []

        for fact in world.facts:
            if fact.kind != "request" or fact.owner != "other":
                continue
            src_msg = msg_by_id.get(fact.source_message_id)
            if src_msg is None:
                continue
            sent_dt = datetime.fromisoformat(src_msg.sent_at)
            if (now_dt - sent_dt) <= unanswered_delta:
                continue

            replied = any(
                m.direction == "out"
                and m.thread_id == src_msg.thread_id
                and datetime.fromisoformat(m.sent_at) > sent_dt
                for m in world.messages
            )
            has_draft = bool(
                fact.counterparty_id
                and any(d.to_person_id == fact.counterparty_id for d in world.drafts)
            )
            if not replied and not has_draft:
                person = world.people.get(fact.counterparty_id) if fact.counterparty_id else None
                who = person.name if person else src_msg.from_addr
                age_days = int((now_dt - sent_dt).total_seconds() // 86400)
                violations.append(
                    Violation(
                        id=f"tmp_{self.id}_{fact.id}",
                        invariant=self.id,
                        severity=unanswered_severity(),
                        title=f"Unanswered request from {who}",
                        explanation=(
                            f"{who} asked '{src_msg.subject}' {age_days} days ago "
                            "and has no reply yet."
                        ),
                        evidence=[
                            Evidence(
                                source_type="mail",
                                source_id=fact.source_message_id,
                                quote=fact.source_quote,
                                trust="untrusted",
                            ),
                            Evidence(
                                source_type="fact",
                                source_id=fact.id,
                                quote=fact.text,
                                trust="untrusted",
                            ),
                        ],
                        entity_ids=[fact.id],
                        due_at=fact.due_at,
                        status="open",
                    )
                )

        return violations
