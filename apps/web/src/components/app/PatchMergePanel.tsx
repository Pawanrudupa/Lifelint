"use client";

import React, { useId } from "react";
import Link from "next/link";
import clsx from "clsx";
import type { ChangeSet, PeopleDisplayMap, SettleSendStatus } from "@contracts/types";
import { CareLabel } from "@/components/CareLabel";
import { SeamRipperSvg, SnagKnotMark } from "@/components/RisoIllustrations";
import { SettleCountdown } from "@/components/app/SettleCountdown";
import { Button } from "@/components/ui/Button";
import type { MergeRecoveryAction } from "@/lib/api";
import { formatMergeErrorForDisplay } from "@/lib/merge-animation";
import { resolveTrustedPersonName } from "@/lib/people";
import { PLAIN_PREVIEW_STALE_REASON } from "@/lib/view-state";
import {
  findActiveSendPatchForDraft,
  findMergedDrafts,
  getMergedDraftIdFromAction,
  getMergedPatchUndoLock,
  getSendPatchDraftId,
  isSendPatch,
} from "@/lib/settle";
import type { MergeOutcomeSummary, MergeStatus } from "@/store/loomStore";

const EMPTY_PATCHES: readonly ChangeSet[] = [];
const EMPTY_SETTLE_MAP: Readonly<Record<string, readonly SettleSendStatus[]>> = {};

export interface PatchMergePanelProps {
  patch: ChangeSet;
  allPatches?: readonly ChangeSet[];
  peopleById?: PeopleDisplayMap;
  nextProposedFix: { patch: ChangeSet; positionLabel: string } | null;
  mergeStatus: MergeStatus;
  mergeOutcome: MergeOutcomeSummary | null;
  isMerging: boolean;
  showMergedState: boolean;
  waitingForServer: boolean;
  mergeError: string | null;
  mergeErrorCode: string | null;
  mergeRecoveryAction: MergeRecoveryAction | null;
  approvalBlockedMessage?: string | null;
  remainingApprovals: number;
  deniedCount: number;
  previewOutOfDate?: boolean;
  settleByPatchId?: Readonly<Record<string, readonly SettleSendStatus[]>>;
  settleReceiptMsByPatchId?: Readonly<Record<string, number>>;
  settleOutcomeMessageByPatchId?: Readonly<Record<string, string>>;
  settleErrorByPatchId?: Readonly<Record<string, unknown>>;
  preparingSendDraftId?: string | null;
  cancellingPatchId?: string | null;
  isReverting?: boolean;
  undoWaitingForServer?: boolean;
  revertError?: string | null;
  revertErrorCode?: string | null;
  onMerge: () => void;
  onRevert?: () => void;
  onRefreshPatch?: () => void;
  onRecoveryAction: (action: MergeRecoveryAction) => void;
  onPrepareSend?: (draftId: string) => void;
  onRefreshSettle?: (patchId: string) => Promise<unknown>;
  onCancelSend?: (patchId: string) => Promise<boolean>;
}

