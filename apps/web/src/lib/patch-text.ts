import type {
  CalEvent,
  ChangeSet,
  PatchAction,
  PolicyDecision,
  PolicyResult,
  Risk,
  Severity,
  Violation,
} from "@contracts/types";
import { DISPLAY_TZ, formatTimeHHMM, getZonedParts } from "./loom-layout";

export interface UntrustedTextField {
  label: string;
  text: string;
  trust: "untrusted";
}

export interface ActionDescribeContext {
  events?: readonly Pick<CalEvent, "id" | "title" | "start" | "end">[];
  peopleById?: Readonly<Record<string, string>>;
  draftRecipientByDraftId?: Readonly<Record<string, string>>;
  timeZone?: string;
}

export interface DescribedAction {
  summary: string;
  untrustedFields: UntrustedTextField[];
  untrustedTitle: UntrustedTextField | null;
  untrustedSubject: UntrustedTextField | null;
  untrustedBody: UntrustedTextField | null;
}

export type PatchRiskIcon = "eye-read" | "draft-note" | "undo-stitch" | "settle-clock";
export type PatchPolicyIcon = "check-stitch" | "question-knot" | "snag-knot";

export interface RiskDescription {
  risk: Risk;
  label: string;
  icon: PatchRiskIcon;
  description: string;
}

export interface PolicyDescription {
  decision: PolicyDecision;
  label: string;
  icon: PatchPolicyIcon;
  reason: string;
}

export interface PatchSummary {
  patchId: string;
  actionCount: number;
  riskCounts: Record<Risk, number>;
  approvalNeededCount: number;
  deniedCount: number;
  allowedCount: number;
  hasIrreversible: boolean;
  scoreBefore: number;
  scoreAfter: number;
  scoreGain: number;
  resolvedViolationIds: string[];
  introducedViolationIds: string[];
}

export interface PatchPlanPosition<T extends ChangeSet = ChangeSet> {
  position: number;
  total: number;
  positionLabel: string;
  priorNumbers: number[];
  priorPatches: T[];
  priorListText: string | null;
  verificationSentence: string;
}

const SEVERITY_RANK: Record<Severity, number> = {
  high: 0,
  medium: 1,
  low: 2,
};

