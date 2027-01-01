import { afterEach, describe, expect, it, vi } from "vitest";
import type { ChangeSet, SettleSendStatus } from "@contracts/types";
import { ApiError, mapHttpError } from "@/lib/errors";
import {
  SETTLE_ALREADY_SENT_CODE,
  SETTLE_ALREADY_SENT_MESSAGE,
  findActiveOrSentSendPatches,
  findActiveSendPatchForDraft,
  findMergedDraftIds,
  findMergedDrafts,
  getMergedPatchUndoLock,
  getSettleProgressScale,
  getSettleWindowSeconds,
  isDraftLockedBySend,
  isSendPatch,
  isSettleAlreadySentError,
  remaining,
} from "@/lib/settle";

function makeDraftPatch(
  id: string,
  status: ChangeSet["status"],
  draftId: string | null,
  actionStatus: "pending" | "done" | "compensated" = status === "merged" ? "done" : "pending"
): ChangeSet {
  return {
    id,
    title: "Draft reply to Neha",
    summary: "Creates reply draft",
    violationIds: ["v_008"],
    actions: [
      {
        id: `${id}_a_1`,
        seq: 1,
        tool: "mail_create_draft",
        args: {
          to_person_id: "p_neha",
          subject: "Re: Portfolio deck",
          body: "Hi Neha...",
        },
        risk: "draft",
        rationale: "Draft reply",
        compensation: {
          tool: "mail_delete_draft",
          args: { draft_id: draftId ?? "$result.draft_id" },
        },
        policy: { decision: "allow", reason: "Draft only." },
        status: actionStatus,
      },
    ],
    verification: { resolves: ["v_008"], introduces: [], scoreBefore: 97, scoreAfter: 100 },
    graphVersion: 1,
    status,
  };
}

function makeSendPatch(
  id: string,
  status: ChangeSet["status"],
  draftId: string,
  windowSeconds = 20
): ChangeSet {
  return {
    id,
    title: "Send reply to Neha",
    summary: "Schedules sending draft",
    violationIds: [],
    actions: [
      {
        id: `${id}_a_1`,
        seq: 1,
        tool: "mail_schedule_send",
        args: { draft_id: draftId, delay_seconds: windowSeconds },
        risk: "irreversible",
        rationale: "Schedules send",
        compensation: {
          tool: "mail_cancel_send",
          args: { send_id: "$result.send_id" },
        },
        policy: { decision: "ask", reason: "Needs approval." },
        status: status === "merged" ? "done" : status === "reverted" ? "compensated" : "pending",
      },
    ],
    verification: { resolves: [], introduces: [], scoreBefore: 100, scoreAfter: 100 },
    graphVersion: 2,
    status,
  };
}

function makeSettleStatus(overrides: Partial<SettleSendStatus> = {}): SettleSendStatus {
  return {
    sendId: "s_001",
    draftId: "dr_fx_p_005_a_1",
    state: "scheduled",
    scheduledAt: "2026-12-05T14:00:00+00:00",
    dueAt: "2026-12-05T14:00:20+00:00",
    serverNow: "2026-12-05T14:00:00+00:00",
    remainingSeconds: 20,
    windowSeconds: 20,
    simulated: true,
    ...overrides,
  };
}

