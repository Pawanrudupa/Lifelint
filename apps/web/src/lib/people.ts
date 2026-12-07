import type {
  AuditActor,
  AuditEntry,
  ChangeSet,
  Commitment,
  PatchAction,
  PeopleDisplayMap,
  SettleSendStatus,
  Violation,
} from "@contracts/types";
import { DISPLAY_TZ, formatTimeHHMM, getZonedParts } from "@/lib/loom-layout";
import { describeAction, orderPatchActions } from "@/lib/patch-text";
import { getMergedDraftIdFromAction, getSendPatchDraftId } from "@/lib/settle";

export interface AuditDisplayContext {
  peopleById?: PeopleDisplayMap;
  patches?: readonly Pick<ChangeSet, "id" | "title" | "actions">[];
  settleByPatchId?: Readonly<Record<string, readonly SettleSendStatus[]>>;
  timeZone?: string;
}

export interface FormattedAuditEntry {
  summary: string;
  actorLabel: string;
  tsLabel: string;
  peopleNames: string[];
  untrustedRecipient: boolean;
}

const PERSON_ID_KEYS = ["to_person_id", "person_id", "counterparty_id", "recipient_id"] as const;

const ACTOR_LABELS: Record<AuditActor, string> = {
  user: "User",
  system: "System",
  extractor: "Extractor",
  policy: "Policy",
  executor: "Executor",
};

/** Resolve a trusted display name for `personId`, returning null for unknown or untrusted contacts. */
export function resolveTrustedPersonName(
  personId: string | null | undefined,
  peopleById?: Readonly<Record<string, string>>
): string | null {
  if (!personId || !peopleById) return null;
  const trimmedId = personId.trim();
  if (!trimmedId) return null;
  const rawName = peopleById[trimmedId];
  if (typeof rawName !== "string") return null;
  const trimmedName = rawName.trim();
  return trimmedName.length > 0 ? trimmedName : null;
}

/** Build a `draftId -> trusted display name` map from existing draft actions. */
export function buildDraftRecipientMap(
  patches: readonly Pick<ChangeSet, "actions">[],
  peopleById?: Readonly<Record<string, string>>
): Record<string, string> {
  const result: Record<string, string> = {};
  if (!peopleById) return result;
  for (const patch of patches) {
    for (const action of patch.actions) {
      if (action.tool !== "mail_create_draft") continue;
      const draftId = getMergedDraftIdFromAction(action);
      const rawPerson =
        typeof action.args.to_person_id === "string" ? action.args.to_person_id : null;
      const name = resolveTrustedPersonName(rawPerson, peopleById);
      if (draftId && name) {
        result[draftId] = name;
      }
    }
  }
  return result;
}

/** Find distinct trusted recipient display names referenced by a patch or its target draft. */
export function getPatchRecipientNames(
  patch: Pick<ChangeSet, "actions">,
  peopleById?: Readonly<Record<string, string>>,
  allPatches: readonly Pick<ChangeSet, "actions">[] = []
): string[] {
  if (!peopleById) return [];
  const draftMap = buildDraftRecipientMap(allPatches, peopleById);
  const seen = new Set<string>();
  const names: string[] = [];

  for (const action of orderPatchActions(patch.actions)) {
    let resolved: string | null = null;
    if (action.tool === "mail_create_draft") {
      const pid = typeof action.args.to_person_id === "string" ? action.args.to_person_id : null;
      resolved = resolveTrustedPersonName(pid, peopleById);
    } else if (action.tool === "mail_schedule_send") {
      const draftId = getSendPatchDraftId({ actions: [action] });
      resolved = draftId ? (draftMap[draftId] ?? null) : null;
    }
    if (resolved && !seen.has(resolved)) {
      seen.add(resolved);
      names.push(resolved);
    }
  }
  return names;
}

/**
 * Resolve the trusted counterparty display name for a violation from linked commitments.
 * Untrusted extracted counterparties and raw email addresses return null.
 */
