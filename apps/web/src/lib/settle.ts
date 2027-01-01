import type { ChangeSet, PatchAction, SettleSendStatus } from "@contracts/types";
import { ApiError } from "@/lib/errors";

export const SETTLE_ALREADY_SENT_CODE = "SETTLE_ALREADY_SENT";
export const SETTLE_ALREADY_SENT_MESSAGE = "It was already sent. This can no longer be undone.";
export const SETTLE_SENT_MESSAGE = "Sent. This can no longer be undone.";

export interface MergedDraftCandidate {
  draftId: string;
  patch: ChangeSet;
  action: PatchAction;
  toPersonId: string | null;
  subject: string | null;
}

export interface MergedSendPatchEntry {
  patch: ChangeSet;
  settle: SettleSendStatus | null;
  state: SettleSendStatus["state"] | "unknown";
}

/**
 * Compute remaining settle seconds from server timestamps and monotonic clock delta,
 * keeping countdown accuracy immune to browser wall-clock skew and background suspension.
 */
export function remaining(
  dueAt: string,
  serverNow: string,
  receivedAtMonotonic: number,
  nowMonotonic: number
): number {
  const dueMs = Date.parse(dueAt);
  const serverNowMs = Date.parse(serverNow);
  if (
    Number.isNaN(dueMs) ||
    Number.isNaN(serverNowMs) ||
    !Number.isFinite(receivedAtMonotonic) ||
    !Number.isFinite(nowMonotonic)
  ) {
    return 0;
  }
  const elapsedMs = Math.max(0, nowMonotonic - receivedAtMonotonic);
  const remainingMs = dueMs - serverNowMs - elapsedMs;
  const seconds = Math.max(0, Math.ceil(remainingMs / 1000));
  return seconds === 0 ? 0 : seconds;
}

/** Return true when `error` is the 409 `SETTLE_ALREADY_SENT` cancel-race outcome. */
export function isSettleAlreadySentError(error: unknown): boolean {
  if (error instanceof ApiError) {
    return error.status === 409 && error.code === SETTLE_ALREADY_SENT_CODE;
  }
  if (typeof error === "object" && error !== null) {
    const maybe = error as { status?: unknown; code?: unknown };
    return maybe.status === 409 && maybe.code === SETTLE_ALREADY_SENT_CODE;
  }
  return false;
}

/** Read the authoritative settle window length in seconds from server status. */
export function getSettleWindowSeconds(
  status: Pick<SettleSendStatus, "windowSeconds" | "scheduledAt" | "dueAt">
): number {
  if (typeof status.windowSeconds === "number" && Number.isFinite(status.windowSeconds)) {
    return Math.max(0, status.windowSeconds);
  }
  const scheduledMs = Date.parse(status.scheduledAt);
  const dueMs = Date.parse(status.dueAt);
  if (!Number.isNaN(scheduledMs) && !Number.isNaN(dueMs) && dueMs >= scheduledMs) {
    return Math.max(0, Math.round((dueMs - scheduledMs) / 1000));
  }
  return 0;
}

/**
 * Return the unwinding thread `scaleX` fraction in `[0, 1]` using server `windowSeconds`.
 */
export function getSettleProgressScale(remainingSeconds: number, windowSeconds: number): number {
  if (!Number.isFinite(remainingSeconds) || !Number.isFinite(windowSeconds) || windowSeconds <= 0) {
    return 0;
  }
  return Math.min(1, Math.max(0, remainingSeconds / windowSeconds));
}

/** Return true when `patch` contains a `mail_schedule_send` action. */
export function isSendPatch(patch: Pick<ChangeSet, "actions">): boolean {
  return patch.actions.some((action) => action.tool === "mail_schedule_send");
}

/** Extract the target `draft_id` from a send patch's `mail_schedule_send` action, if any. */
export function getSendPatchDraftId(patch: Pick<ChangeSet, "actions">): string | null {
  for (const action of patch.actions) {
    if (action.tool !== "mail_schedule_send") continue;
    const draftId = action.args?.draft_id;
    if (typeof draftId === "string" && draftId.trim().length > 0) {
      return draftId.trim();
    }
  }
  return null;
}

/** Extract the resolved `draft_id` from a completed (`done`) `mail_create_draft` action. */
export function getMergedDraftIdFromAction(action: PatchAction): string | null {
  if (action.tool !== "mail_create_draft" || action.status !== "done") {
    return null;
  }
  const draftId = action.compensation?.args?.draft_id;
  if (typeof draftId !== "string") {
    return null;
  }
  const trimmed = draftId.trim();
  if (!trimmed || trimmed.startsWith("$")) {
    return null;
  }
  return trimmed;
}

