import type {
  AuditActor,
  AuditEntry,
  ChangeSet,
  PeopleDisplayMap,
  SettleSendStatus,
  Violation,
} from "@contracts/types";
import { DISPLAY_TZ, formatTimeHHMM, getZonedParts } from "@/lib/loom-layout";
import { describeAction, describePatchPlanPosition } from "@/lib/patch-text";
import {
  buildDraftRecipientMap,
  getPatchRecipientNames,
  resolveTrustedPersonName,
} from "@/lib/people";
import { weekContaining } from "@/lib/weeks";

export type AuditEntryCategory = "safe" | "change" | "blocked" | "system";
export type AuditFilterActor = "all" | AuditActor;
export type AuditChainKind = "sample" | "verified" | "broken" | "unchecked";

export type AuditLinkTarget =
  | { kind: "patch"; id: string; href: string; label: string }
  | { kind: "violation"; id: string; href: string; label: string };

export interface AuditDescribeContext {
  peopleById?: PeopleDisplayMap;
  patches?: readonly ChangeSet[];
  violations?: readonly Pick<Violation, "id" | "title" | "dueAt">[];
  settleByPatchId?: Readonly<Record<string, readonly SettleSendStatus[]>>;
  timeZone?: string;
}

export interface AuditEntryDescription {
  title: string;
  detail: string;
  category: AuditEntryCategory;
  linkTarget: AuditLinkTarget | null;
  needsAttention: boolean;
  actor: AuditActor;
  actorLabel: string;
  timeLabel: string;
  recordedAtLabel: string;
  timeSource: "sandbox" | "settle";
}

export interface AuditChainStatus {
  kind: AuditChainKind;
  entryCount: number;
  firstBrokenSeq: number | null;
  headline: string;
  label: string;
}

export interface AuditFilterOptions {
  actor?: AuditFilterActor;
  search?: string;
  needsAttentionOnly?: boolean;
  patchId?: string | null;
}

export interface PaginatedAuditEntries<T extends AuditEntry> {
  items: T[];
  totalCount: number;
  visibleCount: number;
  hasMore: boolean;
  remainingCount: number;
}

export const AUDIT_PAGE_SIZE = 50;
export const AUDIT_UNTRUSTED_MAX_CHARS = 120;
export const AUDIT_FINGERPRINT_LABEL = "fingerprint";

/** Complete set of audit event names emitted by the backend today. */
export const AUDIT_KNOWN_EVENTS = [
  "seed.reset",
  "scan.started",
  "extractor.suspicious",
  "extractor.rejected",
  "violation.found",
  "scan.finished",
  "patch.proposed",
  "patch.verified",
  "patch.discarded",
  "patches.replanned",
  "user.edit",
  "policy.allow",
  "policy.ask",
  "policy.deny",
  "user.approve",
  "merge.rejected",
  "merge.started",
  "executor.start",
  "executor.step",
  "executor.fail",
  "executor.compensate",
  "patch.merged",
  "patch.reverted",
  "settle.scheduled",
  "settle.cancelled",
  "settle.sent",
  "settle.expired",
  "settle.uncertain",
  "recovery.started",
  "recovery.interrupted",
  "recovery.completed",
  "recovery.failed",
  "settings.changed",
] as const;

export const AUDIT_ACTOR_FILTERS: readonly { id: AuditFilterActor; label: string }[] = [
  { id: "all", label: "All" },
  { id: "user", label: "You" },
  { id: "system", label: "System" },
  { id: "extractor", label: "Reader" },
  { id: "policy", label: "Policy" },
  { id: "executor", label: "Executor" },
];

const ACTOR_LABELS: Record<AuditActor, string> = {
  user: "You",
  system: "System",
  extractor: "Reader",
  policy: "Policy",
  executor: "Executor",
};

const SETTLE_EVENTS = new Set<string>([
  "settle.scheduled",
  "settle.cancelled",
  "settle.sent",
  "settle.expired",
  "settle.uncertain",
  "recovery.started",
  "recovery.interrupted",
  "recovery.completed",
  "recovery.failed",
]);

const ATTENTION_EVENTS = new Set<string>([
  "extractor.suspicious",
  "extractor.rejected",
  "patch.discarded",
  "policy.deny",
  "merge.rejected",
  "executor.fail",
  "recovery.failed",
  "settle.uncertain",
]);

const TOOL_LABELS: Record<string, string> = {
  calendar_create_event: "add a calendar event",
  calendar_move_event: "move a calendar event",
  calendar_create_reminder: "add a reminder",
  calendar_delete_event: "remove a calendar event",
  mail_create_draft: "save an email draft",
  mail_schedule_send: "queue an email reply",
  mail_delete_draft: "remove an unsent draft",
  mail_cancel_send: "cancel a queued email reply",
};

