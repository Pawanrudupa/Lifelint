import { describe, expect, it } from "vitest";
import patchEditDraftDeniedFixture from "@contracts/fixtures/patch-edit-draft-denied.json";
import patchEditWorkblockOverlapFixture from "@contracts/fixtures/patch-edit-workblock-overlap.json";
import patchEditWorkblockFixture from "@contracts/fixtures/patch-edit-workblock.json";
import patchesFixture from "@contracts/fixtures/patches.json";
import type { ChangeSet, PatchAction, PatchPreviewResponse } from "@contracts/types";
import { ApiError, FixtureClient } from "@/lib/api";
import {
  BODY_MAX_LENGTH,
  FIFTEEN_MINUTE_TIMES,
  SUBJECT_MAX_LENGTH,
  TITLE_MAX_LENGTH,
  applyEditsToAction,
  combineDateTimeInDisplayTz,
  describeActionEditDiff,
  extractActionFormState,
  formatEditTestOutcome,
  isActionEditable,
  splitIsoInDisplayTz,
  validateActionEditForm,
} from "@/lib/patch-edits";

const fixturePatches = patchesFixture as ChangeSet[];
const p1WorkBlock = fixturePatches[0]!.actions[0]!;
const p3Move = fixturePatches[2]!.actions[0]!;
const p4Reminder = fixturePatches[3]!.actions[0]!;
const p5Draft = fixturePatches[4]!.actions[0]!;

