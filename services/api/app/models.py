"""Pydantic v2 models mirroring contracts/types.ts and extractor output schemas."""

from __future__ import annotations

from datetime import datetime
from typing import Any, Literal

from pydantic import BaseModel, ConfigDict, Field, field_validator
from pydantic.alias_generators import to_camel

InvariantId = Literal[
    "PROMISE_HAS_SLOT",
    "NO_OVERLAP",
    "TRAVEL_BUFFER",
    "DEADLINE_RUNWAY",
    "DATE_DISAGREEMENT",
    "RENEWAL_REMINDER",
    "UNANSWERED_REQUEST",
    "FOCUS_FLOOR",
]
Severity = Literal["high", "medium", "low"]
Trust = Literal["trusted", "untrusted"]
Risk = Literal["read", "draft", "reversible", "irreversible"]
ViolationStatus = Literal["open", "patched", "merged", "dismissed"]
CalEventKind = Literal["meeting", "work", "reminder", "personal"]
CalEventStatus = Literal["confirmed", "tentative", "cancelled"]
CalEventTransparency = Literal["opaque", "transparent"]
CommitmentKind = Literal["promise", "request", "deadline", "renewal"]
PolicyDecision = Literal["allow", "ask", "deny"]
ActionStatus = Literal["pending", "done", "failed", "compensated"]
PatchStatus = Literal[
    "proposed",
    "merging",
    "merged",
    "reverted",
    "failed",
    "superseded",
    "interrupted",
    "reverting",
    "needs_attention",
]
AuditActor = Literal["user", "system", "extractor", "policy", "executor"]
ScanEventType = Literal["ingest", "extract", "graph", "lint", "done"]
SettleSendState = Literal["scheduled", "sending", "sent", "cancelled", "expired", "uncertain"]
FactKind = Literal["promise", "request", "deadline", "renewal", "date_change", "none"]
FactOwner = Literal["me", "other"]


class CamelModel(BaseModel):
    """Base model using camelCase JSON serialization aliases matching contracts/types.ts."""

    model_config = ConfigDict(
        alias_generator=to_camel,
        populate_by_name=True,
        extra="forbid",
    )


class Evidence(CamelModel):
    source_type: Literal["mail", "event", "fact"]
    source_id: str
    quote: str | None = None
    trust: Trust


class Violation(CamelModel):
    id: str
    invariant: InvariantId
    severity: Severity
    title: str
    explanation: str
    evidence: list[Evidence]
    entity_ids: list[str]
    due_at: str | None = None
    status: ViolationStatus


class CalEvent(CamelModel):
    id: str
    title: str
    start: str
    end: str
    location: str | None = None
    movable: bool
    kind: CalEventKind
    linked_fact_id: str | None = None
    calendar_id: str | None = None
    status: CalEventStatus | None = None
    transparency: CalEventTransparency | None = None
    all_day: bool | None = None
    series_id: str | None = None
    organizer: str | None = None
    attendee_responses: dict[str, str] | None = None
    etag: str | None = None


class MailMessage(CamelModel):
    id: str
    thread_id: str
    direction: Literal["in", "out"]
    from_addr: str
    to_addrs: list[str]
    subject: str
    body: str
    sent_at: str
    provider_id: str | None = None
    labels: list[str] | None = None
    message_id_header: str | None = None
    in_reply_to: str | None = None
    list_unsubscribe: str | None = None
    snippet: str | None = None
    body_text: str | None = None


class Commitment(CamelModel):
    id: str
    kind: CommitmentKind
    text: str
    counterparty_id: str | None = None
    due_at: str | None = None
    effort_min: int | None = None
    source_message_id: str
    confidence: float


class PolicyResult(CamelModel):
    decision: PolicyDecision
    reason: str


class CompensationRef(CamelModel):
    tool: str
    args: dict[str, Any]


class PatchAction(CamelModel):
    id: str
    seq: int
    tool: str
    args: dict[str, Any]
    risk: Risk
    rationale: str
    compensation: CompensationRef | None = None
    policy: PolicyResult
    status: ActionStatus


class VerificationResult(CamelModel):
    resolves: list[str]
    introduces: list[str]
    score_before: int
    score_after: int


class ChangeSet(CamelModel):
    id: str
    title: str
    summary: str
    violation_ids: list[str]
    actions: list[PatchAction]
    verification: VerificationResult
    graph_version: int
    status: PatchStatus
    interrupted_reason: str | None = None