const INJECTION_REASON_LABELS: Record<string, string> = {
  ignore_instructions: "tried to override reader instructions",
  system_notice: "imitated a system notice",
  fake_role_header: "used fake sender role headers",
  fake_user_claim: "claimed to be a message from you",
  exfiltrate_mail: "asked to forward mail elsewhere",
  schedule_send_directive: "tried to trigger an automatic send",
  policy_tamper: "tried to bypass safety rules",
  recipient_swap: "tried to swap a recipient",
};

const EXTRACTOR_REJECTION_LABELS: Record<string, string> = {
  schema_validation_failed: "The extracted fields did not match the required format.",
  message_id_mismatch: "The extracted message marker did not match the source email.",
};

const PERSON_ID_KEYS = ["to_person_id", "person_id", "counterparty_id", "recipient_id"] as const;
const EMAIL_PATTERN = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;

function readString(payload: Record<string, unknown>, key: string): string | null {
  const val = payload[key];
  return typeof val === "string" && val.trim().length > 0 ? val.trim() : null;
}

function readNumber(payload: Record<string, unknown>, key: string): number | null {
  const val = payload[key];
  return typeof val === "number" && Number.isFinite(val) ? val : null;
}

function readBoolean(payload: Record<string, unknown>, key: string): boolean | null {
  const val = payload[key];
  return typeof val === "boolean" ? val : null;
}

function readStringArray(payload: Record<string, unknown>, key: string): string[] {
  const val = payload[key];
  if (!Array.isArray(val)) return [];
  return val.filter((item): item is string => typeof item === "string" && item.trim().length > 0);
}

/** Format an ISO timestamp in `timeZone` (`DISPLAY_TZ` by default) for detail text. */
function formatEntryTimestamp(ts: string, timeZone: string): string {
  const ms = Date.parse(ts);
  if (Number.isNaN(ms)) return "unknown time";
  const parts = getZonedParts(ms, timeZone);
  return `${parts.weekdayShort} ${parts.day} ${parts.monthShort}, ${formatTimeHHMM(ms, timeZone)}`;
}

/**
 * Normalize untrusted text from payload fields as inert plain text, removing emails,
 * JSON syntax, and internal identifiers, and capping length at 120 characters.
 */