export function getCounterpartyForViolation(
  violation: Pick<Violation, "entityIds">,
  commitments: readonly Pick<Commitment, "id" | "counterpartyId">[] = [],
  peopleById?: Readonly<Record<string, string>>
): string | null {
  if (!peopleById || commitments.length === 0 || violation.entityIds.length === 0) {
    return null;
  }
  const byId = new Map<string, Pick<Commitment, "id" | "counterpartyId">>();
  for (const commitment of commitments) {
    byId.set(commitment.id, commitment);
  }
  for (const entityId of violation.entityIds) {
    const matched = byId.get(entityId);
    if (!matched?.counterpartyId) continue;
    const resolved = resolveTrustedPersonName(matched.counterpartyId, peopleById);
    if (resolved) {
      return resolved;
    }
  }
  return null;
}

function readPayloadString(payload: Record<string, unknown>, key: string): string | null {
  const value = payload[key];
  return typeof value === "string" && value.trim().length > 0 ? value.trim() : null;
}

function formatAuditTs(ts: string, timeZone: string): string {
  const ms = Date.parse(ts);
  if (Number.isNaN(ms)) return "Timestamp recorded";
  const parts = getZonedParts(ms, timeZone);
  return `${parts.weekdayShort} ${parts.day} ${parts.monthShort}, ${formatTimeHHMM(ms, timeZone)}`;
}

function findPatchBySendId(
  sendId: string,
  patches: readonly Pick<ChangeSet, "id" | "title" | "actions">[],
  settleByPatchId?: Readonly<Record<string, readonly SettleSendStatus[]>>
): Pick<ChangeSet, "id" | "title" | "actions"> | undefined {
  for (const patch of patches) {
    const statuses = settleByPatchId?.[patch.id];
    if (statuses?.some((item) => item.sendId === sendId)) {
      return patch;
    }
    if (
      patch.actions.some(
        (action) =>
          action.compensation?.tool === "mail_cancel_send" &&
          action.compensation.args.send_id === sendId
      )
    ) {
      return patch;
    }
  }
  return undefined;
}

/**
 * Format an audit log entry into plain language in `DISPLAY_TZ`, resolving any trusted
 * `person_id` references (or linked draft recipients) to display names.
 */
