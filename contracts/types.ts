// Source of truth for API shapes. Backend pydantic models must match these.
export type InvariantId =
  | 'PROMISE_HAS_SLOT' | 'NO_OVERLAP' | 'TRAVEL_BUFFER' | 'DEADLINE_RUNWAY'
  | 'DATE_DISAGREEMENT' | 'RENEWAL_REMINDER' | 'UNANSWERED_REQUEST' | 'FOCUS_FLOOR';
export type Severity = 'high' | 'medium' | 'low';
export type Trust = 'trusted' | 'untrusted';
export type Risk = 'read' | 'draft' | 'reversible' | 'irreversible';

export interface Evidence { sourceType: 'mail' | 'event' | 'fact'; sourceId: string; quote?: string; trust: Trust }

export interface Violation {
  id: string; invariant: InvariantId; severity: Severity;
  title: string; explanation: string; evidence: Evidence[];
  entityIds: string[]; dueAt: string | null;
  status: 'open' | 'patched' | 'merged' | 'dismissed';
}

export interface CalEvent { id: string; title: string; start: string; end: string; location: string | null; movable: boolean; kind: 'meeting' | 'work' | 'reminder' | 'personal'; linkedFactId?: string | null }
export interface Commitment { id: string; kind: 'promise' | 'request' | 'deadline' | 'renewal'; text: string; counterpartyId: string | null; dueAt: string | null; effortMin: number | null; sourceMessageId: string; confidence: number }

export interface PolicyResult { decision: 'allow' | 'ask' | 'deny'; reason: string }
export interface PatchAction {
  id: string; seq: number; tool: string; args: Record<string, unknown>;
  risk: Risk; rationale: string;
  compensation: { tool: string; args: Record<string, unknown> } | null;
  policy: PolicyResult; status: 'pending' | 'done' | 'failed' | 'compensated';
}
export interface ChangeSet {
  id: string; title: string; summary: string; violationIds: string[];
  actions: PatchAction[];
  verification: { resolves: string[]; introduces: string[]; scoreBefore: number; scoreAfter: number };
  graphVersion: number;
  status: 'proposed' | 'merging' | 'merged' | 'reverted' | 'failed';
}
export interface AuditEntry { seq: number; ts: string; actor: 'user' | 'system' | 'extractor' | 'policy' | 'executor'; event: string; payload: Record<string, unknown>; hash: string; prevHash: string }
export interface ScanEvent { type: 'ingest' | 'extract' | 'graph' | 'lint' | 'done'; ts: string; message: string; count?: number }
export interface LoomResponse { now: string; days: string[]; events: CalEvent[]; commitments: Commitment[]; violations: Violation[]; score: number }
export interface ScoreResponse { score: number; open: { high: number; medium: number; low: number } }
export interface PatchPlanRequest { violationIds?: string[] }