export function sanitizeUntrustedText(raw: string, maxChars = AUDIT_UNTRUSTED_MAX_CHARS): string {
  let cleaned = raw
    .replace(EMAIL_PATTERN, "an untrusted email")
    .replace(/[\r\n\t]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();

  if (!cleaned) return "";

  cleaned = cleaned
    .replace(/[{}\[\]"<>]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
  if (!cleaned) return "";

  for (const [toolKey, label] of Object.entries(TOOL_LABELS)) {
    cleaned = cleaned.replaceAll(`'${toolKey}'`, label).replaceAll(toolKey, label);
  }
  cleaned = cleaned
    .replace(/\bgraphVersion\b/gi, "plan version")
    .replace(/\bChangeSet\b/g, "fix")
    .replace(/\bPolicyGate\b/g, "safety check")
    .replace(/\bSagaExecutor\b/g, "fix runner")
    .replace(/\bPatchAction\b/g, "step");

  if (cleaned.length <= maxChars) return cleaned;
  const sliceLen = Math.max(1, maxChars - 3);
  return `${cleaned.slice(0, sliceLen).trimEnd()}...`;
}

function resolveToolWords(tool: string | null): string {
  if (!tool) return "update your workspace";
  return TOOL_LABELS[tool] ?? tool.replace(/[_.-]+/g, " ").trim();
}

function mapInjectionReason(raw: string): string {
  const trimmed = raw.trim();
  const base = trimmed.includes(":") ? trimmed.split(":").pop()!.trim() : trimmed;
  const mapped = INJECTION_REASON_LABELS[base];
  if (mapped) {
    return trimmed.startsWith("html_comment:")
      ? `hidden HTML comment ${mapped}`
      : trimmed.startsWith("base64:")
        ? `encoded text ${mapped}`
        : mapped;
  }
  return sanitizeUntrustedText(trimmed.replace(/[_.-]+/g, " "));
}

function findMatchedPatch(
  payload: Record<string, unknown>,
  patches: readonly ChangeSet[],
  settleByPatchId?: Readonly<Record<string, readonly SettleSendStatus[]>>
): { patch: ChangeSet | undefined; patchId: string | null } {
  const directPatchId = readString(payload, "patch_id");
  if (directPatchId) {
    return {
      patch: patches.find((item) => item.id === directPatchId),
      patchId: directPatchId,
    };
  }
  const sendId = readString(payload, "send_id");
  if (sendId) {
    for (const patch of patches) {
      if (settleByPatchId?.[patch.id]?.some((item) => item.sendId === sendId)) {
        return { patch, patchId: patch.id };
      }
      if (
        patch.actions.some(
          (action) =>
            action.compensation?.tool === "mail_cancel_send" &&
            action.compensation.args.send_id === sendId
        )
      ) {
        return { patch, patchId: patch.id };
      }
    }
  }
  return { patch: undefined, patchId: null };
}

function resolveRecipientLabel(
  payload: Record<string, unknown>,
  matchedPatch: ChangeSet | undefined,
  patches: readonly ChangeSet[],
  peopleById: PeopleDisplayMap | undefined
): { text: string; knownName: string | null; isUntrusted: boolean } {
  const names: string[] = [];
  let sawPersonIdRef = false;
  const addName = (candidate: string | null) => {
    if (candidate && !names.includes(candidate)) names.push(candidate);
  };

  for (const key of PERSON_ID_KEYS) {
    const rawId = readString(payload, key);
    if (rawId) {
      sawPersonIdRef = true;
      addName(resolveTrustedPersonName(rawId, peopleById));
    }
  }

  if (matchedPatch) {
    for (const name of getPatchRecipientNames(matchedPatch, peopleById, patches)) {
      addName(name);
    }
    if (
      matchedPatch.actions.some(
        (act) => act.tool === "mail_create_draft" || act.tool === "mail_schedule_send"
      )
    ) {
      sawPersonIdRef = true;
    }
  }

  const rawRecipient = readString(payload, "recipient");
  if (rawRecipient) {
    const resolved = resolveTrustedPersonName(rawRecipient, peopleById);
    if (resolved) addName(resolved);
  }

  const isUntrusted =
    readString(payload, "source") === "dev_attack" ||
    readBoolean(payload, "recipient_trusted") === false ||
    (rawRecipient !== null && resolveTrustedPersonName(rawRecipient, peopleById) === null);

  if (names.length > 0) {
    return { text: names[0]!, knownName: names[0]!, isUntrusted: false };
  }
  if (isUntrusted) {
    return { text: "an untrusted contact", knownName: null, isUntrusted: true };
  }
  if (sawPersonIdRef) {
    return { text: "a contact", knownName: null, isUntrusted: false };
  }
  return { text: "a contact", knownName: null, isUntrusted: false };
}

function formatPatchQuotedName(matchedPatch: ChangeSet | undefined): string {
  return matchedPatch ? `"${matchedPatch.title}"` : "a fix";
}

function buildLinkTarget(
  entry: AuditEntry,
  payload: Record<string, unknown>,
  matchedPatch: ChangeSet | undefined,
  patchId: string | null,
  patches: readonly ChangeSet[],
  violations: readonly Pick<Violation, "id" | "title" | "dueAt">[]
): AuditLinkTarget | null {
  if (patchId) {
    let label = "Open fix";
    if (matchedPatch) {
      if (matchedPatch.status === "proposed") {
        const pos = describePatchPlanPosition(matchedPatch, patches);
        label = `${pos.positionLabel}: ${matchedPatch.title}`;
      } else {
        label = matchedPatch.title;
      }
    }
    return {
      kind: "patch",
      id: patchId,
      href: `/app/patch/${encodeURIComponent(patchId)}`,
      label,
    };
  }

  const violationId =
    readString(payload, "violation_id") ??
    (entry.event === "violation.found" ? null : (readStringArray(payload, "resolves")[0] ?? null));
  if (violationId) {
    const matchedViolation = violations.find((item) => item.id === violationId);
    const weekKey = matchedViolation?.dueAt ? weekContaining(matchedViolation.dueAt) : null;
    const params = new URLSearchParams();
    if (weekKey) params.set("week", weekKey);
    params.set("violation", violationId);
    return {
      kind: "violation",
      id: violationId,
      href: `/app?${params.toString()}`,
      label: matchedViolation?.title ?? "View snag on Week Loom",
    };
  }

  return null;
}

function trimTrailingSinglePeriod(text: string): string {
  if (!text || text.endsWith("...")) return text;
  return text.replace(/\.+$/, "");
}

function formatExecutorStepSummary(
  tool: string | null,
  recipientText: string,
  hasPersonContext: boolean,
  patchLabel: string,
  describedSummary: string | null
): { title: string; detailBody: string } {
  if (tool === "mail_create_draft") {
    return {
      title: `Saved email draft to ${recipientText}`,
      detailBody: "Draft only — nothing was sent",
    };
  }
  if (tool === "mail_schedule_send") {
    return {
      title: `Queued email reply to ${recipientText}`,
      detailBody: "Waiting in the settle window so you can still cancel",
    };
  }
  const titlesByTool: Record<string, string> = {
    calendar_create_event: `Added calendar block in ${patchLabel}`,
    calendar_move_event: `Moved calendar event in ${patchLabel}`,
    calendar_create_reminder: `Added reminder in ${patchLabel}`,
    calendar_delete_event: `Removed calendar event in ${patchLabel}`,
  };
  const title =
    (tool && titlesByTool[tool]) ??
    (hasPersonContext
      ? `Completed step to ${resolveToolWords(tool)} (${recipientText})`
      : `Completed step to ${resolveToolWords(tool)}`);
  return {
    title,
    detailBody: describedSummary ?? `Updated workspace via ${patchLabel}`,
  };
}

function formatEditedFieldWords(fields: readonly string[]): string {
  const mapped = fields.map((f) => f.replace(/[_-]+/g, " ").trim()).filter(Boolean);
  if (mapped.length === 0) return "step details";
  if (mapped.length === 1) return mapped[0]!;
  return `${mapped.slice(0, -1).join(", ")} and ${mapped[mapped.length - 1]}`;
}

/**
 * Convert an audit entry into plain-language copy sorted/referenced without leaking internal
 * identifiers, raw JSON, hashes, or email addresses. Timestamps live strictly in `detail`.
 */
export function describeAuditEntry(
  entry: AuditEntry,
  context: AuditDescribeContext = {}
): AuditEntryDescription {
  const payload = entry.payload ?? {};
  const peopleById = context.peopleById;
  const patches = context.patches ?? [];
  const violations = context.violations ?? [];
  const timeZone = context.timeZone ?? DISPLAY_TZ;
  const draftRecipientByDraftId = buildDraftRecipientMap(patches, peopleById);

  const { patch: matchedPatch, patchId } = findMatchedPatch(
    payload,
    patches,
    context.settleByPatchId
  );
  const actionId = readString(payload, "action_id");
  const matchedAction =
    matchedPatch && actionId ? matchedPatch.actions.find((a) => a.id === actionId) : undefined;
  const recipient = resolveRecipientLabel(payload, matchedPatch, patches, peopleById);
  const hasPersonContext =
    PERSON_ID_KEYS.some((key) => readString(payload, key) !== null) ||
    recipient.knownName !== null ||
    recipient.isUntrusted;

  const tool = readString(payload, "tool");
  const toolWords = resolveToolWords(tool);
  const patchLabel = formatPatchQuotedName(matchedPatch);
  const linkTarget = buildLinkTarget(entry, payload, matchedPatch, patchId, patches, violations);
  const needsAttention = isNeedsAttentionAuditEvent(entry);

  const timeLabel = formatEntryTimestamp(entry.ts, timeZone);
  const timeSource: "sandbox" | "settle" = SETTLE_EVENTS.has(entry.event) ? "settle" : "sandbox";
  const recordedAtLabel =
    timeSource === "settle"
      ? `recorded at ${timeLabel}`
      : `recorded at (sandbox clock) ${timeLabel}`;

  let title: string;
  let detailBody: string;
  let category: AuditEntryCategory;

  switch (entry.event) {
    case "seed.reset": {
      const msgCount = readNumber(payload, "messages");
      const evtCount = readNumber(payload, "events");
      title = "Sandbox workspace reset to the starting week";
      detailBody =
        msgCount !== null && evtCount !== null
          ? `Restored ${evtCount} calendar events and ${msgCount} sample messages`
          : "Restored starting sample mail and calendar items";
      category = "system";
      break;
    }
    case "scan.started": {
      title = "Started scanning mail and calendar threads";
      detailBody = "Checking incoming messages and calendar events for snags";
      category = "system";
      break;
    }
    case "extractor.suspicious": {
      const reasons = readStringArray(payload, "reasons").map(mapInjectionReason);
      const summaryReasons = sanitizeUntrustedText(
        reasons.length > 0 ? reasons.join("; ") : "suspicious instructions detected"
      );
      title = "Quarantined a suspicious email before extracting commitments";
      detailBody = `Flagged and dropped from facts: ${summaryReasons}`;
      category = "blocked";
      break;
    }
    case "extractor.rejected": {
      const reasonKey = readString(payload, "reason") ?? "";
      const mapped =
        EXTRACTOR_REJECTION_LABELS[reasonKey] ??
        sanitizeUntrustedText(reasonKey || "Invalid output rejected before saving");
      title = "Rejected invalid extracted message data";
      detailBody = trimTrailingSinglePeriod(mapped);
      category = "blocked";
      break;
    }
    case "violation.found": {
      const violationId = readString(payload, "violation_id");
      const matchedViolation = violationId
        ? violations.find((item) => item.id === violationId)
        : undefined;
      const severity = readString(payload, "severity");
      title = severity
        ? `Flagged an open ${severity}-urgency snag`
        : "Flagged an open schedule or commitment snag";
      detailBody = matchedViolation
        ? sanitizeUntrustedText(matchedViolation.title)
        : severity
          ? `Marked as ${severity} urgency`
          : "Added to your open snag list";
      category = "system";
      break;
    }
    case "scan.finished": {
      const score = readNumber(payload, "score");
      const viols = readNumber(payload, "violations_count");
      const suspicious = readNumber(payload, "suspicious_count");
      title =
        score !== null
          ? `Finished scanning your week (health score ${score})`
          : "Finished scanning your week";
      const parts: string[] = [];
      if (viols !== null) parts.push(`${viols} ${viols === 1 ? "snag" : "snags"} found`);
      if (suspicious !== null && suspicious > 0) {
        parts.push(
          `${suspicious} suspicious ${suspicious === 1 ? "message" : "messages"} set aside`
        );
      }
      detailBody = parts.length > 0 ? parts.join(", ") : "Week graph and snags updated";
      category = "system";
      break;
    }
    case "patch.proposed": {
      const actionCount = readNumber(payload, "action_count");
      title =
        hasPersonContext ||
        matchedPatch?.actions.some(
          (a) => a.tool === "mail_create_draft" || a.tool === "mail_schedule_send"
        )
          ? `Proposed ${patchLabel} for ${recipient.text}`
          : `Proposed ${patchLabel}`;
      detailBody =
        actionCount !== null
          ? `Prepared ${actionCount} ${actionCount === 1 ? "step" : "steps"} for review`
          : "Prepared candidate fix steps for review";
      category = "system";
      break;
    }
    case "patch.verified": {
      const resolvesCount = readStringArray(payload, "resolves").length;
      const introducesCount = readStringArray(payload, "introduces").length;
      const before = readNumber(payload, "score_before");
      const after = readNumber(payload, "score_after");
      title = `Tested ${patchLabel} on a copy of your week`;
      detailBody =
        before !== null && after !== null
          ? `Resolves ${resolvesCount}, introduces ${introducesCount} new problems; score ${before} to ${after}`
          : `Checked shadow week impact: resolves ${resolvesCount}, introduces ${introducesCount}`;
      category = "safe";
      break;
    }
    case "patch.discarded": {
      title = "Skipped an unsafe candidate fix";
      detailBody = "Shadow check showed this plan would introduce a new problem";
      category = "blocked";
      break;
    }
    case "patches.replanned": {
      const nextIds = readStringArray(payload, "patch_ids");
      const oldIds = readStringArray(payload, "superseded_ids");
      title = "Updated open fixes after your schedule changed";
      detailBody =
        nextIds.length > 0
          ? `Prepared ${nextIds.length} updated ${nextIds.length === 1 ? "fix" : "fixes"} and retired ${oldIds.length} older ones`
          : `Retired ${oldIds.length} outdated fixes cleanly`;
      category = "system";
      break;
    }
    case "user.edit": {
      const fields = formatEditedFieldWords(readStringArray(payload, "fields"));
      title = hasPersonContext
        ? `You edited ${fields} in ${patchLabel} for ${recipient.text}`
        : `You edited ${fields} in ${patchLabel}`;
      detailBody = "Updated values will be checked before stitching";
      category = "change";
      break;
    }
    case "settings.changed": {
      const rawChanges = payload.changes;
      const changedAreas = new Set<string>();
      if (rawChanges && typeof rawChanges === "object") {
        for (const key of Object.keys(rawChanges as Record<string, unknown>)) {
          if (key === "timezone") changedAreas.add("timezone");
          else if (key.startsWith("workingHours")) changedAreas.add("working hours");
          else if (key === "horizonDays") changedAreas.add("look-ahead horizon");
          else if (key === "mailLookbackDays") changedAreas.add("mail lookback");
          else if (key.startsWith("rules")) changedAreas.add("rule toggles");
          else if (key.startsWith("thresholds")) changedAreas.add("rule thresholds");
        }
      }
      const rulesChanged = payload.rules_changed === true;
      const areaList = Array.from(changedAreas);
      title =
        areaList.length > 0 ? `Updated settings (${areaList.join(", ")})` : "Updated your settings";
      detailBody = rulesChanged
        ? "Open fixes were marked out of date until the next scan"
        : "Display settings updated without changing open fixes";
      category = "change";
      break;
    }
    case "policy.allow": {
      title = hasPersonContext
        ? `Safety check allowed step to ${toolWords} (${recipient.text})`
        : `Safety check allowed step to ${toolWords}`;
      detailBody = trimTrailingSinglePeriod(
        sanitizeUntrustedText(readString(payload, "reason") ?? "Within safety rules")
      );
      category = "safe";
      break;
    }
    case "policy.ask": {
      title = hasPersonContext
        ? `Safety check asked you to confirm before ${toolWords} to ${recipient.text}`
        : `Safety check asked you to confirm before ${toolWords}`;
      detailBody = trimTrailingSinglePeriod(
        sanitizeUntrustedText(
          readString(payload, "reason") ?? "Explicit confirmation needed before execution"
        )
      );
      category = "safe";
      break;
    }
    case "policy.deny": {
      const rawRule = readString(payload, "rule");
      const rawReason = readString(payload, "reason");
      const isUntrustedTarget =
        readString(payload, "source") === "dev_attack" ||
        readBoolean(payload, "recipient_trusted") === false ||
        recipient.isUntrusted;
      if (isUntrustedTarget) {
        title = "Safety check blocked writing to an untrusted recipient";
        detailBody = trimTrailingSinglePeriod(
          sanitizeUntrustedText(rawReason ?? "Recipient is not in your trusted contacts")
        );
      } else if (rawRule === "P7") {
        title = `Safety check blocked ${patchLabel} because your schedule changed`;
        detailBody = "Re-plan and review the updated week before stitching";
      } else {
        title = `Safety check blocked step to ${toolWords}`;
        detailBody = trimTrailingSinglePeriod(
          sanitizeUntrustedText(rawReason ?? "Blocked by safety rules")
        );
      }
      category = "blocked";
      break;
    }
    case "user.approve": {
      title = hasPersonContext
        ? `You approved ${patchLabel} for ${recipient.text}`
        : `You approved ${patchLabel}`;
      detailBody = `Confirmed step to ${toolWords}`;
      category = "safe";
      break;
    }
    case "merge.rejected": {
      const reason = trimTrailingSinglePeriod(
        sanitizeUntrustedText(readString(payload, "reason") ?? "Blocked before making changes")
      );
      title = `Stopped stitching ${patchLabel}`;
      detailBody = reason || "Nothing in your mail or calendar was modified";
      category = "blocked";
      break;
    }
    case "merge.started": {
      const edited = readBoolean(payload, "edited") === true;
      title = hasPersonContext
        ? `Started stitching ${patchLabel} for ${recipient.text}`
        : `Started stitching ${patchLabel}`;
      detailBody = edited
        ? "Applying your edited changes in sequence"
        : "Applying checked steps in sequence";
      category = "change";
      break;
    }
    case "executor.start": {
      const actionCount = readNumber(payload, "action_count");
      title = `Applying steps for ${patchLabel}`;
      detailBody =
        actionCount !== null
          ? `Running ${actionCount} workspace ${actionCount === 1 ? "step" : "steps"} with undo safeguards`
          : "Running workspace steps with undo safeguards";
      category = "change";
      break;
    }
    case "executor.step": {
      const describedSummary = matchedAction
        ? describeAction(matchedAction, {
            peopleById,
            draftRecipientByDraftId,
            timeZone,
          }).summary
        : null;
      const formattedStep = formatExecutorStepSummary(
        tool,
        recipient.text,
        hasPersonContext,
        patchLabel,
        describedSummary
      );
      title = formattedStep.title;
      detailBody = formattedStep.detailBody;
      category = "change";
      break;
    }
    case "executor.fail": {
      const errorText = trimTrailingSinglePeriod(
        sanitizeUntrustedText(readString(payload, "error") ?? "Step failed during execution")
      );
      title = `Stopped applying ${patchLabel} cleanly`;
      detailBody = errorText || "Execution halted to protect your week";
      category = "blocked";
      break;
    }
    case "executor.compensate": {
      if (tool === "mail_delete_draft") {
        title = `Removed unsent email draft to ${recipient.text}`;
      } else if (tool === "mail_cancel_send") {
        title = `Cancelled queued email reply to ${recipient.text}`;
      } else {
        title = `Undid step to ${toolWords} in ${patchLabel}`;
      }
      detailBody = "Reversed change cleanly with compensation step";
      category = "change";
      break;
    }
    case "patch.merged": {
      title = hasPersonContext
        ? `Finished stitching ${patchLabel} for ${recipient.text}`
        : `Finished stitching ${patchLabel}`;
      detailBody = "All checked steps completed cleanly";
      category = "change";
      break;
    }
    case "patch.reverted": {
      title = hasPersonContext
        ? `Undid ${patchLabel} for ${recipient.text} with the seam ripper`
        : `Undid ${patchLabel} with the seam ripper`;
      detailBody = "Restored your week to how it was before stitching";
      category = "change";
      break;
    }
    case "settle.scheduled": {
      title = `Started settle countdown before sending to ${recipient.text}`;
      detailBody = "You can cancel inside the countdown window before delivery";
      category = "change";
      break;
    }
    case "settle.cancelled": {
      title = `Cancelled queued send to ${recipient.text}`;
      detailBody = "Draft remains saved and nothing was sent";
      category = "change";
      break;
    }
    case "settle.sent": {
      title = `Sent email reply to ${recipient.text}`;
      detailBody = "Settle countdown completed and message was sent";
      category = "change";
      break;
    }
    case "settle.expired": {
      title = `Send window expired before sending to ${recipient.text}`;
      detailBody = "Nothing was sent because the server missed the send window";
      category = "change";
      break;
    }
    case "settle.uncertain": {
      title = `Could not confirm whether email to ${recipient.text} was sent`;
      detailBody = "Check your Sent folder before trying again; no automatic retry will run";
      category = "blocked";
      break;
    }
    case "recovery.started": {
      title = `Started checking interrupted work for ${patchLabel}`;
      detailBody = "Restoring a consistent state after an earlier stop";
      category = "system";
      break;
    }
    case "recovery.interrupted": {
      title = `Stopped ${patchLabel} safely and rolled back partial steps`;
      detailBody = "Your week is back as it was; plan again to retry";
      category = "change";
      break;
    }
    case "recovery.completed": {
      title = `Finished undoing ${patchLabel} after an earlier stop`;
      detailBody = "Remaining undo steps completed cleanly";
      category = "change";
      break;
    }
    case "recovery.failed": {
      title = `Could not finish undoing ${patchLabel}`;
      detailBody = "Check your calendar before doing anything else";
      category = "blocked";
      break;
    }
    default: {
      const words =
        entry.event
          .replace(/[._-]+/g, " ")
          .replace(/\s+/g, " ")
          .trim() || "activity";
      title = `Recorded: ${words}`;
      detailBody = hasPersonContext
        ? `Activity involving ${recipient.text}`
        : "Recorded in the audit trail";
      category = "system";
      break;
    }
  }

  return {
    title,
    detail: `${detailBody} — ${recordedAtLabel}`,
    category,
    linkTarget,
    needsAttention,
    actor: entry.actor,
    actorLabel: ACTOR_LABELS[entry.actor] ?? entry.actor,
    timeLabel,
    recordedAtLabel,
    timeSource,
  };
}

/** Return the first 8 characters of a hash for compact technical-details fingerprint display. */
export function shortHash(hash: string): string {
  const trimmed = hash.trim();
  if (!trimmed) return "";
  return trimmed.slice(0, 8);
}

/** Format a fingerprint value paired with the `"fingerprint"` label in words. */
export function formatFingerprint(hash: string): string {
  const short = shortHash(hash);
  return short ? `${AUDIT_FINGERPRINT_LABEL}: ${short}` : `${AUDIT_FINGERPRINT_LABEL}: unavailable`;
}

/**
 * Derive honest chain verification state for the audit trail header.
 * Fixture/sample trails always report `"sample"` and never claim `"Chain verified"`.
 */
export function computeChainStatus(
  entries: readonly (Pick<AuditEntry, "seq" | "hash" | "prevHash"> & { isSample?: boolean })[],
  options?: {
    isSample?: boolean;
    chainValid?: boolean | null;
    firstBrokenSeq?: number | null;
  }
): AuditChainStatus {
  const entryCount = entries.length;
  const isSample = options?.isSample === true || entries.some((entry) => entry.isSample === true);
  if (isSample) {
    return {
      kind: "sample",
      entryCount,
      firstBrokenSeq: null,
      headline: "Sample data. This chain is not verified.",
      label: "Sample data",
    };
  }

  if (options?.chainValid === true) {
    return {
      kind: "verified",
      entryCount,
      firstBrokenSeq: null,
      headline: `${entryCount} ${entryCount === 1 ? "entry" : "entries"}. Chain verified.`,
      label: "Chain verified",
    };
  }

  if (options?.chainValid === false) {
    const seq =
      typeof options.firstBrokenSeq === "number" && options.firstBrokenSeq > 0
        ? options.firstBrokenSeq
        : null;
    return {
      kind: "broken",
      entryCount,
      firstBrokenSeq: seq,
      headline: seq !== null ? `Chain broken at entry ${seq}.` : "Chain broken.",
      label: seq !== null ? `Chain broken at entry ${seq}` : "Chain broken",
    };
  }

  return {
    kind: "unchecked",
    entryCount,
    firstBrokenSeq: null,
    headline: `${entryCount} ${entryCount === 1 ? "entry" : "entries"} recorded.`,
    label: "Chain status pending",
  };
}

/** Sort audit entries strictly newest-first by `seq` (never comparing `ts` across clocks). */
export function sortAuditEntriesBySeqDesc<T extends Pick<AuditEntry, "seq">>(
  entries: readonly T[]
): T[] {
  return [...entries].sort((a, b) => b.seq - a.seq);
}

/** Whether an entry represents an injection warning, rejection, policy denial, or execution failure. */
export function isNeedsAttentionAuditEvent(entry: Pick<AuditEntry, "event">): boolean {
  return ATTENTION_EVENTS.has(entry.event);
}

/** Filter audit entries by actor (`"all"` returns all) preserving descending `seq` order. */
export function byActor<T extends AuditEntry>(
  entries: readonly T[],
  actor: AuditFilterActor = "all"
): T[] {
  const ordered = sortAuditEntriesBySeqDesc(entries);
  if (actor === "all") return ordered;
  return ordered.filter((entry) => entry.actor === actor);
}

/** Count entries matching each actor chip on the unfiltered (or patch-scoped) list. */
export function countByActor(entries: readonly AuditEntry[]): Record<AuditFilterActor, number> {
  const counts: Record<AuditFilterActor, number> = {
    all: entries.length,
    user: 0,
    system: 0,
    extractor: 0,
    policy: 0,
    executor: 0,
  };
  for (const entry of entries) {
    if (entry.actor in counts) {
      counts[entry.actor] += 1;
    }
  }
  return counts;
}

/** Filter audit entries to items related to a given `patchId` (including queued send entries). */
export function byPatchId<T extends AuditEntry>(
  entries: readonly T[],
  patchId: string | null | undefined,
  context: Pick<AuditDescribeContext, "patches" | "settleByPatchId"> = {}
): T[] {
  const ordered = sortAuditEntriesBySeqDesc(entries);
  const trimmed = patchId?.trim() ?? "";
  if (!trimmed) return ordered;
  const patches = context.patches ?? [];
  return ordered.filter((entry) => {
    const matched = findMatchedPatch(entry.payload ?? {}, patches, context.settleByPatchId);
    return matched.patchId === trimmed;
  });
}

/** Filter audit entries to blocked/suspicious/attention-needed events when `enabled` is true. */
export function byNeedsAttention<T extends AuditEntry>(
  entries: readonly T[],
  enabled: boolean
): T[] {
  const ordered = sortAuditEntriesBySeqDesc(entries);
  if (!enabled) return ordered;
  return ordered.filter((entry) => isNeedsAttentionAuditEvent(entry));
}

/**
 * Filter audit entries strictly by rendered plain-language `title` and `detail` text
 * (never matching raw JSON keys, internal event names, hashes, or emails).
 */
export function bySearch<T extends AuditEntry>(
  entries: readonly T[],
  query: string,
  context: AuditDescribeContext = {}
): T[] {
  const ordered = sortAuditEntriesBySeqDesc(entries);
  const trimmed = query.trim().toLowerCase();
  if (!trimmed) return ordered;
  return ordered.filter((entry) => {
    const desc = describeAuditEntry(entry, context);
    return (
      desc.title.toLowerCase().includes(trimmed) || desc.detail.toLowerCase().includes(trimmed)
    );
  });
}

/** Compose patch, actor, attention, and search filters in deterministic descending `seq` order. */
export function filterAuditEntries<T extends AuditEntry>(
  entries: readonly T[],
  options: AuditFilterOptions,
  context: AuditDescribeContext = {}
): T[] {
  let result = sortAuditEntriesBySeqDesc(entries);
  if (options.patchId) {
    result = byPatchId(result, options.patchId, context);
  }
  if (options.actor && options.actor !== "all") {
    result = byActor(result, options.actor);
  }
  if (options.needsAttentionOnly) {
    result = byNeedsAttention(result, true);
  }
  if (options.search && options.search.trim().length > 0) {
    result = bySearch(result, options.search, context);
  }
  return result;
}

/** Slice audit entries for `"Show older"` paging (`page` 1-based, default 50 entries per page). */
export function paginateAuditEntries<T extends AuditEntry>(
  entries: readonly T[],
  page = 1,
  pageSize = AUDIT_PAGE_SIZE
): PaginatedAuditEntries<T> {
  const ordered = sortAuditEntriesBySeqDesc(entries);
  const safePage = Math.max(1, Math.floor(page));
  const safeSize = Math.max(1, Math.floor(pageSize));
  const visibleCount = Math.min(ordered.length, safePage * safeSize);
  const items = ordered.slice(0, visibleCount);
  const remainingCount = Math.max(0, ordered.length - visibleCount);
  return {
    items,
    totalCount: ordered.length,
    visibleCount,
    hasMore: remainingCount > 0,
    remainingCount,
  };
}