describe("patch-edits pure validation, timezone formatting, and diff helpers", () => {
  it("formats and combines dates/times in DISPLAY_TZ (+05:30) cleanly regardless of process TZ", () => {
    expect(FIFTEEN_MINUTE_TIMES).toHaveLength(96);
    expect(FIFTEEN_MINUTE_TIMES[0]).toBe("00:00");
    expect(FIFTEEN_MINUTE_TIMES[95]).toBe("23:45");

    expect(splitIsoInDisplayTz("2026-12-02T17:00:00+05:30")).toEqual({
      date: "2026-12-02",
      time: "17:00",
    });
    // UTC timestamp equivalent to Thu 3 Dec 00:00 IST
    expect(splitIsoInDisplayTz("2026-12-02T18:30:00Z")).toEqual({
      date: "2026-12-03",
      time: "00:00",
    });

    expect(combineDateTimeInDisplayTz("2026-12-02", "18:00")).toBe("2026-12-02T18:00:00+05:30");
    expect(combineDateTimeInDisplayTz("2026-02-30", "10:00")).toBeNull();
    expect(combineDateTimeInDisplayTz("bad", "10:00")).toBeNull();
  });

  it("identifies editable vs non-editable tools", () => {
    expect(isActionEditable("calendar_create_event")).toBe(true);
    expect(isActionEditable("calendar_move_event")).toBe(true);
    expect(isActionEditable("calendar_create_reminder")).toBe(true);
    expect(isActionEditable("mail_create_draft")).toBe(true);
    expect(isActionEditable("calendar_delete_event")).toBe(false);
    expect(isActionEditable("mail_schedule_send")).toBe(false);
    expect(isActionEditable("mail_delete_draft")).toBe(false);
    expect(isActionEditable("mail_cancel_send")).toBe(false);
  });

  it("validates calendar_create_event fields with plain inline errors and minimal diff", () => {
    const initial = extractActionFormState(p1WorkBlock);
    expect(initial).toMatchObject({
      title: "Focus: Review Dev's PR and reply",
      date: "2026-12-02",
      startTime: "17:00",
      endTime: "18:00",
    });

    // End before or equal start
    const badOrder = validateActionEditForm(p1WorkBlock, {
      ...initial,
      startTime: "18:00",
      endTime: "17:00",
    });
    expect(badOrder.valid).toBe(false);
    expect(badOrder.errors.endTime).toBe("End must be after the start.");

    // Duration > 480 min (09:00 to 18:00 = 540 min)
    const tooLong = validateActionEditForm(p1WorkBlock, {
      ...initial,
      startTime: "09:00",
      endTime: "18:00",
    });
    expect(tooLong.valid).toBe(false);
    expect(tooLong.errors.endTime).toContain("8 hours");

    // 5-minute step rejection
    const badStep = validateActionEditForm(p1WorkBlock, {
      ...initial,
      startTime: "17:05",
      endTime: "18:05",
    });
    expect(badStep.valid).toBe(false);
    expect(badStep.errors.startTime).toContain("15-minute steps");

    // Empty / huge / control chars title
    expect(
      validateActionEditForm(p1WorkBlock, { ...initial, title: "   " }).errors.title
    ).toBeTruthy();
    expect(
      validateActionEditForm(p1WorkBlock, {
        ...initial,
        title: "A".repeat(TITLE_MAX_LENGTH + 1),
      }).errors.title
    ).toBeTruthy();
    expect(
      validateActionEditForm(p1WorkBlock, { ...initial, title: "Line1\nLine2" }).errors.title
    ).toContain("control characters");

    // Valid reschedule sends only modified keys
    const validRes = validateActionEditForm(p1WorkBlock, {
      ...initial,
      startTime: "18:00",
      endTime: "19:00",
    });
    expect(validRes.valid).toBe(true);
    expect(validRes.edits).toEqual({
      start: "2026-12-02T18:00:00+05:30",
      end: "2026-12-02T19:00:00+05:30",
    });
  });

  it("validates calendar_move_event preserving duration and rejecting midnight overflow", () => {
    const initial = extractActionFormState(p3Move);
    expect(initial.date).toBe("2026-12-03");
    expect(initial.startTime).toBe("11:00");

    const overflow = validateActionEditForm(p3Move, { ...initial, startTime: "23:30" });
    expect(overflow.valid).toBe(false);
    expect(overflow.errors.startTime).toContain("same day");

    const validMove = validateActionEditForm(p3Move, { ...initial, startTime: "12:00" });
    expect(validMove.valid).toBe(true);
    expect(validMove.edits).toEqual({ start: "2026-12-03T12:00:00+05:30" });
    expect(validMove.computedMoveEndIso).toBe("2026-12-03T13:00:00+05:30");

    const applied = applyEditsToAction(p3Move, validMove.edits);
    expect(applied.args.start).toBe("2026-12-03T12:00:00+05:30");
    expect(applied.args.end).toBe("2026-12-03T13:00:00+05:30");
  });

  it("validates calendar_create_reminder and mail_create_draft limits", () => {
    const remInit = extractActionFormState(p4Reminder);
    const validRem = validateActionEditForm(p4Reminder, { ...remInit, startTime: "10:30" });
    expect(validRem.valid).toBe(true);
    expect(validRem.edits).toEqual({ at: "2026-12-02T10:30:00+05:30" });

    const draftInit = extractActionFormState(p5Draft);
    expect(
      validateActionEditForm(p5Draft, {
        ...draftInit,
        subject: "S".repeat(SUBJECT_MAX_LENGTH + 1),
      }).errors.subject
    ).toBeTruthy();
    expect(
      validateActionEditForm(p5Draft, { ...draftInit, body: "B".repeat(BODY_MAX_LENGTH + 1) })
        .errors.body
    ).toBeTruthy();
    expect(
      validateActionEditForm(p5Draft, { ...draftInit, body: "Hi\u0000Neha" }).errors.body
    ).toContain("control characters");

    // Multi-line email body is allowed
    const validDraft = validateActionEditForm(p5Draft, {
      ...draftInit,
      body: "Hi Neha,\n\nSharing notes.\n\nBest,\nMeera",
    });
    expect(validDraft.valid).toBe(true);
  });

  it("formats edit diffs and server test outcomes cleanly from captured fixtures", () => {
    const diff = describeActionEditDiff(p1WorkBlock, {
      start: "2026-12-02T18:00:00+05:30",
      end: "2026-12-02T19:00:00+05:30",
    });
    expect(diff).toBe("Changed from Add a 1-hour work block, Wed 2 Dec, 17:00–18:00");

    expect(
      formatEditTestOutcome(
        patchEditWorkblockFixture as unknown as PatchPreviewResponse,
        "p_001_a_1"
      )
    ).toEqual({
      kind: "valid",
      canApply: true,
      headline: "Tested: fixes 2, creates 0 new problems. Score 43 to 67",
    });

    expect(
      formatEditTestOutcome(
        patchEditWorkblockOverlapFixture as unknown as PatchPreviewResponse,
        "p_001_a_1"
      )
    ).toEqual({
      kind: "introduces",
      canApply: false,
      count: 1,
      descriptions: ["Design review overlaps Focus: Review Dev's PR and reply"],
      headline:
        "This change creates 1 new problem: Design review overlaps Focus: Review Dev's PR and reply",
    });

    expect(
      formatEditTestOutcome(
        patchEditDraftDeniedFixture as unknown as PatchPreviewResponse,
        "p_005_a_1"
      )
    ).toEqual({
      kind: "denied",
      canApply: false,
      headline: "Denied: mail content contains an external URL, which could smuggle data.",
    });
  });

  it("FixtureClient.previewPatchEdits returns captured data only for exact inputs and plain errors otherwise", async () => {
    const client = new FixtureClient({ latencyMs: 0, initialScanned: true });
    const exact = await client.previewPatchEdits("p_001", {
      edits: {
        p_001_a_1: {
          end: "2026-12-02T19:00:00+05:30",
          start: "2026-12-02T18:00:00+05:30",
        },
      },
    });
    expect(exact.isSample).toBe(true);
    expect(exact.verification.scoreAfter).toBe(67);

    await expect(
      client.previewPatchEdits("p_001", {
        edits: {
          p_001_a_1: {
            start: "2026-12-02T20:00:00+05:30",
            end: "2026-12-02T21:00:00+05:30",
          },
        },
      })
    ).rejects.toThrowError(ApiError);

    // Non-editable action smoke test ensures runtime guard
    const uneditable: PatchAction = {
      id: "x",
      seq: 1,
      tool: "mail_schedule_send",
      args: {},
      risk: "irreversible",
      rationale: "send",
      compensation: null,
      policy: { decision: "ask", reason: "confirm" },
      status: "pending",
    };
    expect(isActionEditable(uneditable.tool)).toBe(false);
  });
});