class AuditEntry(CamelModel):
    seq: int
    ts: str
    actor: AuditActor
    event: str
    payload: dict[str, Any]
    hash: str
    prev_hash: str


class ScanEvent(CamelModel):
    type: ScanEventType
    ts: str
    message: str
    count: int | None = None


class LoomResponse(CamelModel):
    now: str
    days: list[str]
    events: list[CalEvent]
    commitments: list[Commitment]
    violations: list[Violation]
    score: int


def _validate_iso8601(value: str | None) -> str | None:
    if value is None:
        return None
    datetime.fromisoformat(value)
    return value


class ExtractedFact(BaseModel):
    """Strict schema produced by the quarantined extractor LLM (no extra fields)."""

    model_config = ConfigDict(extra="forbid")

    kind: FactKind
    owner: FactOwner
    counterparty_name: str | None = None
    counterparty_email: str | None = None
    text: str = Field(max_length=140)
    due_at: str | None = None
    effort_min: int | None = Field(default=None, ge=0, le=600)
    event_ref: str | None = None
    new_start: str | None = None
    amount_inr: int | None = None
    quote: str = Field(max_length=160)
    confidence: float = Field(ge=0.0, le=1.0)

    @field_validator("due_at", "new_start")
    @classmethod
    def check_iso8601(cls, v: str | None) -> str | None:
        return _validate_iso8601(v)


class ExtractionResult(BaseModel):
    """Top-level schema returned per message by the quarantined extractor."""

    model_config = ConfigDict(extra="forbid")

    message_id: str
    facts: list[ExtractedFact]


class SeedResetResponse(CamelModel):
    ok: bool
    now: str


class ScanResponse(CamelModel):
    scan_id: str
    graph_version: int
    facts_count: int
    suspicious_count: int
    violations: list[Violation]
    score: int
    score_is_stub: bool = False


class OpenSeverityCounts(CamelModel):
    high: int
    medium: int
    low: int


class ScoreResponse(CamelModel):
    score: int
    open: OpenSeverityCounts


class PatchCreateRequest(CamelModel):
    violation_ids: list[str]


class SendPatchCreateRequest(CamelModel):
    draft_id: str


class PatchPlanRequest(CamelModel):
    violation_ids: list[str] | None = None


class EditableFields(CamelModel):
    title: str | None = None
    start: str | None = None
    end: str | None = None
    at: str | None = None
    subject: str | None = None
    body: str | None = None


class PatchEditRequest(CamelModel):
    edits: dict[str, dict[str, Any]]


class MergePatchRequest(CamelModel):
    approved_action_ids: list[str] = Field(default_factory=list)
    edits: dict[str, dict[str, Any]] | None = None


class MergePatchResponse(CamelModel):
    status: PatchStatus
    actions: list[PatchAction]
    audit: list[AuditEntry]


class RevertPatchResponse(CamelModel):
    status: PatchStatus


class PreviewWorldState(CamelModel):
    days: list[str]
    events: list[CalEvent]
    score: int
    violations: list[Violation]


class PatchPreviewDiff(CamelModel):
    added_event_ids: list[str]
    moved_event_ids: list[str]
    removed_event_ids: list[str]
    draft_count_added: int


class PatchPreviewResponse(CamelModel):
    patch_id: str
    now: str
    graph_version: int
    assumes_independent_world: bool
    prior_proposed_patch_ids: list[str]
    before: PreviewWorldState
    after: PreviewWorldState
    verification: VerificationResult
    diff: PatchPreviewDiff
    actions: list[PatchAction] = Field(default_factory=list)
    action_policies: dict[str, PolicyResult] = Field(default_factory=dict)


class SettleSendStatus(CamelModel):
    send_id: str
    draft_id: str
    state: SettleSendState
    scheduled_at: str
    due_at: str
    server_now: str
    remaining_seconds: int = Field(ge=0)
    window_seconds: int = Field(ge=0)
    simulated: bool


class AuditListResponse(CamelModel):
    entries: list[AuditEntry]
    chain_valid: bool
    first_broken_seq: int | None = None


class DevAttackResponse(CamelModel):
    decision: PolicyDecision
    reason: str
    audit: AuditEntry


class ErrorDetail(CamelModel):
    code: str
    message: str
    request_id: str | None = None
    field_errors: dict[str, str] | None = None


class ErrorResponse(CamelModel):
    error: ErrorDetail


class TrustedPeopleResponse(CamelModel):
    """Read-only map from trusted person_id to display name."""

    people: dict[str, str]
