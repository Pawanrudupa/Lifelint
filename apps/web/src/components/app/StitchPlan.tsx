"use client";

import React, { useLayoutEffect, useRef, useState } from "react";
import clsx from "clsx";
import type {
  CalEvent,
  ChangeSet,
  EditableFields,
  PatchAction,
  PolicyResult,
} from "@contracts/types";
import { CareLabel } from "@/components/CareLabel";
import { NeedleSvg, SeamRipperSvg, SnagKnotMark } from "@/components/RisoIllustrations";
import { PolicyBadge, RiskBadge } from "@/components/app/PatchBadges";
import {
  getMergeThreadProgress,
  getUndoThreadProgress,
  type MergeVisualPhase,
  type UndoVisualPhase,
} from "@/lib/merge-animation";
import { applyEditsToAction, describeActionEditDiff, isActionEditable } from "@/lib/patch-edits";
import { describeAction, describePolicy, orderPatchActions } from "@/lib/patch-text";
import { buildDraftRecipientMap } from "@/lib/people";

interface StitchPlanProps {
  patch: ChangeSet;
  allPatches?: readonly ChangeSet[];
  events?: readonly Pick<CalEvent, "id" | "title" | "start" | "end">[];
  peopleById?: Readonly<Record<string, string>>;
  timeZone?: string;
  actionEdits?: Readonly<Record<string, EditableFields>>;
  editedActions?: readonly PatchAction[];
  actionPolicies?: Readonly<Record<string, PolicyResult>>;
  approvedActionIds: readonly string[];
  mergeVisualPhase?: MergeVisualPhase;
  activeStitchStepIndex?: number | null;
  undoVisualPhase?: UndoVisualPhase;
  activeUnpickStepIndex?: number | null;
  reducedMotion?: boolean;
  controlsDisabled?: boolean;
  onToggleActionApproval: (actionId: string, approved: boolean) => void;
  onEditAction?: (action: PatchAction, triggerEl: HTMLElement | null) => void;
}

function formatUntrustedTitleLabel(label: string): string {
  if (label === "Title") return "Title taken from your email";
  if (label === "Reminder") return "Reminder taken from your email";
  if (label === "Event") return "Event on your calendar";
  return `${label} taken from your email`;
}