function isSendPatchLockingDraft(
  patch: ChangeSet,
  settleByPatchId: Readonly<Record<string, readonly SettleSendStatus[]>>
): boolean {
  if (!isSendPatch(patch)) {
    return false;
  }
  if (patch.status === "proposed" || patch.status === "merging") {
    return true;
  }
  if (patch.status !== "merged") {
    return false;
  }
  const statuses = settleByPatchId[patch.id];
  if (statuses && statuses.length > 0) {
    if (
      statuses.some(
        (item) =>
          item.state === "scheduled" ||
          item.state === "sending" ||
          item.state === "sent" ||
          item.state === "uncertain"
      )
    ) {
      return true;
    }
    if (statuses.every((item) => item.state === "cancelled" || item.state === "expired")) {
      return false;
    }
  }
  return true;
}

/**
 * Find an active (`proposed`/`merging`) or non-cancelled `merged` send patch targeting `draftId`.
 */
export function findActiveSendPatchForDraft(
  draftId: string,
  patches: readonly ChangeSet[],
  settleByPatchId: Readonly<Record<string, readonly SettleSendStatus[]>> = {}
): ChangeSet | null {
  for (const patch of patches) {
    if (getSendPatchDraftId(patch) !== draftId) continue;
    if (isSendPatchLockingDraft(patch, settleByPatchId)) {
      return patch;
    }
  }
  return null;
}

/**
 * Return true when `draftId` is already locked by an active `proposed`/`merging`
 * or `merged` non-cancelled send patch (or an active/sent settle record).
 */
export function isDraftLockedBySend(
  draftId: string,
  patches: readonly ChangeSet[],
  settleByPatchId: Readonly<Record<string, readonly SettleSendStatus[]>> = {}
): boolean {
  if (findActiveSendPatchForDraft(draftId, patches, settleByPatchId) !== null) {
    return true;
  }
  for (const [patchId, statuses] of Object.entries(settleByPatchId)) {
    const matchedPatch = patches.find((p) => p.id === patchId);
    if (
      matchedPatch &&
      (matchedPatch.status === "reverted" ||
        matchedPatch.status === "superseded" ||
        matchedPatch.status === "failed")
    ) {
      continue;
    }
    if (
      statuses.some(
        (item) =>
          item.draftId === draftId &&
          (item.state === "scheduled" ||
            item.state === "sending" ||
            item.state === "sent" ||
            item.state === "uncertain")
      )
    ) {
      return true;
    }
  }
  return false;
}

/**
 * Find merged `mail_create_draft` (`done`) drafts that are eligible to be prepared for sending.
 * Drafts whose prior send patch was `reverted`/cancelled inside the settle window remain eligible.
 */
export function findMergedDrafts(
  patches: readonly ChangeSet[],
  settleByPatchId: Readonly<Record<string, readonly SettleSendStatus[]>> = {}
): MergedDraftCandidate[] {
  const seenDraftIds = new Set<string>();
  const results: MergedDraftCandidate[] = [];
  for (const patch of patches) {
    if (patch.status !== "merged") continue;
    for (const action of patch.actions) {
      const draftId = getMergedDraftIdFromAction(action);
      if (!draftId || seenDraftIds.has(draftId)) continue;
      if (isDraftLockedBySend(draftId, patches, settleByPatchId)) continue;
      seenDraftIds.add(draftId);
      const toPersonId =
        typeof action.args.to_person_id === "string" ? action.args.to_person_id : null;
      const subject = typeof action.args.subject === "string" ? action.args.subject : null;
      results.push({ draftId, patch, action, toPersonId, subject });
    }
  }
  return results;
}

/** Return the eligible merged draft IDs in patch order. */
export function findMergedDraftIds(
  patches: readonly ChangeSet[],
  settleByPatchId: Readonly<Record<string, readonly SettleSendStatus[]>> = {}
): string[] {
  return findMergedDrafts(patches, settleByPatchId).map((item) => item.draftId);
}

/**
 * Return merged send patches that are currently scheduled, sent, or awaiting settle fetch
 * (excluding cancelled/reverted sends).
 */
export function findActiveOrSentSendPatches(
  patches: readonly ChangeSet[],
  settleByPatchId: Readonly<Record<string, readonly SettleSendStatus[]>> = {}
): MergedSendPatchEntry[] {
  const results: MergedSendPatchEntry[] = [];
  for (const patch of patches) {
    if (patch.status !== "merged" || !isSendPatch(patch)) continue;
    const statuses = settleByPatchId[patch.id] ?? [];
    const primary = statuses[0] ?? null;
    if (primary?.state === "cancelled" || primary?.state === "expired") continue;
    results.push({
      patch,
      settle: primary,
      state: primary ? primary.state : "unknown",
    });
  }
  return results;
}

export interface MergedPatchUndoLock {
  locked: true;
  reason: "sent" | "scheduled" | "sending" | "uncertain";
  careLabel:
    | "SENT MAIL CANNOT BE UNDONE"
    | "SCHEDULED SEND PENDING"
    | "SENDING IN PROGRESS"
    | "SEND STATUS UNCERTAIN";
  explanation: string;
  recoveryHint: string;
  sendPatchId: string | null;
}

