"use client";

import React, { useEffect, useMemo, useRef } from "react";
import Link from "next/link";
import type {
  ChangeSet,
  PeopleDisplayMap,
  Risk,
  SettleSendStatus,
  Violation,
} from "@contracts/types";
import { CareLabel } from "@/components/CareLabel";
import { SeamRipperSvg } from "@/components/RisoIllustrations";
import { SettleCountdown } from "@/components/app/SettleCountdown";
import { ErrorState } from "@/components/app/states";
import { Button } from "@/components/ui/Button";
import {
  describePatchPlanPosition,
  orderPatchesInPlanOrder,
  summarisePatch,
} from "@/lib/patch-text";
import { resolveTrustedPersonName } from "@/lib/people";
import {
  findActiveOrSentSendPatches,
  findMergedDrafts,
  getMergedPatchUndoLock,
  isSendPatch,
} from "@/lib/settle";
import { describePlainError, plainMessage } from "@/lib/view-state";

const EMPTY_SETTLE_MAP: Readonly<Record<string, readonly SettleSendStatus[]>> = {};

function formatRiskSummary(riskCounts: Readonly<Record<Risk, number>>): string {
  const parts: string[] = [];
  if (riskCounts.read > 0) parts.push(`${riskCounts.read} read-only`);
  if (riskCounts.draft > 0) parts.push(`${riskCounts.draft} draft`);
  if (riskCounts.reversible > 0) parts.push(`${riskCounts.reversible} reversible`);
  if (riskCounts.irreversible > 0) parts.push(`${riskCounts.irreversible} irreversible`);
  return parts.length > 0 ? parts.join(", ") : "Checked changes";
}

interface FixesReadySectionProps {
  patches: readonly ChangeSet[];
  violations: readonly Violation[];
  peopleById?: PeopleDisplayMap;
  settleByPatchId?: Readonly<Record<string, readonly SettleSendStatus[]>>;
  settleReceiptMsByPatchId?: Readonly<Record<string, number>>;
  settleOutcomeMessageByPatchId?: Readonly<Record<string, string>>;
  settleErrorByPatchId?: Readonly<Record<string, unknown>>;
  preparingSendDraftId?: string | null;
  prepareSendError?: { draftId: string; error: unknown } | null;
  cancellingPatchId?: string | null;
  revertingPatchId?: string | null;
  revertError?: string | null;
  revertFailedPatchId?: string | null;
  onPrepareSend?: (draftId: string) => void;
  onRefreshSettle?: (patchId: string) => Promise<unknown>;
  onCancelSend?: (patchId: string) => Promise<boolean>;
  onRevertPatch?: (patchId: string) => void;
}