export function StitchPlan({
  patch,
  allPatches,
  events,
  peopleById,
  timeZone,
  actionEdits,
  editedActions,
  actionPolicies,
  approvedActionIds,
  mergeVisualPhase = "idle",
  activeStitchStepIndex = null,
  undoVisualPhase = "idle",
  activeUnpickStepIndex = null,
  reducedMotion = false,
  controlsDisabled = false,
  onToggleActionApproval,
  onEditAction,
}: StitchPlanProps) {
  const orderedActions = orderPatchActions(patch.actions);
  const draftRecipientByDraftId = buildDraftRecipientMap(
    allPatches && allPatches.length > 0 ? allPatches : [patch],
    peopleById
  );
  const editedActionById = new Map<string, PatchAction>(
    (editedActions ?? []).map((item) => [item.id, item])
  );
  const approvedSet = new Set(approvedActionIds);
  const effectivePairs = orderedActions.map((orig) => {
    const appliedFields = actionEdits?.[orig.id];
    const isEdited = Boolean(appliedFields && Object.keys(appliedFields).length > 0);
    const effective = editedActionById.get(orig.id) ?? applyEditsToAction(orig, appliedFields);
    const effectivePolicy = actionPolicies?.[orig.id] ?? effective.policy;
    return { orig, appliedFields, isEdited, effective, effectivePolicy };
  });

  const containerRef = useRef<HTMLDivElement | null>(null);
  const knotRefs = useRef<Record<string, HTMLSpanElement | null>>({});
  const [needleY, setNeedleY] = useState(12);

  const resolvedPhase: MergeVisualPhase =
    mergeVisualPhase !== "idle"
      ? mergeVisualPhase
      : patch.status === "merged"
        ? "merged"
        : patch.status === "merging"
          ? "holding"
          : "idle";

  const resolvedUndoPhase: UndoVisualPhase =
    undoVisualPhase !== "idle"
      ? undoVisualPhase
      : patch.status === "reverted"
        ? "reverted"
        : "idle";
  const isUndoAnimating =
    resolvedUndoPhase === "unpicking" ||
    resolvedUndoPhase === "holding" ||
    resolvedUndoPhase === "unpicked";
  const isReverted =
    patch.status === "reverted" ||
    resolvedUndoPhase === "unpicked" ||
    resolvedUndoPhase === "reverted";

  const isHealedAll =
    !isReverted && !isUndoAnimating && (resolvedPhase === "healed" || resolvedPhase === "merged");
  const isAnimating =
    resolvedPhase === "stitching" || resolvedPhase === "holding" || resolvedPhase === "healed";
  const showNeedle = !reducedMotion && !isUndoAnimating && isAnimating && orderedActions.length > 0;
  const showRipper = !reducedMotion && isUndoAnimating && orderedActions.length > 0;
  const threadProgress =
    resolvedUndoPhase !== "idle"
      ? getUndoThreadProgress(orderedActions.length, activeUnpickStepIndex, resolvedUndoPhase)
      : getMergeThreadProgress(orderedActions.length, activeStitchStepIndex, resolvedPhase);

  useLayoutEffect(() => {
    if ((!showNeedle && !showRipper) || orderedActions.length === 0) return;
    const targetIdx = showRipper
      ? resolvedUndoPhase === "unpicked"
        ? 0
        : Math.max(
            0,
            Math.min(orderedActions.length - 1, activeUnpickStepIndex ?? orderedActions.length - 1)
          )
      : isHealedAll
        ? orderedActions.length - 1
        : Math.max(0, Math.min(orderedActions.length - 1, activeStitchStepIndex ?? 0));
    const targetAction = orderedActions[targetIdx];
    const containerEl = containerRef.current;
    const knotEl = targetAction ? knotRefs.current[targetAction.id] : null;
    if (containerEl && knotEl) {
      const offset = knotEl.getBoundingClientRect().top - containerEl.getBoundingClientRect().top;
      setNeedleY(Math.max(0, Math.round(offset - 3)));
    }
  }, [
    activeStitchStepIndex,
    activeUnpickStepIndex,
    isHealedAll,
    orderedActions,
    resolvedUndoPhase,
    showNeedle,
    showRipper,
  ]);

  const askActions = effectivePairs.filter((pair) => pair.effectivePolicy.decision === "ask");
  const remainingApprovals = askActions.filter((pair) => !approvedSet.has(pair.orig.id)).length;
  const isSend = orderedActions.some((action) => action.tool === "mail_schedule_send");
  const actionsLocked =
    controlsDisabled || patch.status !== "proposed" || isAnimating || isUndoAnimating;

  const approvalsSummaryText = isReverted
    ? isSend
      ? "Cancelled before sending. Nothing was sent."
      : "Undone with the seam ripper. No changes remain applied."
    : isUndoAnimating
      ? "Unpicking stitched steps with the seam ripper..."
      : isHealedAll
        ? isSend
          ? "Send fix merged. Check send status above."
          : "Merged into your week. All steps completed."
        : askActions.length === 0
          ? "No extra approvals needed for this fix."
          : remainingApprovals > 0
            ? `${remainingApprovals} ${remainingApprovals === 1 ? "approval" : "approvals"} still needed before merging.`
            : "0 approvals left. All required checks confirmed.";

  return (
    <section
      aria-labelledby="stitch-plan-heading"
      data-testid="stitch-plan"
      data-stitch-phase={resolvedUndoPhase !== "idle" ? resolvedUndoPhase : resolvedPhase}
      className="rounded-xl border-2 border-ink bg-paper p-5 shadow-print sm:p-6"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2 border-b border-ink/15 pb-3">
        <h2 id="stitch-plan-heading" className="font-serif text-2xl leading-tight text-ink">
          Stitch plan
        </h2>
        <span className="font-mono text-xs text-ink/80">
          {orderedActions.length} {orderedActions.length === 1 ? "step" : "steps"} in order
        </span>
      </div>

      <p
        data-testid="stitch-approvals-summary"
        className={clsx(
          "mt-3 rounded-lg border px-3 py-2 text-[15px] font-medium",
          isHealedAll
            ? "border-healed/60 bg-cotton text-ink"
            : remainingApprovals > 0
              ? "border-ink/40 bg-apricot-wash text-ink"
              : "border-healed/45 bg-cotton text-ink"
        )}
      >
        {approvalsSummaryText}
      </p>

      <div ref={containerRef} className="relative mt-5">
        <div
          aria-hidden="true"
          data-testid="stitch-plan-thread"
          className="pointer-events-none absolute bottom-5 left-3.5 top-5 w-0.5 bg-apricot-deep"
        />
        <div
          aria-hidden="true"
          data-testid="stitch-plan-thread-healed"
          className="pointer-events-none absolute bottom-5 left-3.5 top-5 w-0.5 origin-top bg-ink transition-transform duration-300 ease-out motion-reduce:transition-none"
          style={{
            transform: `scaleY(${threadProgress})`,
            opacity: threadProgress > 0 ? 1 : 0,
          }}
        />
        {showNeedle ? (
          <div
            aria-hidden="true"
            data-testid="merge-stitch-needle"
            data-needle-step={
              isHealedAll ? orderedActions.length - 1 : (activeStitchStepIndex ?? 0)
            }
            className="pointer-events-none absolute left-0 top-0 z-20 transition-transform duration-300 ease-out motion-reduce:transition-none"
            style={{ transform: `translate3d(-2px, ${needleY}px, 0)` }}
          >
            <div className="inline-flex h-8 w-8 items-center justify-center rounded-full border-2 border-ink bg-paper shadow-print">
              <NeedleSvg className="h-5 w-5" />
            </div>
          </div>
        ) : null}
        {showRipper ? (
          <div
            aria-hidden="true"
            data-testid="undo-seam-ripper-tool"
            data-ripper-step={
              resolvedUndoPhase === "unpicked"
                ? 0
                : (activeUnpickStepIndex ?? Math.max(0, orderedActions.length - 1))
            }
            className="pointer-events-none absolute left-0 top-0 z-20 transition-transform duration-300 ease-out motion-reduce:transition-none"
            style={{ transform: `translate3d(-2px, ${needleY}px, 0)` }}
          >
            <div className="inline-flex h-8 w-8 items-center justify-center rounded-full border-2 border-ink bg-paper shadow-print">
              <SeamRipperSvg className="h-5 w-5" />
            </div>
          </div>
        ) : null}

        <ol aria-label="Stitch plan" data-testid="stitch-plan-list" className="relative space-y-4">
          {effectivePairs.map(
            ({ orig, appliedFields, isEdited, effective, effectivePolicy }, idx) => {
              const described = describeAction(effective, {
                events,
                peopleById,
                draftRecipientByDraftId,
                timeZone,
              });
              const policyInfo = describePolicy(effectivePolicy);
              const isDenied = policyInfo.decision === "deny";
              const needsApproval = policyInfo.decision === "ask";
              const isApproved = approvedSet.has(orig.id);
              const isStepUnpicking =
                (resolvedUndoPhase === "unpicking" || resolvedUndoPhase === "holding") &&
                activeUnpickStepIndex === idx;
              const isStepUnpicked =
                isReverted ||
                ((resolvedUndoPhase === "unpicking" || resolvedUndoPhase === "holding") &&
                  activeUnpickStepIndex !== null &&
                  idx > activeUnpickStepIndex);
              const isStepCompensated = orig.status === "compensated" || isStepUnpicked;
              const isStepHealed =
                !isStepCompensated &&
                !isStepUnpicking &&
                (isHealedAll || isUndoAnimating || orig.status === "done");
              const isStepStitching =
                !isUndoAnimating &&
                (resolvedPhase === "stitching" || resolvedPhase === "holding") &&
                activeStitchStepIndex === idx;
              const isStepThreaded =
                !isUndoAnimating &&
                (resolvedPhase === "stitching" || resolvedPhase === "holding") &&
                activeStitchStepIndex !== null &&
                idx < activeStitchStepIndex;
              const denialText = policyInfo.reason.startsWith("Denied:")
                ? policyInfo.reason
                : `Denied: ${policyInfo.reason}`;
              const changedFromText = isEdited
                ? describeActionEditDiff(orig, appliedFields, {
                    events,
                    peopleById,
                    draftRecipientByDraftId,
                    timeZone,
                  })
                : null;

              return (
                <li
                  key={orig.id}
                  data-stitch-action={orig.id}
                  className="relative pl-10 text-[15px]"
                >
                  {/* Single stitch knot per action along the thread; green knot only after server confirms */}
                  <span
                    ref={(el) => {
                      knotRefs.current[orig.id] = el;
                    }}
                    aria-hidden="true"
                    data-stitch-knot={orig.id}
                    data-stitch-healed={isStepHealed ? "true" : undefined}
                    data-stitch-state={
                      isStepHealed
                        ? "healed"
                        : isStepUnpicking
                          ? "unpicking"
                          : isStepUnpicked
                            ? "reverted"
                            : isStepStitching
                              ? "stitching"
                              : isStepThreaded
                                ? "threaded"
                                : "idle"
                    }
                    className={clsx(
                      "absolute left-[3px] top-4 flex h-6 w-6 items-center justify-center rounded-full border-2 transition-transform duration-200 motion-reduce:transition-none",
                      isDenied
                        ? "border-snag bg-paper text-snag"
                        : isStepHealed
                          ? "border-ink bg-healed text-paper"
                          : isStepUnpicking
                            ? "scale-110 border-ink bg-apricot text-ink"
                            : isStepStitching
                              ? "scale-110 border-ink bg-apricot text-ink"
                              : isStepThreaded
                                ? "border-ink bg-apricot-wash text-ink"
                                : needsApproval && isApproved && !isStepUnpicked
                                  ? "border-ink bg-healed text-paper"
                                  : "border-apricot-deep bg-paper text-apricot-deep"
                    )}
                  >
                    {isDenied ? (
                      <SnagKnotMark className="h-3.5 w-3.5" />
                    ) : isStepHealed ? (
                      <svg viewBox="0 0 12 12" className="h-3 w-3" fill="none">
                        <path
                          d="M2.5 6.2 L5 8.8 L9.5 3.4"
                          stroke="currentColor"
                          strokeWidth="1.8"
                          strokeLinecap="round"
                          strokeLinejoin="round"
                        />
                      </svg>
                    ) : (
                      <svg viewBox="0 0 12 12" className="h-3 w-3" fill="none">
                        <circle cx="6" cy="6" r="2.5" fill="currentColor" />
                      </svg>
                    )}
                  </span>

                  <div
                    className={clsx(
                      "rounded-xl border-2 p-4 shadow-print",
                      isDenied
                        ? "border-snag bg-paper"
                        : isStepHealed
                          ? "border-healed bg-paper"
                          : "border-ink bg-paper"
                    )}
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="rounded border border-ink/30 bg-cotton px-2 py-0.5 font-mono text-xs font-semibold text-ink">
                        Step {orig.seq}
                      </span>
                      <RiskBadge risk={orig.risk} />
                      <PolicyBadge policy={effectivePolicy} />
                      {isStepCompensated ? (
                        <span
                          data-testid={`stitch-undone-tag-${orig.id}`}
                          className="rounded border border-ink/35 bg-cotton px-2 py-0.5 font-mono text-xs font-semibold text-ink"
                        >
                          {orig.tool === "mail_schedule_send" ? "Cancelled" : "Undone"}
                        </span>
                      ) : isStepHealed ? (
                        <span
                          data-testid={`stitch-healed-tag-${orig.id}`}
                          className="rounded border border-healed/60 bg-cotton px-2 py-0.5 font-mono text-xs font-semibold text-healed"
                        >
                          Done
                        </span>
                      ) : null}
                      {isEdited ? (
                        <span
                          data-testid={`stitch-edited-tag-${orig.id}`}
                          className="rounded border border-ink bg-apricot-wash px-2 py-0.5 font-mono text-xs font-semibold text-ink"
                        >
                          Edited
                        </span>
                      ) : null}
                      {!actionsLocked && isActionEditable(orig.tool) && onEditAction ? (
                        <button
                          type="button"
                          data-testid={`edit-action-btn-${orig.id}`}
                          aria-label={`Edit step ${orig.seq}`}
                          onClick={(e) => onEditAction(orig, e.currentTarget)}
                          className="ml-auto inline-flex min-h-[36px] cursor-pointer items-center rounded-lg border-2 border-ink bg-paper px-3 py-1 font-mono text-xs font-semibold text-ink transition-colors hover:bg-apricot-wash"
                        >
                          Edit
                        </button>
                      ) : null}
                    </div>

                    <p
                      data-testid={`stitch-sentence-${orig.id}`}
                      className="mt-2.5 text-base font-semibold leading-snug text-ink"
                    >
                      {described.summary}
                    </p>

                    {changedFromText ? (
                      <p
                        data-testid={`stitch-changed-from-${orig.id}`}
                        className="mt-1 font-mono text-xs text-ink/75"
                      >
                        {changedFromText}
                      </p>
                    ) : null}

                    {described.untrustedTitle ? (
                      <p className="mt-1.5 text-[15px] leading-snug text-ink/85">
                        <span className="font-mono text-xs text-ink/75">
                          {formatUntrustedTitleLabel(described.untrustedTitle.label)}:{" "}
                        </span>
                        <q className="italic">{described.untrustedTitle.text}</q>
                      </p>
                    ) : null}

                    {described.untrustedSubject || described.untrustedBody ? (
                      <div
                        data-testid={`draft-text-block-${orig.id}`}
                        className="mt-3 rounded-lg border-2 border-dashed border-ink/35 bg-cotton p-3"
                      >
                        <span className="block font-mono text-xs font-semibold text-ink">
                          Draft text. Nothing is sent.
                        </span>
                        {described.untrustedSubject ? (
                          <p className="mt-1.5 text-[15px] font-medium text-ink">
                            Subject: {described.untrustedSubject.text}
                          </p>
                        ) : null}
                        {described.untrustedBody ? (
                          <blockquote className="mt-1.5 whitespace-pre-line border-l-2 border-apricot-deep pl-3 text-[15px] leading-relaxed text-ink/85">
                            {described.untrustedBody.text}
                          </blockquote>
                        ) : null}
                      </div>
                    ) : null}

                    {orig.rationale ? (
                      <blockquote
                        data-testid={`stitch-rationale-${orig.id}`}
                        className="mt-2.5 border-l-2 border-thread pl-3 text-[15px] italic leading-snug text-ink/85"
                      >
                        {orig.rationale}
                      </blockquote>
                    ) : null}

                    {orig.tool === "mail_schedule_send" || orig.risk === "irreversible" ? (
                      <CareLabel tone="snag" className="mt-3">
                        Cannot be undone after the settle window
                      </CareLabel>
                    ) : null}

                    {isDenied ? (
                      <div
                        data-testid={`stitch-denied-${orig.id}`}
                        className="mt-3 flex items-start gap-2 rounded-lg border-2 border-snag bg-apricot-wash/60 px-3 py-2 text-snag"
                      >
                        <SnagKnotMark className="mt-0.5 h-4 w-4 shrink-0" />
                        <p className="text-[15px] font-semibold text-snag">{denialText}</p>
                      </div>
                    ) : needsApproval ? (
                      <div className="mt-3 space-y-2 border-t border-dashed border-thread pt-2.5">
                        <p className="text-[15px] text-ink/80">{policyInfo.reason}</p>
                        <label
                          className={clsx(
                            "inline-flex min-h-[44px] items-center gap-2.5 rounded-lg border-2 border-ink/45 bg-apricot-wash/80 px-3 py-2 text-[15px] font-medium text-ink has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-apricot-deep has-[:focus-visible]:ring-offset-1 has-[:focus-visible]:ring-offset-paper",
                            actionsLocked ? "cursor-not-allowed opacity-75" : "cursor-pointer"
                          )}
                        >
                          <input
                            type="checkbox"
                            data-testid={`approve-checkbox-${orig.id}`}
                            checked={isApproved || isStepHealed}
                            disabled={actionsLocked}
                            onChange={(e) => onToggleActionApproval(orig.id, e.target.checked)}
                            className="h-4 w-4 accent-apricot-deep"
                          />
                          <span>
                            {isStepHealed
                              ? "Checked and stitched"
                              : isStepCompensated
                                ? "Cancelled"
                                : "I have checked this change"}
                          </span>
                        </label>
                      </div>
                    ) : null}
                  </div>
                </li>
              );
            }
          )}
        </ol>
      </div>
    </section>
  );
}
