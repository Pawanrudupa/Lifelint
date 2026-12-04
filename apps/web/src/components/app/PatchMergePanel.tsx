"use client";

import React from "react";
import Link from "next/link";
import type { ChangeSet } from "@contracts/types";
import { CareLabel } from "@/components/CareLabel";
import { SnagKnotMark } from "@/components/RisoIllustrations";
import { Button } from "@/components/ui/Button";
import type { MergeRecoveryAction } from "@/lib/api";
import { formatMergeErrorForDisplay } from "@/lib/merge-animation";
import type { MergeOutcomeSummary, MergeStatus } from "@/store/loomStore";

export interface PatchMergePanelProps {
  patch: ChangeSet;
  nextProposedFix: { patch: ChangeSet; positionLabel: string } | null;
  mergeStatus: MergeStatus;
  mergeOutcome: MergeOutcomeSummary | null;
  isMerging: boolean;
  showMergedState: boolean;
  waitingForServer: boolean;
  mergeError: string | null;
  mergeErrorCode: string | null;
  mergeRecoveryAction: MergeRecoveryAction | null;
  remainingApprovals: number;
  deniedCount: number;
  onMerge: () => void;
  onRecoveryAction: (action: MergeRecoveryAction) => void;
}

function rejectionHeadingLabel(code: string | null): string {
  switch (code) {
    case "APPROVAL_REQUIRED":
      return "Needs your OK";
    case "EDIT_CONFLICT":
    case "VALIDATION_ERROR":
      return "Edit blocked";
    case "STALE_PATCH":
      return "Plan changed";
    case "POLICY_DENIED":
      return "Blocked by policy";
    default:
      return "Could not merge";
  }
}

function recoveryButtonLabel(action: MergeRecoveryAction): string {
  switch (action) {
    case "test-again":
      return "Review and test edits";
    case "plan-again":
      return "Refresh plan";
    case "approve":
      return "Go to required check";
  }
}

export function PatchMergePanel({
  patch,
  nextProposedFix,
  mergeStatus,
  mergeOutcome,
  isMerging,
  showMergedState,
  waitingForServer,
  mergeError,
  mergeErrorCode,
  mergeRecoveryAction,
  remainingApprovals,
  deniedCount,
  onMerge,
  onRecoveryAction,
}: PatchMergePanelProps) {
  if (showMergedState) {
    const successAnnouncement =
      mergeOutcome && mergeOutcome.patchId === patch.id
        ? mergeOutcome.message
        : `Merged ${patch.title}. Score ${patch.verification.scoreBefore} to ${patch.verification.scoreAfter}.`;

    return (
      <div
        data-testid="patch-merged-state"
        className="mt-5 rounded-xl border-2 border-healed bg-cotton/70 p-4 sm:p-5"
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <CareLabel tone="healed">MERGED</CareLabel>
          <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-healed">
            <span
              aria-hidden="true"
              className="h-2.5 w-2.5 shrink-0 rounded-full border border-ink bg-healed"
            />
            <span>Stitched into your week</span>
          </span>
        </div>

        <p
          role="status"
          aria-live="polite"
          data-testid="merge-live-status"
          className="mt-3 text-base font-semibold leading-snug text-ink"
        >
          {successAnnouncement}
        </p>

        <div className="mt-4 flex min-w-0 flex-wrap items-center gap-3">
          {nextProposedFix ? (
            <Link
              href={`/app/patch/${encodeURIComponent(nextProposedFix.patch.id)}`}
              data-testid="merge-next-fix-link"
              className="tactile-btn tactile-btn-primary tactile-btn-wrap text-left"
            >
              Next fix ({nextProposedFix.positionLabel}): {nextProposedFix.patch.title}
            </Link>
          ) : (
            <Link
              href="/app"
              data-testid="merge-back-to-loom-link"
              className="tactile-btn tactile-btn-primary inline-flex items-center justify-center"
            >
              Back to Week Loom
            </Link>
          )}
          {nextProposedFix ? (
            <Link
              href="/app"
              data-testid="merge-back-to-loom-link"
              className="stitched-link text-[15px] font-semibold"
            >
              Back to Week Loom
            </Link>
          ) : null}
          <Link href="/app/audit" className="stitched-link text-[15px] font-semibold">
            View audit trail
          </Link>
        </div>
      </div>
    );
  }

  return (
    <div className="mt-5 space-y-3 border-t border-dashed border-thread pt-4">
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          tone="primary"
          data-testid="merge-fix-button"
          disabled={isMerging || deniedCount > 0}
          aria-busy={isMerging}
          onClick={onMerge}
        >
          {isMerging ? "Merging..." : "Merge fix"}
        </Button>

        {isMerging && waitingForServer ? (
          <span
            role="status"
            aria-live="polite"
            data-testid="merge-waiting-server"
            className="font-mono text-xs font-medium text-ink"
          >
            Waiting for the server...
          </span>
        ) : !isMerging && deniedCount > 0 ? (
          <span className="inline-flex items-center gap-1.5 text-[15px] font-semibold text-snag">
            <SnagKnotMark className="h-3.5 w-3.5 shrink-0" />
            <span>Fix the blocked step below before merging.</span>
          </span>
        ) : !isMerging && remainingApprovals > 0 && mergeStatus !== "rejected" ? (
          <span className="text-[15px] text-ink/85">
            {remainingApprovals} {remainingApprovals === 1 ? "check" : "checks"} below needs your OK
            before merging.
          </span>
        ) : null}
      </div>

      {mergeStatus === "rejected" && mergeError !== null && !isMerging ? (
        <div
          role="status"
          aria-live="polite"
          data-testid="patch-merge-error"
          className="rounded-xl border-2 border-snag bg-apricot-wash/60 p-4 text-ink"
        >
          <div className="flex flex-wrap items-center gap-2 font-mono text-xs font-semibold text-snag">
            <SnagKnotMark className="h-4 w-4 shrink-0" />
            <span>{rejectionHeadingLabel(mergeErrorCode)}</span>
          </div>
          <p className="mt-2 text-[15px] font-semibold leading-snug text-ink">
            {formatMergeErrorForDisplay(mergeError)}
          </p>
          {mergeRecoveryAction ? (
            <div className="mt-3">
              <Button
                type="button"
                tone="paper"
                size="sm"
                data-testid={`merge-recovery-${mergeRecoveryAction}`}
                onClick={() => onRecoveryAction(mergeRecoveryAction)}
              >
                {recoveryButtonLabel(mergeRecoveryAction)}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