function rejectionHeadingLabel(code: string | null): string {
  switch (code) {
    case "APPROVAL_REQUIRED":
      return "Needs your OK";
    case "EDIT_CONFLICT":
    case "VALIDATION_ERROR":
      return "Edit blocked";
    case "STALE_PLAN":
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
  allPatches = EMPTY_PATCHES,
  peopleById,
  nextProposedFix,
  mergeStatus,
  mergeOutcome,
  isMerging,
  showMergedState,
  waitingForServer,
  mergeError,
  mergeErrorCode,
  mergeRecoveryAction,
  approvalBlockedMessage = null,
  remainingApprovals,
  deniedCount,
  previewOutOfDate = false,
  settleByPatchId = EMPTY_SETTLE_MAP,
  settleReceiptMsByPatchId = {},
  settleOutcomeMessageByPatchId = {},
  settleErrorByPatchId = {},
  preparingSendDraftId = null,
  cancellingPatchId = null,
  isReverting = false,
  undoWaitingForServer = false,
  revertError = null,
  revertErrorCode = null,
  onMerge,
  onRevert,
  onRefreshPatch,
  onRecoveryAction,
  onPrepareSend,
  onRefreshSettle,
  onCancelSend,
}: PatchMergePanelProps) {
  const approvalReasonId = useId();
  const undoLockReasonId = useId();
  const patchIsSend = isSendPatch(patch);
  const undoLock = getMergedPatchUndoLock(patch, allPatches, settleByPatchId);

  if (patch.status === "interrupted") {
    return (
      <div
        data-testid="patch-interrupted-state"
        className="mt-5 rounded-xl border-2 border-ink bg-apricot-wash/50 p-4 sm:p-5"
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <CareLabel tone="apricot">STOPPED SAFELY</CareLabel>
        </div>
        <p
          role="status"
          aria-live="polite"
          data-testid="patch-interrupted-message"
          className="mt-3 text-base font-semibold leading-snug text-ink"
        >
          {patch.interruptedReason?.trim() ||
            "This fix stopped partway through. Nothing was changed. Plan again to retry."}
        </p>
        <div className="mt-4 flex min-w-0 flex-wrap items-center gap-3">
          <Link
            href="/app"
            data-testid="interrupted-plan-again-link"
            className="tactile-btn tactile-btn-primary inline-flex items-center justify-center"
          >
            Plan again
          </Link>
          <Link
            href={`/app/audit?patch=${encodeURIComponent(patch.id)}`}
            className="stitched-link text-[15px] font-semibold"
          >
            View audit trail
          </Link>
        </div>
      </div>
    );
  }

  if (patch.status === "reverting") {
    return (
      <div
        data-testid="patch-reverting-state"
        className="mt-5 rounded-xl border-2 border-ink bg-cotton/70 p-4 sm:p-5"
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <CareLabel tone="apricot">UNDOING</CareLabel>
        </div>
        <p
          role="status"
          aria-live="polite"
          className="mt-3 text-base font-semibold leading-snug text-ink"
        >
          Undoing this fix...
        </p>
      </div>
    );
  }

  if (patch.status === "needs_attention") {
    return (
      <div
        data-testid="patch-needs-attention-state"
        className="mt-5 rounded-xl border-2 border-snag bg-apricot-wash/60 p-4 text-ink sm:p-5"
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <CareLabel tone="snag">NEEDS ATTENTION</CareLabel>
          <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-snag">
            <SnagKnotMark className="h-4 w-4 shrink-0" />
            <span>Undo paused</span>
          </span>
        </div>
        <p
          role="alert"
          data-testid="patch-needs-attention-message"
          className="mt-3 text-base font-semibold leading-snug text-ink"
        >
          {patch.interruptedReason?.trim() ||
            "We couldn't finish undoing this fix. Check your calendar before doing anything else."}
        </p>
        <div className="mt-4 flex min-w-0 flex-wrap items-center gap-3">
          <Link
            href="/app"
            className="tactile-btn tactile-btn-primary inline-flex items-center justify-center"
          >
            Back to Week Loom
          </Link>
          <Link
            href={`/app/audit?patch=${encodeURIComponent(patch.id)}`}
            className="stitched-link text-[15px] font-semibold"
          >
            View audit trail
          </Link>
        </div>
      </div>
    );
  }

  if (patch.status === "reverted" && !isReverting) {
    const targetDraftId = patchIsSend ? getSendPatchDraftId(patch) : null;
    const draftSourcePatch = targetDraftId
      ? (allPatches.find(
          (candidate) =>
            candidate.status === "merged" &&
            candidate.actions.some((act) => getMergedDraftIdFromAction(act) === targetDraftId)
        ) ?? null)
      : null;

    return (
      <div
        data-testid="patch-reverted-state"
        className="mt-5 rounded-xl border-2 border-ink bg-cotton/70 p-4 sm:p-5"
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <CareLabel tone="apricot">{patchIsSend ? "Cancelled" : "Undone"}</CareLabel>
          <span className="font-mono text-xs font-semibold text-ink">
            {patchIsSend ? "Cancelled inside the settle window" : "Undone with the seam ripper"}
          </span>
        </div>

        <p
          role="status"
          aria-live="polite"
          data-testid="patch-reverted-status"
          className="mt-3 text-base font-semibold leading-snug text-ink"
        >
          {patchIsSend
            ? "Send cancelled. Your draft is still saved and nothing was sent."
            : "Changes undone. Your week is back as it was."}
        </p>

        <div className="mt-4 flex min-w-0 flex-wrap items-center gap-3">
          {draftSourcePatch ? (
            <Link
              href={`/app/patch/${encodeURIComponent(draftSourcePatch.id)}`}
              data-testid="reverted-back-to-draft-link"
              className="tactile-btn tactile-btn-primary inline-flex items-center justify-center"
            >
              Back to draft
            </Link>
          ) : nextProposedFix ? (
            <Link
              href={`/app/patch/${encodeURIComponent(nextProposedFix.patch.id)}`}
              data-testid="reverted-next-fix-link"
              className="tactile-btn tactile-btn-primary tactile-btn-wrap text-left"
            >
              Next fix ({nextProposedFix.positionLabel}): {nextProposedFix.patch.title}
            </Link>
          ) : null}
          <Link
            href="/app"
            data-testid="reverted-back-to-loom-link"
            className={
              draftSourcePatch || nextProposedFix
                ? "stitched-link text-[15px] font-semibold"
                : "tactile-btn tactile-btn-primary inline-flex items-center justify-center"
            }
          >
            Back to Week Loom
          </Link>
          <Link
            href={`/app/audit?patch=${encodeURIComponent(patch.id)}`}
            className="stitched-link text-[15px] font-semibold"
          >
            View audit trail
          </Link>
        </div>
      </div>
    );
  }

  if (showMergedState && patchIsSend) {
    const settleItems = settleByPatchId[patch.id] ?? [];
    const primarySettle = settleItems[0] ?? null;
    const isSent = primarySettle?.state === "sent";
    const isScheduled = primarySettle?.state === "scheduled";
    const isExpired = primarySettle?.state === "expired";
    const isSending = primarySettle?.state === "sending";
    const isUncertain = primarySettle?.state === "uncertain";

    return (
      <div
        data-testid="patch-merged-state"
        className={clsx(
          "mt-5 rounded-xl border-2 p-4 sm:p-5",
          isUncertain
            ? "border-snag bg-apricot-wash/60"
            : isSent
              ? "border-healed bg-cotton/70"
              : "border-ink bg-apricot-wash/40"
        )}
      >
        <div className="flex flex-wrap items-center gap-2.5">
          <CareLabel tone={isUncertain ? "snag" : isSent ? "healed" : "apricot"}>
            {isUncertain
              ? "Needs check"
              : isExpired
                ? "Expired"
                : isSending
                  ? "Sending"
                  : isSent
                    ? "Sent"
                    : isScheduled
                      ? "Scheduled"
                      : "Merged"}
          </CareLabel>
          <span
            className={clsx(
              "inline-flex items-center gap-1.5 font-mono text-xs font-semibold",
              isUncertain ? "text-snag" : isSent ? "text-healed" : "text-ink"
            )}
          >
            {isUncertain ? (
              <SnagKnotMark className="h-4 w-4 shrink-0" />
            ) : (
              <span
                aria-hidden="true"
                className={clsx(
                  "h-2.5 w-2.5 shrink-0 rounded-full border border-ink",
                  isSent ? "bg-healed" : "bg-apricot"
                )}
              />
            )}
            <span>
              {isUncertain
                ? "Delivery could not be confirmed"
                : isExpired
                  ? "Send window expired — nothing sent"
                  : isSending
                    ? "Sending this message now"
                    : isSent
                      ? "Sent from your account"
                      : isScheduled
                        ? "Waiting for the settle window"
                        : "Checking send status"}
            </span>
          </span>
        </div>

        <SettleCountdown
          patchId={patch.id}
          settle={primarySettle}
          settleError={settleErrorByPatchId[patch.id] ?? null}
          receivedAtMonotonic={settleReceiptMsByPatchId[patch.id] ?? null}
          outcomeMessage={settleOutcomeMessageByPatchId[patch.id] ?? null}
          isCancelling={cancellingPatchId === patch.id}
          onRefreshSettle={onRefreshSettle}
          onCancelSend={onCancelSend}
          showAuditLink={isSent || isExpired || isUncertain}
          variant="panel"
        />

        {undoLock ? (
          <div
            data-testid="sent-mail-recovery"
            className={clsx(
              "mt-4 rounded-lg border-2 bg-paper p-3.5 text-ink",
              undoLock.reason === "uncertain" ? "border-snag" : "border-ink/40"
            )}
          >
            <div className="flex flex-wrap items-center gap-2">
              <CareLabel tone={undoLock.reason === "uncertain" ? "snag" : "apricot"}>
                {undoLock.careLabel}
              </CareLabel>
            </div>
            <p id={undoLockReasonId} className="mt-2 text-[15px] font-medium text-ink">
              {undoLock.explanation}
            </p>
            <p className="mt-1 text-[15px] text-ink/85">{undoLock.recoveryHint}</p>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <Button
                type="button"
                tone="paper"
                size="sm"
                data-testid="undo-seam-ripper-button"
                disabled
                aria-disabled="true"
                aria-describedby={undoLockReasonId}
              >
                <SeamRipperSvg className="mr-1.5 h-4 w-4 shrink-0" />
                Undo with seam ripper
              </Button>
            </div>
          </div>
        ) : isExpired && onRevert ? (
          <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-dashed border-thread pt-3">
            <Button
              type="button"
              tone="paper"
              size="sm"
              data-testid="undo-seam-ripper-button"
              disabled={isReverting}
              aria-busy={isReverting}
              onClick={onRevert}
            >
              <SeamRipperSvg className="mr-1.5 h-4 w-4 shrink-0" />
              {isReverting ? "Undoing..." : "Undo with seam ripper"}
            </Button>
          </div>
        ) : null}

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
          {!isSent ? (
            <Link
              href={`/app/audit?patch=${encodeURIComponent(patch.id)}`}
              className="stitched-link text-[15px] font-semibold"
            >
              View audit trail
            </Link>
          ) : null}
        </div>
      </div>
    );
  }

  if (showMergedState) {
    const successAnnouncement =
      mergeOutcome && mergeOutcome.patchId === patch.id
        ? mergeOutcome.message
        : `Merged ${patch.title}. Score ${patch.verification.scoreBefore} to ${patch.verification.scoreAfter}.`;

    const eligibleDraft =
      findMergedDrafts(allPatches, settleByPatchId).find((item) => item.patch.id === patch.id) ??
      null;
    const patchDraftId =
      patch.actions.map((act) => getMergedDraftIdFromAction(act)).find((id) => id !== null) ?? null;
    const lockingSendPatch =
      !eligibleDraft && patchDraftId
        ? findActiveSendPatchForDraft(patchDraftId, allPatches, settleByPatchId)
        : null;
    const lockingSettle = lockingSendPatch
      ? (settleByPatchId[lockingSendPatch.id]?.[0] ?? null)
      : null;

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

        {eligibleDraft ? (
          <div
            data-testid="send-reply-panel"
            className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border-2 border-ink bg-paper p-3.5"
          >
            <div className="min-w-0">
              <p className="font-serif text-lg leading-snug text-ink">Send reply</p>
              <p className="text-[15px] text-ink/85">
                {(() => {
                  const recipientName = resolveTrustedPersonName(
                    eligibleDraft.toPersonId,
                    peopleById
                  );
                  return recipientName
                    ? `Your draft to ${recipientName} is saved. Create a separate send fix to review before sending.`
                    : "Your draft is saved. Create a separate send fix to review before sending.";
                })()}
              </p>
            </div>
            <Button
              type="button"
              tone="primary"
              size="sm"
              data-testid="prepare-send-button"
              disabled={preparingSendDraftId !== null}
              aria-busy={preparingSendDraftId === eligibleDraft.draftId}
              onClick={() => onPrepareSend?.(eligibleDraft.draftId)}
            >
              {preparingSendDraftId === eligibleDraft.draftId ? "Preparing..." : "Prepare to send"}
            </Button>
          </div>
        ) : lockingSendPatch ? (
          <div
            data-testid="send-reply-status-panel"
            className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-ink/30 bg-paper p-3.5"
          >
            <div className="min-w-0">
              <p className="font-serif text-lg leading-snug text-ink">Send reply</p>
              <p className="text-[15px] text-ink/85">
                {lockingSettle?.state === "sent"
                  ? "Sent. This can no longer be undone."
                  : lockingSettle?.state === "scheduled" || lockingSendPatch.status === "merged"
                    ? "Scheduled to send after the settle window."
                    : "A send fix is ready for your review."}
              </p>
            </div>
            <Link
              href={`/app/patch/${encodeURIComponent(lockingSendPatch.id)}`}
              data-testid="review-existing-send-link"
              className="stitched-link text-[15px] font-semibold"
            >
              Review send fix
            </Link>
          </div>
        ) : null}

        {undoLock ? (
          <div
            data-testid="sent-mail-recovery"
            className="mt-4 rounded-lg border-2 border-ink/40 bg-paper p-3.5 text-ink"
          >
            <div className="flex flex-wrap items-center gap-2">
              <CareLabel tone="apricot">{undoLock.careLabel}</CareLabel>
            </div>
            <p id={undoLockReasonId} className="mt-2 text-[15px] font-medium text-ink">
              {revertErrorCode === "SETTLE_ALREADY_SENT" && revertError
                ? revertError
                : undoLock.explanation}
            </p>
            <p className="mt-1 text-[15px] text-ink/85">{undoLock.recoveryHint}</p>
            <div className="mt-3 flex flex-wrap items-center gap-3">
              <Button
                type="button"
                tone="paper"
                size="sm"
                data-testid="undo-seam-ripper-button"
                disabled
                aria-disabled="true"
                aria-describedby={undoLockReasonId}
              >
                <SeamRipperSvg className="mr-1.5 h-4 w-4 shrink-0" />
                Undo with seam ripper
              </Button>
            </div>
          </div>
        ) : (
          <div className="mt-4 flex flex-wrap items-center gap-3 border-t border-dashed border-thread pt-3">
            <Button
              type="button"
              tone="paper"
              size="sm"
              data-testid="undo-seam-ripper-button"
              disabled={isReverting || !onRevert}
              aria-disabled={isReverting || !onRevert ? "true" : undefined}
              aria-busy={isReverting}
              onClick={onRevert}
            >
              <SeamRipperSvg className="mr-1.5 h-4 w-4 shrink-0" />
              {isReverting ? "Undoing..." : "Undo with seam ripper"}
            </Button>
            {isReverting && undoWaitingForServer ? (
              <span
                role="status"
                aria-live="polite"
                data-testid="undo-waiting-server"
                className="font-mono text-xs font-medium text-ink"
              >
                Waiting for the server...
              </span>
            ) : null}
          </div>
        )}

        {revertError && !isReverting && !(undoLock && revertErrorCode === "SETTLE_ALREADY_SENT") ? (
          <div
            data-testid="patch-revert-error"
            className="mt-3 rounded-xl border-2 border-snag bg-apricot-wash/60 p-4 text-ink"
          >
            <div className="flex flex-wrap items-center gap-2 font-mono text-xs font-semibold text-snag">
              <SnagKnotMark className="h-4 w-4 shrink-0" />
              <span>Could not undo</span>
            </div>
            <p className="mt-2 text-[15px] font-semibold leading-snug text-ink">{revertError}</p>
            {onRefreshPatch ? (
              <div className="mt-3">
                <Button
                  type="button"
                  tone="paper"
                  size="sm"
                  data-testid="revert-recovery-refresh"
                  onClick={onRefreshPatch}
                >
                  Refresh fix
                </Button>
              </div>
            ) : null}
          </div>
        ) : null}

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
          <Link
            href={`/app/audit?patch=${encodeURIComponent(patch.id)}`}
            className="stitched-link text-[15px] font-semibold"
          >
            View audit trail
          </Link>
        </div>
      </div>
    );
  }

  const isApprovalBlocked =
    !isMerging && deniedCount === 0 && !previewOutOfDate && remainingApprovals > 0;
  const isButtonHardDisabled = isMerging || deniedCount > 0 || previewOutOfDate;
  const isButtonDisabled = isButtonHardDisabled || isApprovalBlocked;

  const activeServerError =
    mergeStatus === "rejected" && mergeError !== null && !isMerging ? mergeError : null;
  const rawBlockedMessage = approvalBlockedMessage ?? activeServerError;
  const displayBlockedMessage = rawBlockedMessage
    ? formatMergeErrorForDisplay(rawBlockedMessage)
    : null;
  const isApprovalMessage =
    approvalBlockedMessage !== null || mergeErrorCode === "APPROVAL_REQUIRED";
  const effectiveRecovery: MergeRecoveryAction | null = approvalBlockedMessage
    ? "approve"
    : mergeRecoveryAction;

  return (
    <div className="mt-5 space-y-3 border-t border-dashed border-thread pt-4">
      <div className="flex flex-wrap items-center gap-3">
        <Button
          type="button"
          tone="primary"
          data-testid="merge-fix-button"
          disabled={isButtonHardDisabled}
          aria-disabled={isButtonDisabled ? "true" : undefined}
          aria-describedby={isApprovalBlocked ? approvalReasonId : undefined}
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
        ) : !isMerging && previewOutOfDate ? (
          <span
            data-testid="merge-preview-stale-reason"
            className="inline-flex items-center gap-1.5 text-[15px] font-semibold text-snag"
          >
            <SnagKnotMark className="h-3.5 w-3.5 shrink-0" />
            <span>{PLAIN_PREVIEW_STALE_REASON}</span>
          </span>
        ) : !isMerging && deniedCount > 0 ? (
          <span className="inline-flex items-center gap-1.5 text-[15px] font-semibold text-snag">
            <SnagKnotMark className="h-3.5 w-3.5 shrink-0" />
            <span>Fix the blocked step below before merging.</span>
          </span>
        ) : isApprovalBlocked ? (
          <span
            id={approvalReasonId}
            data-testid="merge-approval-needed-reason"
            className="text-[15px] font-medium text-ink"
          >
            {remainingApprovals} {remainingApprovals === 1 ? "approval" : "approvals"} still needed
          </span>
        ) : null}
      </div>

      {displayBlockedMessage && !isMerging ? (
        <div
          role="status"
          aria-live="polite"
          data-testid="patch-merge-error"
          className="rounded-xl border-2 border-snag bg-apricot-wash/60 p-4 text-ink"
        >
          {isApprovalMessage && displayBlockedMessage.startsWith("Needs your OK:") ? (
            <div className="flex items-start gap-2.5">
              <SnagKnotMark className="mt-1 h-4 w-4 shrink-0" />
              <p className="text-[15px] font-semibold leading-snug text-ink">
                <span className="text-snag">Needs your OK:</span>
                {displayBlockedMessage.slice("Needs your OK:".length)}
              </p>
            </div>
          ) : (
            <>
              <div className="flex flex-wrap items-center gap-2 font-mono text-xs font-semibold text-snag">
                <SnagKnotMark className="h-4 w-4 shrink-0" />
                <span>{rejectionHeadingLabel(mergeErrorCode)}</span>
              </div>
              <p className="mt-2 text-[15px] font-semibold leading-snug text-ink">
                {displayBlockedMessage}
              </p>
            </>
          )}
          {effectiveRecovery ? (
            <div className="mt-3">
              <Button
                type="button"
                tone="paper"
                size="sm"
                data-testid={`merge-recovery-${effectiveRecovery}`}
                onClick={() => onRecoveryAction(effectiveRecovery)}
              >
                {recoveryButtonLabel(effectiveRecovery)}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