export function formatAuditEntryDisplay(
  entry: AuditEntry,
  context?: AuditDisplayContext
): FormattedAuditEntry {
  const payload = entry.payload ?? {};
  const peopleById = context?.peopleById;
  const patches = context?.patches ?? [];
  const timeZone = context?.timeZone ?? DISPLAY_TZ;
  const draftRecipientByDraftId = buildDraftRecipientMap(patches, peopleById);

  const patchId = readPayloadString(payload, "patch_id");
  const actionId = readPayloadString(payload, "action_id");
  const sendId = readPayloadString(payload, "send_id");
  const matchedPatch = patchId
    ? patches.find((patch) => patch.id === patchId)
    : sendId
      ? findPatchBySendId(sendId, patches, context?.settleByPatchId)
      : undefined;
  const matchedAction: PatchAction | undefined =
    matchedPatch && actionId ? matchedPatch.actions.find((a) => a.id === actionId) : undefined;

  const peopleNames: string[] = [];
  const pushName = (name: string | null) => {
    if (name && !peopleNames.includes(name)) {
      peopleNames.push(name);
    }
  };

  for (const key of PERSON_ID_KEYS) {
    pushName(resolveTrustedPersonName(readPayloadString(payload, key), peopleById));
  }
  if (matchedPatch) {
    for (const name of getPatchRecipientNames(matchedPatch, peopleById, patches)) {
      pushName(name);
    }
  }

  const rawRecipient = readPayloadString(payload, "recipient");
  const resolvedRecipient = resolveTrustedPersonName(rawRecipient, peopleById);
  pushName(resolvedRecipient);
  const untrustedRecipient = rawRecipient !== null && resolvedRecipient === null;

  const tool = readPayloadString(payload, "tool");
  const patchLabel = matchedPatch ? `"${matchedPatch.title}"` : patchId ? `fix ${patchId}` : "fix";
  const primaryPerson = peopleNames[0] ?? null;
  const forPersonClause = primaryPerson ? ` for ${primaryPerson}` : "";
  const toPersonClause = primaryPerson ? ` to ${primaryPerson}` : "";

  let summary: string;
  switch (entry.event) {
    case "seed.reset":
      summary = "Sandbox workspace reset to the starting week.";
      break;
    case "scan.started":
      summary = "Started scanning mail and calendar threads.";
      break;
    case "violation.found":
      summary = "Flagged an open schedule or commitment snag.";
      break;
    case "scan.finished":
      summary = `Finished scanning mail and calendar threads (score ${String(payload.score ?? "updated")}).`;
      break;
    case "extractor.suspicious":
      summary = "Quarantined suspicious instructions in an incoming message.";
      break;
    case "extractor.rejected":
      summary = "Dropped an invalid extracted item before it entered the graph.";
      break;
    case "patch.proposed":
      summary = `Proposed ${patchLabel}${toPersonClause}.`;
      break;
    case "patch.verified":
      summary = `Verified ${patchLabel} on a copy of your week.`;
      break;
    case "patches.replanned":
      summary = "Re-planned open fixes for the updated week.";
      break;
    case "user.edit":
      summary = `Edited a step in ${patchLabel}${forPersonClause}.`;
      break;
    case "user.approve":
      summary = `Approved a checked step in ${patchLabel}${forPersonClause}.`;
      break;
    case "policy.allow":
      summary = `Policy allowed ${tool ?? "step"}${toPersonClause}.`;
      break;
    case "policy.ask":
      summary = `Policy required confirmation before running ${tool ?? "step"}${toPersonClause}.`;
      break;
    case "policy.deny":
      if (readPayloadString(payload, "source") === "dev_attack" || untrustedRecipient) {
        summary = "Policy blocked write to an untrusted recipient.";
      } else {
        summary = `Policy blocked ${tool ?? "write"}${toPersonClause}.`;
      }
      break;
    case "merge.started":
      summary = `Started merging ${patchLabel}${forPersonClause}.`;
      break;
    case "merge.rejected":
      summary = `Merge blocked for ${patchLabel}.`;
      break;
    case "executor.start":
      summary = `Started applying steps for ${patchLabel}${forPersonClause}.`;
      break;
    case "executor.step":
      if (tool === "mail_create_draft") {
        summary = primaryPerson
          ? `Saved email draft to ${primaryPerson}.`
          : "Saved email draft to a trusted contact.";
      } else if (tool === "mail_schedule_send") {
        summary = primaryPerson
          ? `Scheduled email reply to ${primaryPerson}.`
          : "Scheduled email reply inside settle window.";
      } else if (matchedAction) {
        summary = `${describeAction(matchedAction, { peopleById, draftRecipientByDraftId, timeZone }).summary}.`;
      } else {
        summary = `Executed step (${tool ?? "workspace write"})${toPersonClause}.`;
      }
      break;
    case "executor.compensate":
      if (tool === "mail_delete_draft") {
        summary = primaryPerson
          ? `Removed unsent draft to ${primaryPerson}.`
          : "Removed unsent email draft.";
      } else if (tool === "mail_cancel_send") {
        summary = primaryPerson
          ? `Cancelled scheduled send to ${primaryPerson}.`
          : "Cancelled scheduled email send.";
      } else {
        summary = `Undid step (${tool ?? "compensation"}) in ${patchLabel}.`;
      }
      break;
    case "executor.fail":
      summary = `Execution stopped and rolled back steps for ${patchLabel}.`;
      break;
    case "patch.merged":
      summary = `Merged ${patchLabel}${forPersonClause}.`;
      break;
    case "patch.reverted":
      summary = `Undid ${patchLabel}${forPersonClause} with the seam ripper.`;
      break;
    case "settle.scheduled":
      summary = primaryPerson
        ? `Settle countdown started before sending to ${primaryPerson}.`
        : "Settle countdown started before sending.";
      break;
    case "settle.sent":
      summary = primaryPerson
        ? `Sent email reply to ${primaryPerson} after settle window.`
        : "Sent email reply after settle window.";
      break;
    case "settle.cancelled":
      summary = primaryPerson
        ? `Cancelled email reply to ${primaryPerson} inside settle window.`
        : "Cancelled email reply inside settle window.";
      break;
    default:
      summary = primaryPerson ? `${entry.event} (${primaryPerson})` : entry.event;
      break;
  }

  return {
    summary,
    actorLabel: ACTOR_LABELS[entry.actor] ?? entry.actor,
    tsLabel: formatAuditTs(entry.ts, timeZone),
    peopleNames,
    untrustedRecipient,
  };
}
