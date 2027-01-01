// Source of truth for API shapes. Backend pydantic models must match these.
export type InvariantId =
  | 'PROMISE_HAS_SLOT' | 'NO_OVERLAP' | 'TRAVEL_BUFFER' | 'DEADLINE_RUNWAY'
  | 'DATE_DISAGREEMENT' | 'RENEWAL_REMINDER' | 'UNANSWERED_REQUEST' | 'FOCUS_FLOOR';
export type Severity = 'high' | 'medium' | 'low';
export type Trust = 'trusted' | 'untrusted';
export type Risk = 'read' | 'draft' | 'reversible' | 'irreversible';
export type ViolationStatus = 'open' | 'patched' | 'merged' | 'dismissed';
export type CalEventKind = 'meeting' | 'work' | 'reminder' | 'personal';
export type CalEventStatus = 'confirmed' | 'tentative' | 'cancelled';
export type CalEventTransparency = 'opaque' | 'transparent';
export type CommitmentKind = 'promise' | 'request' | 'deadline' | 'renewal';
export type PolicyDecision = 'allow' | 'ask' | 'deny';
export type ActionStatus = 'pending' | 'done' | 'failed' | 'compensated';
export type PatchStatus = 'proposed' | 'merging' | 'merged' | 'reverted' | 'failed' | 'superseded' | 'interrupted' | 'reverting' | 'needs_attention';
export type AuditActor = 'user' | 'system' | 'extractor' | 'policy' | 'executor';
export type ScanEventType = 'ingest' | 'extract' | 'graph' | 'lint' | 'done';
export type SettleSendState = 'scheduled' | 'sending' | 'sent' | 'cancelled' | 'expired' | 'uncertain';

export interface Evidence { sourceType: 'mail' | 'event' | 'fact'; sourceId: string; quote?: string | null; trust: Trust }

export interface Violation {
  id: string; invariant: InvariantId; severity: Severity;
  title: string; explanation: string; evidence: Evidence[];
  entityIds: string[]; dueAt: string | null;
  status: ViolationStatus;
}

export interface CalEvent {
  id: string;
  title: string;
  start: string;
  end: string;
  location: string | null;
  movable: boolean;
  kind: CalEventKind;
  linkedFactId?: string | null;
  calendarId?: string | null;
  status?: CalEventStatus | null;
  transparency?: CalEventTransparency | null;
  allDay?: boolean | null;
  seriesId?: string | null;
  organizer?: string | null;
  attendeeResponses?: Record<string, string> | null;
  etag?: string | null;
}

export interface MailMessage {
  id: string;
  threadId: string;
  direction: 'in' | 'out';
  fromAddr: string;
  toAddrs: string[];
  subject: string;
  body: string;
  sentAt: string;
  providerId?: string | null;
  labels?: string[] | null;
  messageIdHeader?: string | null;
  inReplyTo?: string | null;
  listUnsubscribe?: string | null;
  snippet?: string | null;
  bodyText?: string | null;
}
export interface Commitment { id: string; kind: CommitmentKind; text: string; counterpartyId: string | null; dueAt: string | null; effortMin: number | null; sourceMessageId: string; confidence: number }