/**
 * Return lock info when a merged fix cannot currently be undone with the seam ripper
 * because it sent mail, is actively sending, is uncertain, or holds a draft in a settle window.
 * Expired sends count as not sent and keep undo allowed.
 */
export function getMergedPatchUndoLock(
  patch: ChangeSet,
  allPatches: readonly ChangeSet[],
  settleByPatchId: Readonly<Record<string, readonly SettleSendStatus[]>> = {}
): MergedPatchUndoLock | null {
  if (patch.status !== "merged") {
    return null;
  }

  if (isSendPatch(patch)) {
    const primary = settleByPatchId[patch.id]?.[0] ?? null;
    if (primary?.state === "expired") {
      return null;
    }
    if (primary?.state === "sending") {
      return {
        locked: true,
        reason: "sending",
        careLabel: "SENDING IN PROGRESS",
        explanation: "This message is being sent right now and cannot be undone.",
        recoveryHint: "Wait a moment and refresh the status before taking further action.",
        sendPatchId: patch.id,
      };
    }
    if (primary?.state === "uncertain") {
      return {
        locked: true,
        reason: "uncertain",
        careLabel: "SEND STATUS UNCERTAIN",
        explanation:
          "We couldn't confirm whether this message was sent, so it cannot be undone. Check your Sent folder before trying again.",
        recoveryHint:
          "Lifelint will not retry this send on its own. Review the record in the audit trail.",
        sendPatchId: patch.id,
      };
    }
    if (primary?.state === "sent") {
      return {
        locked: true,
        reason: "sent",
        careLabel: "SENT MAIL CANNOT BE UNDONE",
        explanation: "This reply has already been sent, so the seam ripper cannot pull it back.",
        recoveryHint:
          "Send a follow-up note directly from your mail client if anything changed, and review the record in the audit trail.",
        sendPatchId: patch.id,
      };
    }
    return null;
  }

  for (const action of patch.actions) {
    const draftId = getMergedDraftIdFromAction(action);
    if (!draftId) continue;

    const lockingSend = findActiveSendPatchForDraft(draftId, allPatches, settleByPatchId);
    const settleFromPatch = lockingSend ? (settleByPatchId[lockingSend.id]?.[0] ?? null) : null;
    let matchedState = settleFromPatch?.state ?? null;
    let matchedSendPatchId = lockingSend?.id ?? null;

    if (!matchedState) {
      for (const [candidatePatchId, statuses] of Object.entries(settleByPatchId)) {
        const candidatePatch = allPatches.find((item) => item.id === candidatePatchId);
        if (
          candidatePatch &&
          (candidatePatch.status === "reverted" ||
            candidatePatch.status === "superseded" ||
            candidatePatch.status === "failed")
        ) {
          continue;
        }
        const hit = statuses.find(
          (item) =>
            item.draftId === draftId &&
            (item.state === "sent" ||
              item.state === "sending" ||
              item.state === "uncertain" ||
              item.state === "scheduled")
        );
        if (hit) {
          matchedState = hit.state;
          matchedSendPatchId = candidatePatchId;
          break;
        }
      }
    }

    if (matchedState === "expired") {
      continue;
    }

    if (matchedState === "sending") {
      return {
        locked: true,
        reason: "sending",
        careLabel: "SENDING IN PROGRESS",
        explanation:
          "A reply using this draft is being sent right now, so this fix cannot be undone.",
        recoveryHint: "Wait a moment and refresh the status before taking further action.",
        sendPatchId: matchedSendPatchId,
      };
    }

    if (matchedState === "uncertain") {
      return {
        locked: true,
        reason: "uncertain",
        careLabel: "SEND STATUS UNCERTAIN",
        explanation:
          "We couldn't confirm whether a reply using this draft was sent, so it cannot be undone. Check your Sent folder before trying again.",
        recoveryHint:
          "Lifelint will not retry this send on its own. Review the record in the audit trail.",
        sendPatchId: matchedSendPatchId,
      };
    }

    if (matchedState === "sent") {
      return {
        locked: true,
        reason: "sent",
        careLabel: "SENT MAIL CANNOT BE UNDONE",
        explanation:
          "The reply drafted by this fix has already been sent, so this fix cannot be undone with the seam ripper.",
        recoveryHint:
          "Send a follow-up email from your mail client if needed, or inspect the send record in the audit trail.",
        sendPatchId: matchedSendPatchId,
      };
    }

    if (
      matchedState === "scheduled" ||
      lockingSend?.status === "merged" ||
      lockingSend?.status === "merging"
    ) {
      return {
        locked: true,
        reason: "scheduled",
        careLabel: "SCHEDULED SEND PENDING",
        explanation:
          "This draft is currently queued in a settle window. Cancel the scheduled send before undoing this fix.",
        recoveryHint:
          "Open the scheduled send and click Cancel before the countdown ends if you want to pull it back.",
        sendPatchId: matchedSendPatchId,
      };
    }
  }

  return null;
}
