"use client";

import React from "react";
import clsx from "clsx";
import type {
  CalEvent,
  ChangeSet,
  EditableFields,
  PatchAction,
  PolicyResult,
} from "@contracts/types";
import { CareLabel } from "@/components/CareLabel";
import { SnagKnotMark } from "@/components/RisoIllustrations";
import { PolicyBadge, RiskBadge } from "@/components/app/PatchBadges";
import { applyEditsToAction, describeActionEditDiff, isActionEditable } from "@/lib/patch-edits";
import { describeAction, describePolicy, orderPatchActions } from "@/lib/patch-text";

interface StitchPlanProps {
  patch: ChangeSet;
  events?: readonly Pick<CalEvent, "id" | "title" | "start" | "end">[];
  peopleById?: Readonly<Record<string, string>>;
  actionEdits?: Readonly<Record<string, EditableFields>>;
  editedActions?: readonly PatchAction[];
  actionPolicies?: Readonly<Record<string, PolicyResult>>;
  approvedActionIds: readonly string[];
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
  events,
  peopleById,
  actionEdits,
  editedActions,
  actionPolicies,
  approvedActionIds,
  onToggleActionApproval,
  onEditAction,
}: StitchPlanProps) {
  const orderedActions = orderPatchActions(patch.actions);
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

  const askActions = effectivePairs.filter((pair) => pair.effectivePolicy.decision === "ask");
  const remainingApprovals = askActions.filter((pair) => !approvedSet.has(pair.orig.id)).length;

  const approvalsSummaryText =
    askActions.length === 0
      ? "No extra approvals needed for this fix."
      : remainingApprovals > 0
        ? `${remainingApprovals} ${remainingApprovals === 1 ? "approval" : "approvals"} still needed before merging.`
        : "0 approvals left. All required checks confirmed.";

  return (
    <section
      aria-labelledby="stitch-plan-heading"
      data-testid="stitch-plan"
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
          remainingApprovals > 0
            ? "border-ink/40 bg-apricot-wash text-ink"
            : "border-healed/45 bg-cotton text-ink"
        )}
      >
        {approvalsSummaryText}
      </p>

      <div className="relative mt-5">
        <div
          aria-hidden="true"
          data-testid="stitch-plan-thread"
          className="pointer-events-none absolute bottom-5 left-3.5 top-5 w-0.5 bg-apricot-deep"
        />

        <ol aria-label="Stitch plan" data-testid="stitch-plan-list" className="relative space-y-4">
          {effectivePairs.map(({ orig, appliedFields, isEdited, effective, effectivePolicy }) => {
            const described = describeAction(effective, { events, peopleById });
            const policyInfo = describePolicy(effectivePolicy);
            const isDenied = policyInfo.decision === "deny";
            const needsApproval = policyInfo.decision === "ask";
            const isApproved = approvedSet.has(orig.id);
            const denialText = policyInfo.reason.startsWith("Denied:")
              ? policyInfo.reason
              : `Denied: ${policyInfo.reason}`;
            const changedFromText = isEdited
              ? describeActionEditDiff(orig, appliedFields, { events, peopleById })
              : null;

            return (
              <li key={orig.id} data-stitch-action={orig.id} className="relative pl-10 text-[15px]">
                {/* Single stitch knot per action anchored along the continuous apricot-deep thread */}
                <span
                  aria-hidden="true"
                  data-stitch-knot={orig.id}
                  className={clsx(
                    "absolute left-[3px] top-4 flex h-6 w-6 items-center justify-center rounded-full border-2",
                    isDenied
                      ? "border-snag bg-paper text-snag"
                      : needsApproval && isApproved
                        ? "border-ink bg-healed text-paper"
                        : "border-apricot-deep bg-paper text-apricot-deep"
                  )}
                >
                  {isDenied ? (
                    <SnagKnotMark className="h-3.5 w-3.5" />
                  ) : (
                    <svg viewBox="0 0 12 12" className="h-3 w-3" fill="none">
                      <circle cx="6" cy="6" r="2.5" fill="currentColor" />
                    </svg>
                  )}
                </span>

                <div
                  className={clsx(
                    "rounded-xl border-2 p-4 shadow-print",
                    isDenied ? "border-snag bg-paper" : "border-ink bg-paper"
                  )}
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded border border-ink/30 bg-cotton px-2 py-0.5 font-mono text-xs font-semibold text-ink">
                      Step {orig.seq}
                    </span>
                    <RiskBadge risk={orig.risk} />
                    <PolicyBadge policy={effectivePolicy} />
                    {isEdited ? (
                      <span
                        data-testid={`stitch-edited-tag-${orig.id}`}
                        className="rounded border border-ink bg-apricot-wash px-2 py-0.5 font-mono text-xs font-semibold text-ink"
                      >
                        Edited
                      </span>
                    ) : null}
                    {patch.status === "proposed" && isActionEditable(orig.tool) && onEditAction ? (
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

                  {orig.risk === "irreversible" ? (
                    <CareLabel tone="snag" className="mt-3">
                      Cannot be undone after the 20-second window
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
                      <label className="inline-flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-lg border-2 border-ink/45 bg-apricot-wash/80 px-3 py-2 text-[15px] font-medium text-ink has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-apricot-deep has-[:focus-visible]:ring-offset-1 has-[:focus-visible]:ring-offset-paper">
                        <input
                          type="checkbox"
                          data-testid={`approve-checkbox-${orig.id}`}
                          checked={isApproved}
                          onChange={(e) => onToggleActionApproval(orig.id, e.target.checked)}
                          className="h-4 w-4 accent-apricot-deep"
                        />
                        <span>I have checked this change</span>
                      </label>
                    </div>
                  ) : null}
                </div>
              </li>
            );
          })}
        </ol>
      </div>
    </section>
  );
}