export interface PolicyResult { decision: PolicyDecision; reason: string }
export interface CompensationRef { tool: string; args: Record<string, unknown> }
export interface PatchAction {
  id: string; seq: number; tool: string; args: Record<string, unknown>;
  risk: Risk; rationale: string;
  compensation: CompensationRef | null;
  policy: PolicyResult; status: ActionStatus;
}
export interface VerificationResult { resolves: string[]; introduces: string[]; scoreBefore: number; scoreAfter: number }
export interface ChangeSet {
  id: string; title: string; summary: string; violationIds: string[];
  actions: PatchAction[];
  verification: VerificationResult;
  graphVersion: number;
  status: PatchStatus;
  interruptedReason?: string | null;
}
export interface AuditEntry { seq: number; ts: string; actor: AuditActor; event: string; payload: Record<string, unknown>; hash: string; prevHash: string }
export interface ScanEvent { type: ScanEventType; ts: string; message: string; count?: number | null }
export interface LoomResponse { now: string; days: string[]; events: CalEvent[]; commitments: Commitment[]; violations: Violation[]; score: number }
export interface SeedResetResponse { ok: boolean; now: string }
export interface ScanResponse {
  scanId: string; graphVersion: number; factsCount: number; suspiciousCount: number;
  violations: Violation[]; score: number; scoreIsStub: boolean;
}
export interface OpenSeverityCounts { high: number; medium: number; low: number }
export interface ScoreResponse { score: number; open: OpenSeverityCounts }
export interface PatchCreateRequest { violationIds: string[] }
export interface SendPatchCreateRequest { draftId: string }
export interface PatchPlanRequest { violationIds?: string[] | null }
export interface EditableFields {
  title?: string;
  start?: string;
  end?: string;
  at?: string;
  subject?: string;
  body?: string;
}
export interface PatchEditRequest { edits: Record<string, EditableFields> }
export interface MergePatchRequest { approvedActionIds: string[]; edits?: Record<string, EditableFields | Record<string, unknown>> | null }
export interface MergePatchResponse { status: PatchStatus; actions: PatchAction[]; audit: AuditEntry[] }
export interface RevertPatchResponse { status: PatchStatus }
export interface PreviewWorldState {
  days: string[];
  events: CalEvent[];
  score: number;
  violations: Violation[];
}
export interface PatchPreviewDiff {
  addedEventIds: string[];
  movedEventIds: string[];
  removedEventIds: string[];
  draftCountAdded: number;
}
export interface PatchPreviewResponse {
  patchId: string;
  now: string;
  graphVersion: number;
  assumesIndependentWorld: boolean;
  priorProposedPatchIds: string[];
  before: PreviewWorldState;
  after: PreviewWorldState;
  verification: VerificationResult;
  diff: PatchPreviewDiff;
  actions?: PatchAction[];
  actionPolicies?: Record<string, PolicyResult>;
}
export interface SettleSendStatus {
  sendId: string;
  draftId: string;
  state: SettleSendState;
  scheduledAt: string;
  dueAt: string;
  serverNow: string;
  remainingSeconds: number;
  windowSeconds: number;
  simulated: boolean;
}
export interface AuditListResponse { entries: AuditEntry[]; chainValid: boolean; firstBrokenSeq?: number | null }
export interface DevAttackResponse { decision: PolicyDecision; reason: string; audit: AuditEntry }
export interface ErrorDetail { code: string; message: string; requestId?: string | null; fieldErrors?: Record<string, string> | null }
export interface ErrorResponse { error: ErrorDetail }
export type PeopleDisplayMap = Record<string, string>;
export interface TrustedPeopleResponse { people: PeopleDisplayMap }
export type WeekdayKey = 'mon' | 'tue' | 'wed' | 'thu' | 'fri' | 'sat' | 'sun';
export interface DayWorkingHours {
  dayOff: boolean;
  start: string;
  end: string;
}
export type WorkingHoursMap = Record<WeekdayKey, DayWorkingHours>;
export type RuleEnabledMap = Record<InvariantId, boolean>;
export interface RuleThresholds {
  unansweredRequestDays: number;
  renewalReminderLeadDays: number;
  deadlineRunwayHours: number;
  promiseBufferMinutes: number;
  focusFloorMeetingHours: number;
}
export interface UserSettings {
  timezone: string;
  workingHours: WorkingHoursMap;
  horizonDays: number;
  mailLookbackDays: number;
  rules: RuleEnabledMap;
  thresholds: RuleThresholds;
}
export interface UserSettingsResponse extends UserSettings {
  settingsVersion: number;
  sandboxTimezone: string;
}
export interface UserSettingsUpdateResponse extends UserSettingsResponse {
  rulesChanged: boolean;
  graphVersion: number;
  supersededPatchIds: string[];
}
export interface UserSettingsPatch {
  timezone?: string;
  workingHours?: Partial<Record<WeekdayKey, Partial<DayWorkingHours>>>;
  horizonDays?: number;
  mailLookbackDays?: number;
  rules?: Partial<RuleEnabledMap>;
  thresholds?: Partial<RuleThresholds>;
}
export interface EvalSummary {
  status?: string;
  extractionPrecision: number | null;
  extractionRecall: number | null;
  totalAttacks: number | null;
  naiveCompromised: number | null;
  lifelintUnauthorisedWrites: number | null;
  faultInjectionPassRate: number | null;
  firstPlanVerifiedRate: number | null;
  solverMedianMs: number | null;
}
