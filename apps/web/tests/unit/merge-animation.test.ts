import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import loomFixture from "@contracts/fixtures/loom.json";
import patchesReplanFixture from "@contracts/fixtures/patches-replan.json";
import patchesFixture from "@contracts/fixtures/patches.json";
import type { CalEvent, ChangeSet } from "@contracts/types";
import { PatchMergePanel } from "@/components/app/PatchMergePanel";
import { PatchWeekPreview } from "@/components/app/PatchWeekPreview";
import { StitchPlan } from "@/components/app/StitchPlan";
import {
  WAITING_SERVER_DELAY_MS,
  formatMergeErrorForDisplay,
  formatNeedsApprovalMessage,
  getMergeStepIntervalMs,
  getMergeThreadProgress,
  getUndoThreadProgress,
  stripApprovalPolicyPrefix,
} from "@/lib/merge-animation";
import type { SampledPatchPreviewResponse } from "@/lib/types";

const p1 = patchesFixture[0] as ChangeSet;
const p3 = patchesFixture[2] as ChangeSet;
const p6 = patchesReplanFixture[0] as ChangeSet;

describe("merge animation helpers and PatchMergePanel / StitchPlan rendering", () => {
  it("computes step intervals so the needle reaches the final step before the 1-second server wait message", () => {
    for (const count of [1, 2, 3, 4, 6, 10]) {
      const interval = getMergeStepIntervalMs(count);
      const totalReachMs = (count - 1) * interval;
      expect(totalReachMs).toBeLessThan(WAITING_SERVER_DELAY_MS);
    }
    expect(getMergeThreadProgress(2, 0, "stitching")).toBe(0.5);
    expect(getMergeThreadProgress(2, 1, "holding")).toBe(1);
    expect(getMergeThreadProgress(2, null, "merged")).toBe(1);
    expect(getMergeThreadProgress(2, null, "idle")).toBe(0);
  });

  it("strips internal action ids and repeated prefixes from approval-blocked messages", () => {
    expect(
      stripApprovalPolicyPrefix(
        "Needs approval: 'Project review, Prof. Mehta' is marked immovable on your calendar."
      )
    ).toBe("'Project review, Prof. Mehta' is marked immovable on your calendar");

    expect(
      formatNeedsApprovalMessage(
        1,
        "Needs approval: 'Project review, Prof. Mehta' is marked immovable on your calendar."
      )
    ).toBe(
      "Needs your OK: 'Project review, Prof. Mehta' is marked immovable on your calendar. Tick the box on step 1."
    );

    expect(
      formatMergeErrorForDisplay(
        "Approval required for step 1 (p_003_a_1): Needs approval: 'Project review, Prof. Mehta' is marked immovable on your calendar."
      )
    ).toBe(
      "Needs your OK: 'Project review, Prof. Mehta' is marked immovable on your calendar. Tick the box on step 1."
    );

    expect(
      formatMergeErrorForDisplay(
        "Approval required for step 2 (p_002_a_2): Needs approval: Sending external email requires your sign-off"
      )
    ).toBe("Needs your OK: Sending external email requires your sign-off. Tick the box on step 2.");
  });

  it("renders Merge fix, Merging... with aria-busy, >1s Waiting notice, Merged state with single aria-live, and Rejected state with recovery button", () => {
    const idleHtml = renderToStaticMarkup(
      React.createElement(PatchMergePanel, {
        patch: p1,
        nextProposedFix: null,
        mergeStatus: "idle",
        mergeOutcome: null,
        isMerging: false,
        showMergedState: false,
        waitingForServer: false,
        mergeError: null,
        mergeErrorCode: null,
        mergeRecoveryAction: null,
        remainingApprovals: 0,
        deniedCount: 0,
        onMerge: () => {},
        onRecoveryAction: () => {},
      })
    );
    expect(idleHtml).toContain("Merge fix");
    expect(idleHtml).toContain('aria-busy="false"');

    const mergingFastHtml = renderToStaticMarkup(
      React.createElement(PatchMergePanel, {
        patch: p1,
        nextProposedFix: null,
        mergeStatus: "merging",
        mergeOutcome: null,
        isMerging: true,
        showMergedState: false,
        waitingForServer: false,
        mergeError: null,
        mergeErrorCode: null,
        mergeRecoveryAction: null,
        remainingApprovals: 0,
        deniedCount: 0,
        onMerge: () => {},
        onRecoveryAction: () => {},
      })
    );
    expect(mergingFastHtml).toContain("Merging...");
    expect(mergingFastHtml).toContain('aria-busy="true"');
    expect(mergingFastHtml).toContain("disabled");
    expect(mergingFastHtml).not.toContain("Waiting for the server...");

    const mergingSlowHtml = renderToStaticMarkup(
      React.createElement(PatchMergePanel, {
        patch: p1,
        nextProposedFix: null,
        mergeStatus: "merging",
        mergeOutcome: null,
        isMerging: true,
        showMergedState: false,
        waitingForServer: true,
        mergeError: null,
        mergeErrorCode: null,
        mergeRecoveryAction: null,
        remainingApprovals: 0,
        deniedCount: 0,
        onMerge: () => {},
        onRecoveryAction: () => {},
      })
    );
    expect(mergingSlowHtml).toContain("Waiting for the server...");

    const mergedHtml = renderToStaticMarkup(
      React.createElement(PatchMergePanel, {
        patch: { ...p1, status: "merged" },
        nextProposedFix: { patch: p6, positionLabel: "Fix 1 of 4" },
        mergeStatus: "merged",
        mergeOutcome: {
          patchId: p1.id,
          status: "merged",
          scoreBefore: 43,
          scoreAfter: 67,
          snagsResolved: 2,
          nextFixId: p6.id,
          replannedCount: 4,
          message: "Merged. Your week now has 2 fewer snags. Score 43 to 67.",
        },
        isMerging: false,
        showMergedState: true,
        waitingForServer: false,
        mergeError: null,
        mergeErrorCode: null,
        mergeRecoveryAction: null,
        remainingApprovals: 0,
        deniedCount: 0,
        onMerge: () => {},
        onRecoveryAction: () => {},
      })
    );
    expect(mergedHtml).toContain('data-testid="patch-merged-state"');
    expect(mergedHtml).not.toContain('data-testid="merge-fix-button"');
    expect(mergedHtml).not.toContain(">Merge fix<");
    expect(mergedHtml.match(/aria-live="polite"/g)).toHaveLength(1);
    expect(mergedHtml).toContain("Merged. Your week now has 2 fewer snags. Score 43 to 67.");
    expect(mergedHtml).toContain('href="/app/patch/p_006"');
    expect(mergedHtml).toContain("Fix 1 of 4");

    const rejectedHtml = renderToStaticMarkup(
      React.createElement(PatchMergePanel, {
        patch: p1,
        nextProposedFix: null,
        mergeStatus: "rejected",
        mergeOutcome: null,
        isMerging: false,
        showMergedState: false,
        waitingForServer: false,
        mergeError:
          "Edited fix creates 1 new schedule problem: Design review overlaps Focus: Review Dev's PR and reply. Adjust and test again before merging.",
        mergeErrorCode: "EDIT_CONFLICT",
        mergeRecoveryAction: "test-again",
        remainingApprovals: 0,
        deniedCount: 0,
        onMerge: () => {},
        onRecoveryAction: () => {},
      })
    );
    expect(rejectedHtml).toContain('data-testid="patch-merge-error"');
    expect(rejectedHtml).toContain("Edit blocked");
    expect(rejectedHtml).toContain("Design review overlaps Focus");
    expect(rejectedHtml).toContain("Review and test edits");
    expect(rejectedHtml).toContain("Merge fix");

    const stitchMergedHtml = renderToStaticMarkup(
      React.createElement(StitchPlan, {
        patch: { ...p1, status: "merged" },
        approvedActionIds: [],
        mergeVisualPhase: "merged",
        reducedMotion: false,
        onToggleActionApproval: () => {},
      })
    );
    expect(stitchMergedHtml).toContain('data-stitch-healed="true"');
    expect(stitchMergedHtml).not.toContain('data-testid="edit-action-btn-');
  });

  it("renders PatchMergePanel approval-disabled state and single-sentence blocked message without repeated prefixes", () => {
    const blockedMsg = formatNeedsApprovalMessage(
      1,
      "Needs approval: 'Project review, Prof. Mehta' is marked immovable on your calendar."
    );

    const pendingApprovalHtml = renderToStaticMarkup(
      React.createElement(PatchMergePanel, {
        patch: p3,
        nextProposedFix: null,
        mergeStatus: "idle",
        mergeOutcome: null,
        isMerging: false,
        showMergedState: false,
        waitingForServer: false,
        mergeError: null,
        mergeErrorCode: null,
        mergeRecoveryAction: null,
        approvalBlockedMessage: blockedMsg,
        remainingApprovals: 1,
        deniedCount: 0,
        onMerge: () => {},
        onRecoveryAction: () => {},
      })
    );

    expect(pendingApprovalHtml).toContain('aria-disabled="true"');
    expect(pendingApprovalHtml).toContain('data-testid="merge-approval-needed-reason"');
    expect(pendingApprovalHtml).toContain("1 approval still needed");
    expect(pendingApprovalHtml).toContain('data-testid="patch-merge-error"');
    expect(pendingApprovalHtml).toContain("Needs your OK:");
    expect(pendingApprovalHtml).toContain(
      "&#x27;Project review, Prof. Mehta&#x27; is marked immovable on your calendar. Tick the box on step 1."
    );
    expect(pendingApprovalHtml).not.toContain("Approval required");
    expect(pendingApprovalHtml).not.toContain("Needs approval:");
    expect(pendingApprovalHtml.match(/Needs your OK:/g)?.length).toBe(1);
    expect(pendingApprovalHtml).toContain('data-testid="merge-recovery-approve"');
  });

  it("renders PatchWeekPreview for merged patches with After week or Week Loom fallback and never says applied or rolled back", () => {
    const mergedPatch: ChangeSet = { ...p1, status: "merged" };
    const samplePreview: SampledPatchPreviewResponse = {
      patchId: p1.id,
      now: loomFixture.now,
      graphVersion: 1,
      assumesIndependentWorld: true,
      priorProposedPatchIds: [],
      before: {
        days: loomFixture.days,
        events: (loomFixture.events as CalEvent[]).slice(0, 4),
        score: 43,
        violations: [],
      },
      after: {
        days: loomFixture.days,
        events: (loomFixture.events as CalEvent[]).slice(0, 4),
        score: 67,
        violations: [],
      },
      verification: p1.verification,
      diff: {
        addedEventIds: [],
        movedEventIds: [],
        removedEventIds: [],
        draftCountAdded: 0,
      },
      isSample: true,
    };

    const withPreviewHtml = renderToStaticMarkup(
      React.createElement(PatchWeekPreview, {
        patch: mergedPatch,
        patches: [mergedPatch],
        preview: samplePreview,
        loading: false,
        error: null,
        onRetry: () => {},
      })
    );
    expect(withPreviewHtml).toContain('data-testid="merged-preview-summary"');
    expect(withPreviewHtml).toContain("This fix was merged.");
    expect(withPreviewHtml).toContain("After this fix");
    expect(withPreviewHtml).toContain("Score 67");
    expect(withPreviewHtml).not.toContain('data-testid="preview-toggle-before"');
    expect(withPreviewHtml).not.toContain('data-testid="preview-toggle-after"');
    expect(withPreviewHtml).not.toContain("applied or rolled back");
    expect(withPreviewHtml).not.toContain('aria-live="polite"');

    const withoutPreviewHtml = renderToStaticMarkup(
      React.createElement(PatchWeekPreview, {
        patch: mergedPatch,
        patches: [mergedPatch],
        preview: null,
        loading: false,
        error: null,
        onRetry: () => {},
      })
    );
    expect(withoutPreviewHtml).toContain("This fix was merged.");
    expect(withoutPreviewHtml).toContain('data-testid="merged-preview-loom-link"');
    expect(withoutPreviewHtml).toContain('href="/app"');
    expect(withoutPreviewHtml).toContain("View your updated week on Week Loom");
    expect(withoutPreviewHtml).not.toContain("applied or rolled back");
  });

  it("renders reverse seam-ripper undo progress, waiting state, revert errors, and sent-mail locks", () => {
    expect(getUndoThreadProgress(2, 1, "unpicking")).toBe(0.5);
    expect(getUndoThreadProgress(2, 0, "holding")).toBe(0);
    expect(getUndoThreadProgress(2, 0, "unpicked")).toBe(0);
    expect(getUndoThreadProgress(2, null, "reverted")).toBe(0);
    expect(getUndoThreadProgress(2, null, "idle")).toBe(1);

    const mergedPatch: ChangeSet = { ...p1, status: "merged" };
    const unpickingHtml = renderToStaticMarkup(
      React.createElement(StitchPlan, {
        patch: mergedPatch,
        approvedActionIds: [],
        undoVisualPhase: "unpicking",
        activeUnpickStepIndex: 1,
        onToggleActionApproval: () => {},
      })
    );
    expect(unpickingHtml).toContain('data-stitch-phase="unpicking"');
    expect(unpickingHtml).toContain('data-testid="undo-seam-ripper-tool"');
    expect(unpickingHtml).toContain('data-ripper-step="1"');

    const revertWaitingHtml = renderToStaticMarkup(
      React.createElement(PatchMergePanel, {
        patch: mergedPatch,
        nextProposedFix: null,
        mergeStatus: "merged",
        mergeOutcome: null,
        isMerging: false,
        showMergedState: true,
        waitingForServer: false,
        isReverting: true,
        undoWaitingForServer: true,
        mergeError: null,
        mergeErrorCode: null,
        mergeRecoveryAction: null,
        remainingApprovals: 0,
        deniedCount: 0,
        onMerge: () => {},
        onRevert: () => {},
        onRecoveryAction: () => {},
      })
    );
    expect(revertWaitingHtml).toContain('data-testid="undo-seam-ripper-button"');
    expect(revertWaitingHtml).toContain("Undoing...");
    expect(revertWaitingHtml).toContain('data-testid="undo-waiting-server"');
    expect(revertWaitingHtml).toContain("Waiting for the server...");

    const revertErrorHtml = renderToStaticMarkup(
      React.createElement(PatchMergePanel, {
        patch: mergedPatch,
        nextProposedFix: null,
        mergeStatus: "merged",
        mergeOutcome: null,
        isMerging: false,
        showMergedState: true,
        waitingForServer: false,
        revertError: "Could not undo right now.",
        mergeError: null,
        mergeErrorCode: null,
        mergeRecoveryAction: null,
        remainingApprovals: 0,
        deniedCount: 0,
        onMerge: () => {},
        onRevert: () => {},
        onRefreshPatch: () => {},
        onRecoveryAction: () => {},
      })
    );
    expect(revertErrorHtml).toContain('data-testid="patch-revert-error"');
    expect(revertErrorHtml).toContain("Could not undo right now.");
    expect(revertErrorHtml).toContain('data-testid="revert-recovery-refresh"');

    const sentPatch: ChangeSet = {
      id: "p_010",
      title: "Send reply to Neha",
      summary: "Schedules reply send",
      violationIds: [],
      actions: [
        {
          id: "p_010_a_1",
          seq: 1,
          tool: "mail_schedule_send",
          args: { draft_id: "dr_fx_p_005_a_1", delay_seconds: 20 },
          risk: "irreversible",
          rationale: "Schedules reply send",
          compensation: { tool: "mail_cancel_send", args: { send_id: "s_001" } },
          policy: { decision: "ask", reason: "Needs approval." },
          status: "done",
        },
      ],
      verification: { resolves: [], introduces: [], scoreBefore: 100, scoreAfter: 100 },
      graphVersion: 2,
      status: "merged",
    };
    const sentPanelHtml = renderToStaticMarkup(
      React.createElement(PatchMergePanel, {
        patch: sentPatch,
        allPatches: [sentPatch],
        nextProposedFix: null,
        mergeStatus: "merged",
        mergeOutcome: null,
        isMerging: false,
        showMergedState: true,
        waitingForServer: false,
        mergeError: null,
        mergeErrorCode: null,
        mergeRecoveryAction: null,
        remainingApprovals: 0,
        deniedCount: 0,
        settleByPatchId: {
          p_010: [
            {
              sendId: "s_001",
              draftId: "dr_fx_p_005_a_1",
              state: "sent",
              scheduledAt: "2026-12-05T14:00:00+00:00",
              dueAt: "2026-12-05T14:00:20+00:00",
              serverNow: "2026-12-05T14:00:25+00:00",
              remainingSeconds: 0,
              windowSeconds: 20,
              simulated: true,
            },
          ],
        },
        onMerge: () => {},
        onRecoveryAction: () => {},
      })
    );
    expect(sentPanelHtml).toContain("SENT MAIL CANNOT BE UNDONE");
    expect(sentPanelHtml).toContain('data-testid="sent-mail-recovery"');
    expect(sentPanelHtml).toContain('data-testid="undo-seam-ripper-button"');
    expect(sentPanelHtml).toContain('aria-disabled="true"');
    expect(sentPanelHtml).not.toContain('data-testid="settle-cancel-button"');
  });
});