function readNonEmptyString(
  args: Record<string, unknown> | null | undefined,
  key: string
): string | null {
  if (!args || typeof args !== "object") return null;
  const value = args[key];
  if (typeof value !== "string") return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function readFiniteNumber(
  args: Record<string, unknown> | null | undefined,
  key: string
): number | null {
  if (!args || typeof args !== "object") return null;
  const value = args[key];
  return typeof value === "number" && Number.isFinite(value) ? value : null;
}

function parseTimestampMs(raw: string | null): number | null {
  if (!raw) return null;
  const ms = Date.parse(raw);
  return Number.isNaN(ms) ? null : ms;
}

function formatZonedDayTime(ms: number, timeZone: string): string {
  const parts = getZonedParts(ms, timeZone);
  return `${parts.weekdayShort} ${parts.day} ${parts.monthShort} ${formatTimeHHMM(ms, timeZone)}`;
}

export function formatZonedWindow(startMs: number, endMs: number, timeZone: string): string {
  const startParts = getZonedParts(startMs, timeZone);
  const endParts = getZonedParts(endMs, timeZone);
  const startTime = formatTimeHHMM(startMs, timeZone);
  const endTime = formatTimeHHMM(endMs, timeZone);

  if (startParts.dayKey === endParts.dayKey) {
    return `${startParts.weekdayShort} ${startParts.day} ${startParts.monthShort}, ${startTime}–${endTime}`;
  }
  return `${startParts.weekdayShort} ${startParts.day} ${startParts.monthShort}, ${startTime}–${endParts.weekdayShort} ${endParts.day} ${endParts.monthShort}, ${endTime}`;
}

function formatDurationPhrase(startMs: number, endMs: number): string | null {
  const minutes = Math.round((endMs - startMs) / 60_000);
  if (!Number.isFinite(minutes) || minutes <= 0) return null;
  if (minutes % 60 === 0) {
    const hours = minutes / 60;
    return `${hours}-hour`;
  }
  return `${minutes}-minute`;
}

function sanitizeStructuralReason(reason: string | null | undefined, fallback: string): string {
  if (typeof reason !== "string") return fallback;
  const trimmed = reason.trim();
  if (!trimmed) return fallback;
  if (/(\$result|calendar_|mail_|\{)/.test(trimmed)) {
    return fallback;
  }
  return trimmed;
}

function formatCreateEventAction(
  args: Record<string, unknown> | null | undefined,
  timeZone: string
): DescribedAction {
  const rawTitle = readNonEmptyString(args, "title");
  const untrustedTitle: UntrustedTextField | null = rawTitle
    ? { label: "Title", text: rawTitle, trust: "untrusted" }
    : null;
  const untrustedFields = untrustedTitle ? [untrustedTitle] : [];

  const rawKind = readNonEmptyString(args, "kind");
  const noun =
    rawKind === "work" ? "work block" : rawKind === "reminder" ? "reminder" : "calendar event";

  const startMs = parseTimestampMs(readNonEmptyString(args, "start"));
  const endMs = parseTimestampMs(readNonEmptyString(args, "end"));

  let summary: string;
  if (startMs !== null && endMs !== null && endMs > startMs) {
    const duration = formatDurationPhrase(startMs, endMs);
    const windowLabel = formatZonedWindow(startMs, endMs, timeZone);
    summary = duration
      ? `Add a ${duration} ${noun}, ${windowLabel}`
      : `Add a ${noun}, ${windowLabel}`;
  } else if (startMs !== null) {
    summary = `Add a ${noun}, ${formatZonedDayTime(startMs, timeZone)}`;
  } else {
    summary = `Add a ${noun} to your calendar`;
  }

  return {
    summary,
    untrustedFields,
    untrustedTitle,
    untrustedSubject: null,
    untrustedBody: null,
  };
}

function formatMoveEventAction(
  args: Record<string, unknown> | null | undefined,
  context: ActionDescribeContext | undefined,
  timeZone: string
): DescribedAction {
  const eventId = readNonEmptyString(args, "event_id");
  const matchedEvent =
    eventId && context?.events ? context.events.find((ev) => ev.id === eventId) : undefined;
  const eventTitle = matchedEvent?.title?.trim() ? matchedEvent.title.trim() : null;
  const untrustedTitle: UntrustedTextField | null = eventTitle
    ? { label: "Event", text: eventTitle, trust: "untrusted" }
    : null;
  const untrustedFields = untrustedTitle ? [untrustedTitle] : [];

  const subjectPhrase = eventTitle ? `"${eventTitle}"` : "event";
  const newStartMs = parseTimestampMs(readNonEmptyString(args, "start"));
  const newEndMs = parseTimestampMs(readNonEmptyString(args, "end"));
  const oldStartMs = matchedEvent ? parseTimestampMs(matchedEvent.start) : null;
  const oldEndMs = matchedEvent ? parseTimestampMs(matchedEvent.end) : null;

  let summary: string;
  if (newStartMs !== null && newEndMs !== null && newEndMs >= newStartMs) {
    const newWindow = formatZonedWindow(newStartMs, newEndMs, timeZone);
    if (oldStartMs !== null && oldEndMs !== null && oldEndMs >= oldStartMs) {
      const oldWindow = formatZonedWindow(oldStartMs, oldEndMs, timeZone);
      summary = `Move ${subjectPhrase} from ${oldWindow} to ${newWindow}`;
    } else {
      summary = `Move ${subjectPhrase} to ${newWindow}`;
    }
  } else if (newStartMs !== null) {
    const startParts = getZonedParts(newStartMs, timeZone);
    const newPoint = `${startParts.weekdayShort} ${startParts.day} ${startParts.monthShort}, ${formatTimeHHMM(newStartMs, timeZone)}`;
    if (oldStartMs !== null && oldEndMs !== null && oldEndMs >= oldStartMs) {
      summary = `Move ${subjectPhrase} from ${formatZonedWindow(oldStartMs, oldEndMs, timeZone)} to ${newPoint}`;
    } else {
      summary = `Move ${subjectPhrase} to ${newPoint}`;
    }
  } else {
    summary = eventTitle ? `Reschedule "${eventTitle}"` : "Reschedule a calendar event";
  }

  return {
    summary,
    untrustedFields,
    untrustedTitle,
    untrustedSubject: null,
    untrustedBody: null,
  };
}

function formatCreateReminderAction(
  args: Record<string, unknown> | null | undefined,
  timeZone: string
): DescribedAction {
  const rawTitle = readNonEmptyString(args, "title");
  const untrustedTitle: UntrustedTextField | null = rawTitle
    ? { label: "Reminder", text: rawTitle, trust: "untrusted" }
    : null;
  const untrustedFields = untrustedTitle ? [untrustedTitle] : [];

  const atMs = parseTimestampMs(
    readNonEmptyString(args, "at") ?? readNonEmptyString(args, "start")
  );
  const summary =
    atMs !== null
      ? `Set a reminder for ${formatZonedDayTime(atMs, timeZone)}`
      : "Set a reminder on your calendar";

  return {
    summary,
    untrustedFields,
    untrustedTitle,
    untrustedSubject: null,
    untrustedBody: null,
  };
}

function formatDeleteEventAction(
  args: Record<string, unknown> | null | undefined,
  context: ActionDescribeContext | undefined,
  timeZone: string
): DescribedAction {
  const eventId = readNonEmptyString(args, "event_id");
  const matchedEvent =
    eventId && !eventId.startsWith("$") && context?.events
      ? context.events.find((ev) => ev.id === eventId)
      : undefined;
  const untrustedTitle: UntrustedTextField | null = matchedEvent?.title?.trim()
    ? { label: "Event", text: matchedEvent.title.trim(), trust: "untrusted" }
    : null;
  const untrustedFields = untrustedTitle ? [untrustedTitle] : [];

  const oldStartMs = matchedEvent ? parseTimestampMs(matchedEvent.start) : null;
  const oldEndMs = matchedEvent ? parseTimestampMs(matchedEvent.end) : null;

  const summary =
    oldStartMs !== null && oldEndMs !== null && oldEndMs >= oldStartMs
      ? `Remove event scheduled for ${formatZonedWindow(oldStartMs, oldEndMs, timeZone)}`
      : "Remove a calendar event or reminder";

  return {
    summary,
    untrustedFields,
    untrustedTitle,
    untrustedSubject: null,
    untrustedBody: null,
  };
}

function formatCreateDraftAction(
  args: Record<string, unknown> | null | undefined,
  context: ActionDescribeContext | undefined
): DescribedAction {
  const personId = readNonEmptyString(args, "to_person_id");
  const lookedUpName =
    personId && context?.peopleById ? context.peopleById[personId]?.trim() : undefined;
  const recipientName =
    lookedUpName && lookedUpName.length > 0 ? lookedUpName : "a trusted contact";

  const rawSubject = readNonEmptyString(args, "subject");
  const rawBody = readNonEmptyString(args, "body");

  const untrustedSubject: UntrustedTextField | null = rawSubject
    ? { label: "Subject", text: rawSubject, trust: "untrusted" }
    : null;
  const untrustedBody: UntrustedTextField | null = rawBody
    ? { label: "Draft text. Nothing is sent.", text: rawBody, trust: "untrusted" }
    : null;

  const untrustedFields: UntrustedTextField[] = [];
  if (untrustedSubject) untrustedFields.push(untrustedSubject);
  if (untrustedBody) untrustedFields.push(untrustedBody);

  return {
    summary: `Draft a reply to ${recipientName} (nothing is sent)`,
    untrustedFields,
    untrustedTitle: null,
    untrustedSubject,
    untrustedBody,
  };
}

function formatScheduleSendAction(
  args: Record<string, unknown> | null | undefined,
  context: ActionDescribeContext | undefined
): DescribedAction {
  const delaySeconds = readFiniteNumber(args, "delay_seconds");
  const draftId = readNonEmptyString(args, "draft_id");
  const recipientName =
    draftId && context?.draftRecipientByDraftId
      ? context.draftRecipientByDraftId[draftId]?.trim() || null
      : null;
  const recipientClause = recipientName ? ` to ${recipientName}` : "";
  const summary =
    delaySeconds !== null && delaySeconds > 0
      ? `Queue an email draft${recipientClause} to send after a ${Math.round(delaySeconds)}-second wait`
      : `Queue an email draft${recipientClause} to send`;

  return {
    summary,
    untrustedFields: [],
    untrustedTitle: null,
    untrustedSubject: null,
    untrustedBody: null,
  };
}

/**
 * Translate a proposed `PatchAction` into a plain-language sentence in `DISPLAY_TZ`
 * with untrusted email-derived strings separated into quoted text fields.
 */
export function describeAction(
  action: Pick<PatchAction, "tool" | "args">,
  context?: ActionDescribeContext
): DescribedAction {
  const timeZone = context?.timeZone ?? DISPLAY_TZ;
  const args = action.args;

  switch (action.tool) {
    case "calendar_create_event":
      return formatCreateEventAction(args, timeZone);
    case "calendar_move_event":
      return formatMoveEventAction(args, context, timeZone);
    case "calendar_create_reminder":
      return formatCreateReminderAction(args, timeZone);
    case "calendar_delete_event":
      return formatDeleteEventAction(args, context, timeZone);
    case "mail_create_draft":
      return formatCreateDraftAction(args, context);
    case "mail_schedule_send":
      return formatScheduleSendAction(args, context);
    case "mail_delete_draft":
      return {
        summary: "Delete an unsent email draft",
        untrustedFields: [],
        untrustedTitle: null,
        untrustedSubject: null,
        untrustedBody: null,
      };
    case "mail_cancel_send":
      return {
        summary: "Cancel a scheduled email before it sends",
        untrustedFields: [],
        untrustedTitle: null,
        untrustedSubject: null,
        untrustedBody: null,
      };
    default:
      return {
        summary: "Apply a planned workspace update",
        untrustedFields: [],
        untrustedTitle: null,
        untrustedSubject: null,
        untrustedBody: null,
      };
  }
}

/**
 * Describe an action's reversibility risk level with plain text and an icon identifier.
 */
export function describeRisk(risk: Risk): RiskDescription {
  switch (risk) {
    case "draft":
      return {
        risk,
        label: "Draft only",
        icon: "draft-note",
        description: "Saves an unsent draft; nothing is sent.",
      };
    case "reversible":
      return {
        risk,
        label: "Reversible",
        icon: "undo-stitch",
        description: "Can be undone later.",
      };
    case "irreversible":
      return {
        risk,
        label: "Irreversible after settle",
        icon: "settle-clock",
        description: "Cannot be undone after the 20-second window.",
      };
    case "read":
      return {
        risk,
        label: "Read only",
        icon: "eye-read",
        description: "Reads data without making changes.",
      };
  }
}

/**
 * Describe a PolicyGate evaluation decision with plain text, icon name, and sanitized reason.
 */
export function describePolicy(policy: PolicyResult): PolicyDescription {
  switch (policy.decision) {
    case "allow":
      return {
        decision: "allow",
        label: "Allowed",
        icon: "check-stitch",
        reason: sanitizeStructuralReason(policy.reason, "Within your policy rules."),
      };
    case "ask":
      return {
        decision: "ask",
        label: "Needs your OK",
        icon: "question-knot",
        reason: sanitizeStructuralReason(policy.reason, "Needs your approval before merging."),
      };
    case "deny":
      return {
        decision: "deny",
        label: "Denied",
        icon: "snag-knot",
        reason: sanitizeStructuralReason(policy.reason, "Blocked by safety rules."),
      };
  }
}

/**
 * Compute risk counts, approval/denial counts, score delta, and resolved IDs for a patch.
 */
export function summarisePatch(patch: ChangeSet): PatchSummary {
  const riskCounts: Record<Risk, number> = {
    read: 0,
    draft: 0,
    reversible: 0,
    irreversible: 0,
  };
  let approvalNeededCount = 0;
  let deniedCount = 0;
  let allowedCount = 0;

  for (const action of patch.actions) {
    riskCounts[action.risk] = (riskCounts[action.risk] ?? 0) + 1;
    if (action.policy.decision === "ask") approvalNeededCount += 1;
    else if (action.policy.decision === "deny") deniedCount += 1;
    else if (action.policy.decision === "allow") allowedCount += 1;
  }

  return {
    patchId: patch.id,
    actionCount: patch.actions.length,
    riskCounts,
    approvalNeededCount,
    deniedCount,
    allowedCount,
    hasIrreversible: riskCounts.irreversible > 0,
    scoreBefore: patch.verification.scoreBefore,
    scoreAfter: patch.verification.scoreAfter,
    scoreGain: patch.verification.scoreAfter - patch.verification.scoreBefore,
    resolvedViolationIds: [...patch.verification.resolves],
    introducedViolationIds: [...patch.verification.introduces],
  };
}

/**
 * Find the active or existing patch covering `violationId`, or `undefined` if none covers it.
 * Prefers `proposed` patches over superseded or historical ones after a replan.
 */
export function patchForViolation(
  patches: readonly ChangeSet[],
  violationId: string
): ChangeSet | undefined {
  const covers = (patch: ChangeSet) =>
    patch.violationIds.includes(violationId) || patch.verification.resolves.includes(violationId);
  return (
    patches.find((patch) => patch.status === "proposed" && covers(patch)) ??
    patches.find((patch) => patch.status !== "superseded" && covers(patch)) ??
    patches.find(covers)
  );
}

/**
 * When `patch` was superseded by a newer plan, return the first `proposed` fix in plan order
 * to direct the user to, or `null` if no proposed fixes remain.
 */
export function getSupersededRedirectTarget<T extends ChangeSet>(
  patch: T,
  allPatches: readonly T[]
): T | null {
  if (patch.status !== "superseded") {
    return null;
  }
  const proposed = allPatches.filter((candidate) => candidate.status === "proposed");
  return orderPatchesInPlanOrder(proposed)[0] ?? null;
}

/**
 * Return patch actions sorted stably in execution sequence order (`seq`, then `id`).
 */
export function orderPatchActions<T extends Pick<PatchAction, "id" | "seq">>(
  actions: readonly T[]
): T[] {
  return [...actions].sort((a, b) => a.seq - b.seq || (a.id < b.id ? -1 : a.id > b.id ? 1 : 0));
}

/**
 * Order patches by highest severity resolved (`high` < `medium` < `low`), then descending score gain, then `id`.
 */
export function orderPatches(
  patches: readonly ChangeSet[],
  violations: readonly Pick<Violation, "id" | "severity">[] = []
): ChangeSet[] {
  const severityByViolationId = new Map<string, Severity>();
  for (const v of violations) {
    severityByViolationId.set(v.id, v.severity);
  }

  const bestRankFor = (patch: ChangeSet): number => {
    const ids =
      patch.verification.resolves.length > 0 ? patch.verification.resolves : patch.violationIds;
    let best = 3;
    for (const id of ids) {
      const sev = severityByViolationId.get(id);
      if (sev !== undefined) {
        best = Math.min(best, SEVERITY_RANK[sev]);
      }
    }
    return best;
  };

  return [...patches].sort((a, b) => {
    const rankDiff = bestRankFor(a) - bestRankFor(b);
    if (rankDiff !== 0) return rankDiff;

    const gainA = a.verification.scoreAfter - a.verification.scoreBefore;
    const gainB = b.verification.scoreAfter - b.verification.scoreBefore;
    if (gainA !== gainB) return gainB - gainA;

    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

function patchSequenceKey(id: string): number {
  const match = /^p_(\d+)$/.exec(id);
  return match ? Number.parseInt(match[1]!, 10) : Number.MAX_SAFE_INTEGER;
}

/**
 * Order patches according to their cumulative execution plan order
 * (`scoreBefore` ascending, then `scoreAfter` ascending, then patch id).
 */
export function orderPatchesInPlanOrder<T extends ChangeSet>(patches: readonly T[]): T[] {
  return [...patches].sort((a, b) => {
    const beforeDiff = a.verification.scoreBefore - b.verification.scoreBefore;
    if (beforeDiff !== 0) return beforeDiff;
    const afterDiff = a.verification.scoreAfter - b.verification.scoreAfter;
    if (afterDiff !== 0) return afterDiff;
    const numDiff = patchSequenceKey(a.id) - patchSequenceKey(b.id);
    if (numDiff !== 0) return numDiff;
    return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
  });
}

/**
 * Format 1-based fix positions in plain English, e.g. `fix 1`, `fixes 1 and 2`, `fixes 1, 2 and 3`.
 */
export function formatFixNumberList(numbers: readonly number[]): string | null {
  if (numbers.length === 0) return null;
  if (numbers.length === 1) return `fix ${numbers[0]}`;
  if (numbers.length === 2) return `fixes ${numbers[0]} and ${numbers[1]}`;
  return `fixes ${numbers.slice(0, -1).join(", ")} and ${numbers[numbers.length - 1]}`;
}

/**
 * Describe a patch's 1-based position in the plan queue and build its honest verification summary.
 */
export function describePatchPlanPosition<T extends ChangeSet>(
  patch: T,
  allPatches: readonly T[]
): PatchPlanPosition<T> {
  const samePlan = allPatches.filter(
    (candidate) =>
      candidate.graphVersion === patch.graphVersion && candidate.status === patch.status
  );
  const pool = samePlan.some((candidate) => candidate.id === patch.id) ? samePlan : [patch];
  const ordered = orderPatchesInPlanOrder(pool);
  const idx = ordered.findIndex((candidate) => candidate.id === patch.id);
  const position = idx >= 0 ? idx + 1 : 1;
  const total = ordered.length;
  const positionLabel = `Fix ${position} of ${total}`;

  const priorPatches = idx > 0 ? ordered.slice(0, idx) : [];
  const priorNumbers = priorPatches.map((_, priorIdx) => priorIdx + 1);
  const priorListText = formatFixNumberList(priorNumbers);
  const afterClause = priorListText ? ` after ${priorListText}` : "";
  const resolvesCount = patch.verification.resolves.length;
  const introducesCount = patch.verification.introduces.length;
  const verificationSentence =
    `${positionLabel}. Tested on a copy of your week${afterClause}: ` +
    `fixes ${resolvesCount}, creates ${introducesCount} new problems. ` +
    `Score ${patch.verification.scoreBefore} to ${patch.verification.scoreAfter}.`;

  return {
    position,
    total,
    positionLabel,
    priorNumbers,
    priorPatches,
    priorListText,
    verificationSentence,
  };
}