export function FixesReadySection({
  patches,
  violations,
  peopleById,
  settleByPatchId = EMPTY_SETTLE_MAP,
  settleReceiptMsByPatchId = {},
  settleOutcomeMessageByPatchId = {},
  settleErrorByPatchId = {},
  preparingSendDraftId = null,
  prepareSendError = null,
  cancellingPatchId = null,
  revertingPatchId = null,
  revertError = null,
  revertFailedPatchId = null,
  onPrepareSend,
  onRefreshSettle,
  onCancelSend,
  onRevertPatch,
}: FixesReadySectionProps) {
  void violations;
  const prepareErrorRef = useRef<HTMLDivElement | null>(null);
  const lastPrepareErrDraftRef = useRef<string | null>(null);
  const undoErrorRef = useRef<HTMLDivElement | null>(null);
  const lastUndoErrPatchRef = useRef<string | null>(null);

  useEffect(() => {
    if (prepareSendError) {
      lastPrepareErrDraftRef.current = prepareSendError.draftId;
      prepareErrorRef.current?.focus({ preventScroll: true });
    } else if (lastPrepareErrDraftRef.current) {
      const targetId = lastPrepareErrDraftRef.current;
      lastPrepareErrDraftRef.current = null;
      document
        .querySelector<HTMLButtonElement>(`[data-testid="prepare-send-btn-${targetId}"]`)
        ?.focus({ preventScroll: true });
    }
  }, [prepareSendError]);

  useEffect(() => {
    if (revertError && revertFailedPatchId) {
      lastUndoErrPatchRef.current = revertFailedPatchId;
      undoErrorRef.current?.focus({ preventScroll: true });
    } else if (lastUndoErrPatchRef.current) {
      const targetId = lastUndoErrPatchRef.current;
      lastUndoErrPatchRef.current = null;
      document
        .querySelector<HTMLButtonElement>(`[data-testid="undo-seam-ripper-btn-${targetId}"]`)
        ?.focus({ preventScroll: true });
    }
  }, [revertError, revertFailedPatchId]);
  const proposedPatches = useMemo(
    () => patches.filter((patch) => patch.status === "proposed"),
    [patches]
  );
  const mergedFixes = useMemo(
    () => patches.filter((patch) => patch.status === "merged" && !isSendPatch(patch)),
    [patches]
  );
  const ordered = useMemo(() => orderPatchesInPlanOrder(proposedPatches), [proposedPatches]);
  const mergedDrafts = useMemo(
    () => findMergedDrafts(patches, settleByPatchId),
    [patches, settleByPatchId]
  );
  const activeOrSentSends = useMemo(
    () => findActiveOrSentSendPatches(patches, settleByPatchId),
    [patches, settleByPatchId]
  );

  if (
    ordered.length === 0 &&
    mergedFixes.length === 0 &&
    mergedDrafts.length === 0 &&
    activeOrSentSends.length === 0
  ) {
    return null;
  }

  const hasProposed = ordered.length > 0;
  const hasMailActivity = activeOrSentSends.length > 0 || mergedDrafts.length > 0;
  const secondaryCount = activeOrSentSends.length + mergedDrafts.length;

  return (
    <section
      data-testid="fixes-ready-section"
      aria-labelledby="fixes-ready-heading"
      className="rounded-xl border-2 border-ink bg-paper p-5 shadow-print sm:p-6"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="fixes-ready-heading" className="font-serif text-2xl leading-tight text-ink">
          {hasProposed
            ? "Fixes ready to review"
            : hasMailActivity
              ? "Email replies"
              : "Stitched fixes"}
        </h2>
        <span className="font-mono text-xs text-ink/80">
          {hasProposed
            ? `${ordered.length} ${ordered.length === 1 ? "fix" : "fixes"} ready`
            : hasMailActivity
              ? `${secondaryCount} ${secondaryCount === 1 ? "reply" : "replies"}`
              : `${mergedFixes.length} ${mergedFixes.length === 1 ? "fix" : "fixes"} stitched`}
        </span>
      </div>

      {hasProposed ? (
        <>
          <p className="mt-1.5 text-[15px] text-ink/85">
            Ordered by plan sequence. Fix 1 starts from your current week; later fixes assume
            earlier ones are merged first.
          </p>

          <ul
            aria-label="Fixes ready to review"
            className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2"
          >
            {ordered.map((patch) => {
              const stats = summarisePatch(patch);
              const planPos = describePatchPlanPosition(patch, ordered);
              const riskSummary = formatRiskSummary(stats.riskCounts);
              const href = `/app/patch/${encodeURIComponent(patch.id)}`;

              return (
                <li key={patch.id} className="text-[15px]">
                  <article
                    data-patch-card={patch.id}
                    className="care-label relative flex h-full flex-col justify-between bg-cotton p-4 pl-5 text-ink has-[a:focus-visible]:ring-2 has-[a:focus-visible]:ring-apricot-deep has-[a:focus-visible]:ring-offset-1 has-[a:focus-visible]:ring-offset-paper"
                  >
                    <div>
                      <span
                        data-testid={`patch-card-position-${patch.id}`}
                        className="mb-1 inline-block font-mono text-xs font-semibold text-apricot-deep"
                      >
                        {planPos.positionLabel}
                      </span>
                      <h3 className="font-serif text-xl leading-snug text-ink">
                        <Link
                          href={href}
                          className="stitched-link static font-serif text-xl text-ink focus:outline-none after:absolute after:inset-0"
                        >
                          {patch.title}
                        </Link>
                      </h3>
                      <p className="mt-1.5 text-[15px] leading-snug text-ink/85">{patch.summary}</p>
                      <p
                        data-testid={`patch-card-verification-${patch.id}`}
                        className="mt-2 border-l-2 border-healed/60 pl-2.5 text-[15px] leading-snug text-ink"
                      >
                        {planPos.verificationSentence}
                      </p>
                    </div>

                    <div className="mt-3 flex flex-wrap items-center gap-2 border-t border-dashed border-thread pt-3 font-mono text-xs">
                      <span className="rounded border border-ink/25 bg-paper px-2 py-0.5 text-ink">
                        {stats.actionCount} {stats.actionCount === 1 ? "action" : "actions"}
                      </span>
                      <span
                        className={
                          stats.approvalNeededCount > 0
                            ? "rounded border border-ink/45 bg-apricot-wash px-2 py-0.5 font-semibold text-ink"
                            : "rounded border border-ink/25 bg-paper px-2 py-0.5 text-ink"
                        }
                      >
                        {stats.approvalNeededCount} needs your OK
                      </span>
                      <span className="rounded border border-healed/55 bg-paper px-2 py-0.5 font-medium text-healed">
                        Score {stats.scoreBefore} to {stats.scoreAfter}
                      </span>
                      <span className="rounded border border-ink/25 bg-paper px-2 py-0.5 text-ink">
                        {riskSummary}
                      </span>
                      {stats.deniedCount > 0 ? (
                        <span className="rounded border border-snag/55 bg-paper px-2 py-0.5 font-semibold text-snag">
                          {stats.deniedCount} blocked
                        </span>
                      ) : null}
                    </div>
                  </article>
                </li>
              );
            })}
          </ul>
        </>
      ) : null}

      {activeOrSentSends.length > 0 ? (
        <div
          data-testid="fixes-send-status-section"
          className={hasProposed ? "mt-6 border-t border-ink/15 pt-5" : "mt-4"}
        >
          <h3 className="font-serif text-xl leading-snug text-ink">Send status</h3>
          <ul
            aria-label="Scheduled and sent replies"
            className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2"
          >
            {activeOrSentSends.map(({ patch, settle }) => (
              <li key={patch.id} data-send-card={patch.id} className="text-[15px]">
                <article className="flex h-full flex-col justify-between rounded-xl border-2 border-ink bg-cotton p-4 text-ink shadow-print">
                  <div>
                    <h4 className="font-serif text-xl leading-snug text-ink">{patch.title}</h4>
                    <SettleCountdown
                      patchId={patch.id}
                      settle={settle}
                      settleError={settleErrorByPatchId[patch.id] ?? null}
                      receivedAtMonotonic={settleReceiptMsByPatchId[patch.id] ?? null}
                      outcomeMessage={settleOutcomeMessageByPatchId[patch.id] ?? null}
                      isCancelling={cancellingPatchId === patch.id}
                      onRefreshSettle={onRefreshSettle}
                      onCancelSend={onCancelSend}
                      reviewHref={`/app/patch/${encodeURIComponent(patch.id)}`}
                      showAuditLink
                      variant="card"
                    />
                  </div>
                </article>
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      {mergedDrafts.length > 0 ? (
        <div
          data-testid="fixes-send-reply-section"
          className={
            hasProposed || activeOrSentSends.length > 0
              ? "mt-6 border-t border-ink/15 pt-5"
              : "mt-4"
          }
        >
          <h3 className="font-serif text-xl leading-snug text-ink">Send reply</h3>
          <ul
            aria-label="Draft replies ready to send"
            className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2"
          >
            {mergedDrafts.map((draft) => {
              const isPreparing = preparingSendDraftId === draft.draftId;
              const recipientName = resolveTrustedPersonName(draft.toPersonId, peopleById);
              return (
                <li
                  key={draft.draftId}
                  data-draft-card={draft.draftId}
                  data-draft-patch={draft.patch.id}
                  className="text-[15px]"
                >
                  <article className="flex h-full flex-col justify-between gap-3 rounded-xl border-2 border-ink bg-cotton p-4 text-ink shadow-print">
                    <div>
                      <span className="mb-1 inline-block font-mono text-xs font-semibold text-apricot-deep">
                        Draft saved
                      </span>
                      <h4 className="font-serif text-xl leading-snug text-ink">
                        {draft.patch.title}
                      </h4>
                      {recipientName ? (
                        <p
                          data-testid={`draft-recipient-${draft.draftId}`}
                          className="mt-1 font-mono text-xs font-semibold text-ink/85"
                        >
                          To: {recipientName}
                        </p>
                      ) : null}
                      {draft.subject ? (
                        <p className="mt-1 text-[15px] leading-snug text-ink/85">
                          Subject: {draft.subject}
                        </p>
                      ) : null}
                    </div>

                    <div className="flex flex-wrap items-center gap-3 border-t border-dashed border-thread pt-3">
                      <Button
                        type="button"
                        tone="primary"
                        size="sm"
                        data-testid={`prepare-send-btn-${draft.draftId}`}
                        disabled={preparingSendDraftId !== null}
                        aria-busy={isPreparing}
                        onClick={() => onPrepareSend?.(draft.draftId)}
                      >
                        {isPreparing ? "Preparing..." : "Prepare to send"}
                      </Button>
                      <Link
                        href={`/app/patch/${encodeURIComponent(draft.patch.id)}`}
                        className="stitched-link text-[15px] font-semibold"
                      >
                        Review draft
                      </Link>
                    </div>
                    {prepareSendError && prepareSendError.draftId === draft.draftId ? (
                      <ErrorState
                        compact
                        announce
                        containerRef={prepareErrorRef}
                        testId={`prepare-send-error-${draft.draftId}`}
                        retryTestId={`prepare-send-retry-${draft.draftId}`}
                        label="Could not prepare send"
                        message={plainMessage(prepareSendError.error)}
                        developerDetail={describePlainError(prepareSendError.error).developerDetail}
                        onRetry={() => onPrepareSend?.(draft.draftId)}
                      />
                    ) : null}
                  </article>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}

      {mergedFixes.length > 0 ? (
        <div
          data-testid="fixes-merged-section"
          className={
            hasProposed || activeOrSentSends.length > 0 || mergedDrafts.length > 0
              ? "mt-6 border-t border-ink/15 pt-5"
              : "mt-4"
          }
        >
          <h3 className="font-serif text-xl leading-snug text-ink">Stitched fixes</h3>
          <ul
            aria-label="Merged fixes that can be reviewed or undone"
            className="mt-3 grid grid-cols-1 gap-4 md:grid-cols-2"
          >
            {mergedFixes.map((patch) => {
              const lock = getMergedPatchUndoLock(patch, patches, settleByPatchId);
              const isReverting = revertingPatchId === patch.id;
              const stats = summarisePatch(patch);
              const href = `/app/patch/${encodeURIComponent(patch.id)}`;
              return (
                <li key={patch.id} data-merged-card={patch.id} className="text-[15px]">
                  <article className="flex h-full flex-col justify-between gap-3 rounded-xl border-2 border-ink bg-cotton p-4 text-ink shadow-print">
                    <div>
                      <div className="mb-1.5 flex flex-wrap items-center gap-2">
                        <CareLabel tone={lock ? "apricot" : "healed"}>
                          {lock ? lock.careLabel : "MERGED"}
                        </CareLabel>
                      </div>
                      <h4 className="font-serif text-xl leading-snug text-ink">
                        <Link href={href} className="stitched-link font-serif text-xl text-ink">
                          {patch.title}
                        </Link>
                      </h4>
                      <p className="mt-1 text-[15px] leading-snug text-ink/85">{patch.summary}</p>
                      {lock ? (
                        <p
                          id={`merged-undo-lock-${patch.id}`}
                          className="mt-2 rounded-lg border border-ink/25 bg-paper px-2.5 py-2 text-[14px] text-ink/90"
                        >
                          {lock.explanation}
                        </p>
                      ) : (
                        <p className="mt-2 font-mono text-xs text-healed">
                          Score {stats.scoreBefore} to {stats.scoreAfter}
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-3 border-t border-dashed border-thread pt-3">
                      {lock ? (
                        <Button
                          type="button"
                          tone="paper"
                          size="sm"
                          data-testid={`undo-seam-ripper-btn-${patch.id}`}
                          disabled
                          aria-disabled="true"
                          aria-describedby={`merged-undo-lock-${patch.id}`}
                        >
                          <SeamRipperSvg className="mr-1.5 h-4 w-4 shrink-0" />
                          Undo with seam ripper
                        </Button>
                      ) : (
                        <Button
                          type="button"
                          tone="paper"
                          size="sm"
                          data-testid={`undo-seam-ripper-btn-${patch.id}`}
                          disabled={revertingPatchId !== null}
                          aria-busy={isReverting}
                          onClick={() => onRevertPatch?.(patch.id)}
                        >
                          <SeamRipperSvg className="mr-1.5 h-4 w-4 shrink-0" />
                          {isReverting ? "Undoing..." : "Undo with seam ripper"}
                        </Button>
                      )}
                      <Link href={href} className="stitched-link text-[15px] font-semibold">
                        Review fix
                      </Link>
                    </div>
                    {revertError && revertFailedPatchId === patch.id ? (
                      <ErrorState
                        compact
                        announce
                        containerRef={undoErrorRef}
                        testId={`undo-error-${patch.id}`}
                        retryTestId={`undo-retry-${patch.id}`}
                        label="Could not undo"
                        message={plainMessage(revertError)}
                        onRetry={() => onRevertPatch?.(patch.id)}
                      />
                    ) : null}
                  </article>
                </li>
              );
            })}
          </ul>
        </div>
      ) : null}
    </section>
  );
}
