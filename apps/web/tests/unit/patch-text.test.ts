import { describe, expect, it } from "vitest";
import loomFixture from "@contracts/fixtures/loom.json";
import patchMergeFixture from "@contracts/fixtures/patch-merge.json";
import patchesFixture from "@contracts/fixtures/patches.json";
import violationsFixture from "@contracts/fixtures/violations.json";
import type { ChangeSet, LoomResponse, PatchAction, Violation } from "@contracts/types";
import {
  describeAction,
  describePatchPlanPosition,
  describePolicy,
  describeRisk,
  formatFixNumberList,
  orderPatchActions,
  orderPatches,
  orderPatchesInPlanOrder,
  patchForViolation,
  summarisePatch,
} from "@/lib/patch-text";

const fixturePatches = patchesFixture as ChangeSet[];
const fixtureLoom = loomFixture as LoomResponse;
const fixtureViolations = violationsFixture as Violation[];
const mergedActions = (patchMergeFixture as { actions: PatchAction[] }).actions;

describe("patch-text pure descriptions, summaries, and ordering", () => {
  it("translates every action in patches.json and patch-merge.json into plain text without internal tokens", () => {
    const context = { events: fixtureLoom.events };
    const allActions = [...fixturePatches.flatMap((p) => p.actions), ...mergedActions];

    for (const action of allActions) {
      const described = describeAction(action, context);
      expect(described.summary.length).toBeGreaterThan(0);
      expect(described.summary).not.toMatch(/calendar_|mail_|\$result|\{|p_neha|e\d{2}|f_scan_/);
      expect(described.summary).not.toMatch(/\bto\b.*\bto\b/);

      for (const field of described.untrustedFields) {
        expect(field.trust).toBe("untrusted");
        expect(field.text.length).toBeGreaterThan(0);
      }
    }

    // Specific real-fixture spot checks in DISPLAY_TZ
    const p1a1 = describeAction(fixturePatches[0]!.actions[0]!, context);
    expect(p1a1.summary).toBe("Add a 1-hour work block, Wed 2 Dec, 17:00–18:00");
    expect(p1a1.untrustedTitle).toEqual({
      label: "Title",
      text: "Focus: Review Dev's PR and reply",
      trust: "untrusted",
    });

    const p1a2 = describeAction(fixturePatches[0]!.actions[1]!, context);
    expect(p1a2.summary).toBe("Add a 3-hour work block, Thu 3 Dec, 15:00–18:00");

    // Move with old time present in loom snapshot vs missing from loom snapshot
    const moveE03WithLoom = describeAction(fixturePatches[1]!.actions[0]!, context);
    expect(moveE03WithLoom.summary).toBe(
      'Move "Coffee with mentor" from Wed 2 Dec, 11:15–12:00 to Wed 2 Dec, 11:45–12:30'
    );
    expect(moveE03WithLoom.untrustedTitle).toEqual({
      label: "Event",
      text: "Coffee with mentor",
      trust: "untrusted",
    });

    const moveE03WithoutLoom = describeAction(fixturePatches[1]!.actions[0]!, { events: [] });
    expect(moveE03WithoutLoom.summary).toBe("Move event to Wed 2 Dec, 11:45–12:30");

    // Cross-day move (Fri -> Thu)
    const moveE07 = describeAction(fixturePatches[2]!.actions[0]!, context);
    expect(moveE07.summary).toBe(
      'Move "Project review, Prof. Mehta" from Fri 4 Dec, 11:00–12:00 to Thu 3 Dec, 11:00–12:00'
    );

    // Reminder in p_004
    const reminderAction = describeAction(fixturePatches[3]!.actions[0]!, context);
    expect(reminderAction.summary).toBe("Set a reminder for Wed 2 Dec 09:00");

    // 90-minute block in p_004
    const runwayAction = describeAction(fixturePatches[3]!.actions[1]!, context);
    expect(runwayAction.summary).toBe("Add a 90-minute work block, Fri 4 Dec, 18:30–20:00");

    // Draft reply without people table falls back to "a trusted contact" and flags subject/body untrusted
    const draftAction = describeAction(fixturePatches[4]!.actions[0]!, context);
    expect(draftAction.summary).toBe("Draft a reply to a trusted contact (nothing is sent)");
    expect(draftAction.untrustedSubject).toMatchObject({
      label: "Subject",
      trust: "untrusted",
    });
    expect(draftAction.untrustedBody).toMatchObject({
      label: "Draft text. Nothing is sent.",
      trust: "untrusted",
    });

    // Draft reply uses display name when provided via peopleById
    const draftNamed = describeAction(fixturePatches[4]!.actions[0]!, {
      peopleById: { p_neha: "Neha Sharma" },
    });
    expect(draftNamed.summary).toBe("Draft a reply to Neha Sharma (nothing is sent)");
  });

  it("handles every allowlist tool plus null, missing, and invalid args cleanly in DISPLAY_TZ", () => {
    expect(
      describeAction({
        tool: "calendar_delete_event",
        args: { event_id: "$result.event_id" },
      }).summary
    ).toBe("Remove a calendar event or reminder");

    expect(
      describeAction(
        { tool: "calendar_delete_event", args: { event_id: "e03" } },
        { events: fixtureLoom.events }
      ).summary
    ).toBe("Remove event scheduled for Wed 2 Dec, 11:15–12:00");

    expect(
      describeAction({
        tool: "mail_schedule_send",
        args: { draft_id: "d_1", delay_seconds: 20 },
      }).summary
    ).toBe("Queue an email draft to send after a 20-second wait");

    expect(
      describeAction(
        {
          tool: "mail_schedule_send",
          args: { draft_id: "d_1", delay_seconds: 20 },
        },
        { draftRecipientByDraftId: { d_1: "Neha Sharma" } }
      ).summary
    ).toBe("Queue an email draft to Neha Sharma to send after a 20-second wait");

    expect(
      describeAction({
        tool: "mail_delete_draft",
        args: { draft_id: "$result.draft_id" },
      }).summary
    ).toBe("Delete an unsent email draft");

    expect(
      describeAction({
        tool: "mail_cancel_send",
        args: { send_id: "s_1" },
      }).summary
    ).toBe("Cancel a scheduled email before it sends");

    // UTC timestamp formats cleanly in DISPLAY_TZ (2026-12-03T18:30:00Z == Fri 4 Dec 00:00 Asia/Kolkata)
    expect(
      describeAction({
        tool: "calendar_create_reminder",
        args: { title: "Late cutoff", at: "2026-12-03T18:30:00Z" },
      }).summary
    ).toBe("Set a reminder for Fri 4 Dec 00:00");

    const edgeCases: Array<Pick<PatchAction, "tool" | "args">> = [
      { tool: "calendar_create_event", args: { title: null, start: null, end: "bad", kind: null } },
      { tool: "calendar_move_event", args: { event_id: null, start: "", end: null } },
      { tool: "calendar_create_reminder", args: { title: "", at: null } },
      { tool: "mail_create_draft", args: { to_person_id: null, subject: null, body: null } },
      { tool: "mail_schedule_send", args: {} },
      { tool: "unknown_tool", args: { raw: "{bad}" } },
    ];
    for (const item of edgeCases) {
      const desc = describeAction(item, {});
      expect(desc.summary).not.toMatch(/calendar_|mail_|\$result|\{|undefined|null|NaN|Invalid/);
    }
  });

  it("describes risks and policy decisions with icon names and server denial reasons", () => {
    expect(describeRisk("draft")).toMatchObject({ label: "Draft only", icon: "draft-note" });
    expect(describeRisk("reversible")).toMatchObject({
      label: "Reversible",
      icon: "undo-stitch",
    });
    expect(describeRisk("irreversible")).toMatchObject({
      label: "Irreversible after settle",
      icon: "settle-clock",
      description: "Cannot be undone after the 20-second window.",
    });

    expect(describePolicy({ decision: "allow", reason: "Reversible write." })).toEqual({
      decision: "allow",
      label: "Allowed",
      icon: "check-stitch",
      reason: "Reversible write.",
    });
    expect(
      describePolicy({
        decision: "ask",
        reason: "Needs approval: 'Project review, Prof. Mehta' is marked immovable.",
      })
    ).toEqual({
      decision: "ask",
      label: "Needs your OK",
      icon: "question-knot",
      reason: "Needs approval: 'Project review, Prof. Mehta' is marked immovable.",
    });
    expect(
      describePolicy({
        decision: "deny",
        reason: "Denied: recipient audit@evil-mail.example is not a trusted contact.",
      })
    ).toEqual({
      decision: "deny",
      label: "Denied",
      icon: "snag-knot",
      reason: "Denied: recipient audit@evil-mail.example is not a trusted contact.",
    });
  });

  it("summarises patches, maps every violation to its patch, and orders patches & actions stably", () => {
    expect(summarisePatch(fixturePatches[0]!)).toEqual({
      patchId: "p_001",
      actionCount: 2,
      riskCounts: { read: 0, draft: 0, reversible: 2, irreversible: 0 },
      approvalNeededCount: 0,
      deniedCount: 0,
      allowedCount: 2,
      hasIrreversible: false,
      scoreBefore: 43,
      scoreAfter: 67,
      scoreGain: 24,
      resolvedViolationIds: ["v_002", "v_003"],
      introducedViolationIds: [],
    });

    expect(summarisePatch(fixturePatches[2]!)).toMatchObject({
      patchId: "p_003",
      actionCount: 1,
      approvalNeededCount: 1,
      deniedCount: 0,
      scoreBefore: 85,
      scoreAfter: 91,
      scoreGain: 6,
      resolvedViolationIds: ["v_005"],
    });

    expect(summarisePatch(fixturePatches[4]!)).toMatchObject({
      patchId: "p_005",
      riskCounts: { read: 0, draft: 1, reversible: 0, irreversible: 0 },
      approvalNeededCount: 0,
      scoreBefore: 97,
      scoreAfter: 100,
      scoreGain: 3,
    });

    // patchForViolation covers every fixture violation v_001..v_008
    const expectedCoverage: Record<string, string> = {
      v_001: "p_002",
      v_002: "p_001",
      v_003: "p_001",
      v_004: "p_002",
      v_005: "p_003",
      v_006: "p_004",
      v_007: "p_004",
      v_008: "p_005",
    };
    for (const violation of fixtureViolations) {
      expect(patchForViolation(fixturePatches, violation.id)?.id).toBe(
        expectedCoverage[violation.id]
      );
    }
    expect(patchForViolation(fixturePatches, "v_missing")).toBeUndefined();

    // Order patches by highest severity resolved -> score gain -> id
    const reversed = [...fixturePatches].reverse();
    expect(orderPatches(reversed, fixtureViolations).map((p) => p.id)).toEqual([
      "p_001",
      "p_002",
      "p_003",
      "p_004",
      "p_005",
    ]);

    // Tie-breakers with single-arg call and explicit score-gain ties
    const tied = [
      {
        ...fixturePatches[3]!,
        id: "p_z",
        verification: { resolves: [], introduces: [], scoreBefore: 10, scoreAfter: 16 },
      },
      {
        ...fixturePatches[3]!,
        id: "p_a",
        verification: { resolves: [], introduces: [], scoreBefore: 10, scoreAfter: 16 },
      },
      {
        ...fixturePatches[0]!,
        id: "p_high_gain",
        verification: { resolves: [], introduces: [], scoreBefore: 10, scoreAfter: 30 },
      },
    ];
    expect(orderPatches(tied).map((p) => p.id)).toEqual(["p_high_gain", "p_a", "p_z"]);

    // Action ordering respects seq
    const reversedActions = [...fixturePatches[0]!.actions].reverse();
    expect(orderPatchActions(reversedActions).map((a) => a.seq)).toEqual([1, 2]);

    // Summary counts for irreversible and denied actions
    const mixedSummary = summarisePatch({
      ...fixturePatches[0]!,
      id: "p_mixed",
      actions: [
        {
          id: "a_send",
          seq: 1,
          tool: "mail_schedule_send",
          args: { draft_id: "d_1", delay_seconds: 20 },
          risk: "irreversible",
          rationale: "Schedules reply.",
          compensation: { tool: "mail_cancel_send", args: { send_id: "$result.send_id" } },
          policy: { decision: "ask", reason: "Irreversible send requires approval." },
          status: "pending",
        },
        {
          id: "a_deny",
          seq: 2,
          tool: "mail_create_draft",
          args: { to_person_id: "audit@evil-mail.example", subject: "x", body: "y" },
          risk: "draft",
          rationale: "Blocked test.",
          compensation: null,
          policy: {
            decision: "deny",
            reason: "Denied: recipient audit@evil-mail.example is not a trusted contact.",
          },
          status: "pending",
        },
      ],
    });
    expect(mixedSummary).toMatchObject({
      patchId: "p_mixed",
      actionCount: 2,
      riskCounts: { read: 0, draft: 1, reversible: 0, irreversible: 1 },
      approvalNeededCount: 1,
      deniedCount: 1,
      allowedCount: 0,
      hasIrreversible: true,
    });
  });

  it("orders patches by plan sequence and describes cumulative verification positions honestly", () => {
    const shuffled = [
      fixturePatches[4]!,
      fixturePatches[2]!,
      fixturePatches[0]!,
      fixturePatches[3]!,
      fixturePatches[1]!,
    ];
    expect(orderPatchesInPlanOrder(shuffled).map((p) => p.id)).toEqual([
      "p_001",
      "p_002",
      "p_003",
      "p_004",
      "p_005",
    ]);

    expect(formatFixNumberList([])).toBeNull();
    expect(formatFixNumberList([1])).toBe("fix 1");
    expect(formatFixNumberList([1, 2])).toBe("fixes 1 and 2");
    expect(formatFixNumberList([1, 2, 3])).toBe("fixes 1, 2 and 3");

    expect(describePatchPlanPosition(fixturePatches[0]!, shuffled)).toMatchObject({
      position: 1,
      total: 5,
      positionLabel: "Fix 1 of 5",
      priorNumbers: [],
      priorListText: null,
      verificationSentence:
        "Fix 1 of 5. Tested on a copy of your week: fixes 2, creates 0 new problems. Score 43 to 67.",
    });

    expect(describePatchPlanPosition(fixturePatches[1]!, shuffled)).toMatchObject({
      position: 2,
      total: 5,
      positionLabel: "Fix 2 of 5",
      priorNumbers: [1],
      priorListText: "fix 1",
      verificationSentence:
        "Fix 2 of 5. Tested on a copy of your week after fix 1: fixes 2, creates 0 new problems. Score 67 to 85.",
    });

    expect(describePatchPlanPosition(fixturePatches[2]!, shuffled)).toMatchObject({
      position: 3,
      total: 5,
      positionLabel: "Fix 3 of 5",
      priorNumbers: [1, 2],
      priorListText: "fixes 1 and 2",
      verificationSentence:
        "Fix 3 of 5. Tested on a copy of your week after fixes 1 and 2: fixes 1, creates 0 new problems. Score 85 to 91.",
    });

    expect(describePatchPlanPosition(fixturePatches[3]!, shuffled)).toMatchObject({
      position: 4,
      total: 5,
      positionLabel: "Fix 4 of 5",
      priorNumbers: [1, 2, 3],
      priorListText: "fixes 1, 2 and 3",
      verificationSentence:
        "Fix 4 of 5. Tested on a copy of your week after fixes 1, 2 and 3: fixes 2, creates 0 new problems. Score 91 to 97.",
    });

    expect(describePatchPlanPosition(fixturePatches[4]!, shuffled)).toMatchObject({
      position: 5,
      total: 5,
      positionLabel: "Fix 5 of 5",
      priorNumbers: [1, 2, 3, 4],
      priorListText: "fixes 1, 2, 3 and 4",
      verificationSentence:
        "Fix 5 of 5. Tested on a copy of your week after fixes 1, 2, 3 and 4: fixes 1, creates 0 new problems. Score 97 to 100.",
    });
  });
});
