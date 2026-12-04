import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import patchesReplanFixture from "@contracts/fixtures/patches-replan.json";
import patchesFixture from "@contracts/fixtures/patches.json";
import type { ChangeSet } from "@contracts/types";
import { PatchMergePanel } from "@/components/app/PatchMergePanel";
import { StitchPlan } from "@/components/app/StitchPlan";
import {
  WAITING_SERVER_DELAY_MS,
  formatMergeErrorForDisplay,
  getMergeStepIntervalMs,
  getMergeThreadProgress,
} from "@/lib/merge-animation";

const p1 = patchesFixture[0] as ChangeSet;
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

  it("strips internal action ids from merge rejection messages", () => {
    expect(
      formatMergeErrorForDisplay(
        "Approval required for step 1 (p_003_a_1): Needs approval: 'Project review, Prof. Mehta' is marked immovable on your calendar."
      )
    ).toBe(
      "Approval required for step 1: Needs approval: 'Project review, Prof. Mehta' is marked immovable on your calendar."
    );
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
});