describe("lib/settle", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("computes remaining() using server delta and monotonic elapsed time regardless of browser wall-clock skew", () => {
    vi.useFakeTimers();
    const serverNow = "2026-12-05T14:00:00.000Z";
    const dueAt = "2026-12-05T14:00:20.000Z";
    const receivedAtMonotonic = 10_000;

    // Positive +1h browser wall-clock skew does not drop countdown to 0
    vi.setSystemTime(Date.parse("2026-12-05T15:00:00.000Z"));
    expect(remaining(dueAt, serverNow, receivedAtMonotonic, 10_000)).toBe(20);

    // Negative -2h browser wall-clock skew does not inflate countdown past server window
    vi.setSystemTime(Date.parse("2026-12-05T12:00:00.000Z"));
    expect(remaining(dueAt, serverNow, receivedAtMonotonic, 10_000)).toBe(20);
    // 1 ms elapsed -> still ceil(19.999) = 20 s
    expect(remaining(dueAt, serverNow, receivedAtMonotonic, 10_001)).toBe(20);
    // 5.2 s elapsed -> ceil(14.8) = 15 s
    expect(remaining(dueAt, serverNow, receivedAtMonotonic, 15_200)).toBe(15);
    // 19.999 s elapsed -> ceil(0.001) = 1 s
    expect(remaining(dueAt, serverNow, receivedAtMonotonic, 29_999)).toBe(1);
    // Exact expiry -> 0 s
    expect(remaining(dueAt, serverNow, receivedAtMonotonic, 30_000)).toBe(0);
    // Background tab suspended for 2 minutes -> instant catch-up to 0 s
    expect(remaining(dueAt, serverNow, receivedAtMonotonic, 130_000)).toBe(0);

    // Works identically with positive/negative server offsets and never uses Date.now()
    const istServerNow = "2026-12-05T19:30:00+05:30";
    const istDueAt = "2026-12-05T19:30:30+05:30";
    expect(remaining(istDueAt, istServerNow, 500, 12_500)).toBe(18);
    expect(remaining(istDueAt, istServerNow, 500, 30_500)).toBe(0);

    // Negative monotonic delta clamps elapsed to 0
    expect(remaining(dueAt, serverNow, 10_000, 9_000)).toBe(20);

    // Invalid dates or non-finite monotonic numbers return 0 safely
    expect(remaining("not-a-date", serverNow, 1000, 1000)).toBe(0);
    expect(remaining(dueAt, "bad", 1000, 1000)).toBe(0);
    expect(remaining(dueAt, serverNow, Number.NaN, 1000)).toBe(0);
    expect(remaining(dueAt, serverNow, 1000, Number.POSITIVE_INFINITY)).toBe(0);
  });

  it("reads server windowSeconds without hardcoding 20 and computes unwinding progress scale", () => {
    const shortStatus = makeSettleStatus({
      windowSeconds: 3,
      scheduledAt: "2026-12-05T14:00:00+00:00",
      dueAt: "2026-12-05T14:00:03+00:00",
    });
    expect(getSettleWindowSeconds(shortStatus)).toBe(3);
    expect(getSettleProgressScale(3, 3)).toBe(1);
    expect(getSettleProgressScale(1.5, 3)).toBe(0.5);
    expect(getSettleProgressScale(0, 3)).toBe(0);
    expect(getSettleProgressScale(5, 3)).toBe(1);
    expect(getSettleProgressScale(2, 0)).toBe(0);

    const longStatus = makeSettleStatus({ windowSeconds: 45 });
    expect(getSettleWindowSeconds(longStatus)).toBe(45);
    expect(getSettleProgressScale(9, 45)).toBeCloseTo(0.2);
  });

  it("detects 409 SETTLE_ALREADY_SENT errors and preserves code in mapHttpError", () => {
    const mapped = mapHttpError(
      409,
      "revert",
      JSON.stringify({
        error: {
          code: SETTLE_ALREADY_SENT_CODE,
          message:
            "It was already sent. The settle window has closed and this message can no longer be undone.",
        },
      })
    );
    expect(mapped).toBeInstanceOf(ApiError);
    expect(mapped.status).toBe(409);
    expect(mapped.code).toBe(SETTLE_ALREADY_SENT_CODE);
    expect(mapped.message).toBe(SETTLE_ALREADY_SENT_MESSAGE);
    expect(isSettleAlreadySentError(mapped)).toBe(true);

    expect(
      isSettleAlreadySentError(new ApiError(409, "REVERT_BLOCKED", "Can no longer be undone."))
    ).toBe(false);
    expect(isSettleAlreadySentError(new Error("boom"))).toBe(false);
  });

  it("finds eligible merged draft IDs, respects active/sent locks, and restores draft after cancelled send", () => {
    const draftId = "dr_fx_p_005_a_1";
    const proposedDraft = makeDraftPatch("p_005", "proposed", null);
    expect(findMergedDraftIds([proposedDraft])).toEqual([]);

    const mergedDraft = makeDraftPatch("p_005", "merged", draftId, "done");
    expect(findMergedDraftIds([mergedDraft])).toEqual([draftId]);
    expect(findMergedDrafts([mergedDraft])[0]?.patch.id).toBe("p_005");

    // Proposed send patch locks the draft
    const proposedSend = makeSendPatch("p_010", "proposed", draftId);
    expect(isSendPatch(proposedSend)).toBe(true);
    expect(findMergedDraftIds([mergedDraft, proposedSend])).toEqual([]);
    expect(findActiveSendPatchForDraft(draftId, [mergedDraft, proposedSend])?.id).toBe("p_010");

    // Merging send patch locks the draft
    const mergingSend = makeSendPatch("p_010", "merging", draftId);
    expect(isDraftLockedBySend(draftId, [mergedDraft, mergingSend])).toBe(true);
    expect(findMergedDraftIds([mergedDraft, mergingSend])).toEqual([]);

    // Merged scheduled send patch locks the draft
    const mergedSend = makeSendPatch("p_010", "merged", draftId);
    const scheduledMap = { p_010: [makeSettleStatus({ state: "scheduled" })] };
    expect(findMergedDraftIds([mergedDraft, mergedSend], scheduledMap)).toEqual([]);
    expect(findActiveOrSentSendPatches([mergedDraft, mergedSend], scheduledMap)).toHaveLength(1);

    // Merged sent patch permanently locks the draft
    const sentMap = { p_010: [makeSettleStatus({ state: "sent", remainingSeconds: 0 })] };
    expect(findMergedDraftIds([mergedDraft, mergedSend], sentMap)).toEqual([]);
    expect(findActiveOrSentSendPatches([mergedDraft, mergedSend], sentMap)[0]?.state).toBe("sent");

    // Reverted/cancelled send patch inside window returns draft to normal eligible state
    const revertedSend = makeSendPatch("p_010", "reverted", draftId);
    const cancelledMap = { p_010: [makeSettleStatus({ state: "cancelled", remainingSeconds: 0 })] };
    expect(findMergedDraftIds([mergedDraft, revertedSend], cancelledMap)).toEqual([draftId]);
    expect(findActiveOrSentSendPatches([mergedDraft, revertedSend], cancelledMap)).toEqual([]);
    expect(isDraftLockedBySend(draftId, [mergedDraft, revertedSend], cancelledMap)).toBe(false);

    // Reverted draft patch itself is NOT eligible
    const revertedDraft = makeDraftPatch("p_005", "reverted", draftId, "compensated");
    expect(findMergedDraftIds([revertedDraft])).toEqual([]);
  });

  it("computes merged-patch undo locks accurately across scheduled, sent, and cancelled sends", () => {
    const draftId = "dr_fx_p_005_a_1";
    const mergedDraft = makeDraftPatch("p_005", "merged", draftId, "done");

    expect(getMergedPatchUndoLock(mergedDraft, [mergedDraft])).toBeNull();

    // Unmerged proposed send patch does NOT lock the saved draft against undo
    const proposedSend = makeSendPatch("p_010", "proposed", draftId);
    expect(getMergedPatchUndoLock(mergedDraft, [mergedDraft, proposedSend])).toBeNull();

    // Scheduled send locks draft until cancelled
    const mergedSend = makeSendPatch("p_010", "merged", draftId);
    const scheduledMap = { p_010: [makeSettleStatus({ state: "scheduled" })] };
    expect(
      getMergedPatchUndoLock(mergedDraft, [mergedDraft, mergedSend], scheduledMap)
    ).toMatchObject({
      locked: true,
      reason: "scheduled",
      careLabel: "SCHEDULED SEND PENDING",
      sendPatchId: "p_010",
    });

    // Sent mail permanently locks BOTH the send patch and the draft patch
    const sentMap = { p_010: [makeSettleStatus({ state: "sent", remainingSeconds: 0 })] };
    expect(getMergedPatchUndoLock(mergedDraft, [mergedDraft, mergedSend], sentMap)).toMatchObject({
      locked: true,
      reason: "sent",
      careLabel: "SENT MAIL CANNOT BE UNDONE",
    });
    expect(getMergedPatchUndoLock(mergedSend, [mergedDraft, mergedSend], sentMap)).toMatchObject({
      locked: true,
      reason: "sent",
      careLabel: "SENT MAIL CANNOT BE UNDONE",
    });

    // Cancelled send releases the draft lock
    const revertedSend = makeSendPatch("p_010", "reverted", draftId);
    const cancelledMap = { p_010: [makeSettleStatus({ state: "cancelled", remainingSeconds: 0 })] };
    expect(
      getMergedPatchUndoLock(mergedDraft, [mergedDraft, revertedSend], cancelledMap)
    ).toBeNull();

    // Expired send counts as not sent: undo is allowed on BOTH send and draft patches
    const expiredMap = { p_010: [makeSettleStatus({ state: "expired", remainingSeconds: 0 })] };
    expect(getMergedPatchUndoLock(mergedSend, [mergedDraft, mergedSend], expiredMap)).toBeNull();
    expect(getMergedPatchUndoLock(mergedDraft, [mergedDraft, mergedSend], expiredMap)).toBeNull();
    expect(isDraftLockedBySend(draftId, [mergedDraft, mergedSend], expiredMap)).toBe(false);

    // Sending and uncertain keep undo locked with explicit reasons
    const sendingMap = { p_010: [makeSettleStatus({ state: "sending", remainingSeconds: 0 })] };
    expect(getMergedPatchUndoLock(mergedSend, [mergedDraft, mergedSend], sendingMap)).toMatchObject(
      {
        locked: true,
        reason: "sending",
        careLabel: "SENDING IN PROGRESS",
      }
    );
    expect(
      getMergedPatchUndoLock(mergedDraft, [mergedDraft, mergedSend], sendingMap)
    ).toMatchObject({
      locked: true,
      reason: "sending",
    });

    const uncertainMap = { p_010: [makeSettleStatus({ state: "uncertain", remainingSeconds: 0 })] };
    expect(
      getMergedPatchUndoLock(mergedSend, [mergedDraft, mergedSend], uncertainMap)
    ).toMatchObject({
      locked: true,
      reason: "uncertain",
      careLabel: "SEND STATUS UNCERTAIN",
    });
    expect(
      getMergedPatchUndoLock(mergedDraft, [mergedDraft, mergedSend], uncertainMap)
    ).toMatchObject({
      locked: true,
      reason: "uncertain",
    });
  });
});
