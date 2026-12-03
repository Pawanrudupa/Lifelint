"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import type { ChangeSet, EditableFields, PatchAction } from "@contracts/types";
import { CareLabel } from "@/components/CareLabel";
import { SnagKnotMark } from "@/components/RisoIllustrations";
import { ActionEditDialog } from "@/components/app/ActionEditDialog";
import { AppShell } from "@/components/app/AppShell";
import { PatchWeekPreview } from "@/components/app/PatchWeekPreview";
import { StitchPlan } from "@/components/app/StitchPlan";
import { Button } from "@/components/ui/Button";
import {
  describePatchPlanPosition,
  getSupersededRedirectTarget,
  orderPatchActions,
  orderPatchesInPlanOrder,
} from "@/lib/patch-text";
import { orderSnags } from "@/lib/snags";
import { weekContaining } from "@/lib/weeks";
import { useLoomStore } from "@/store/loomStore";

const EMPTY_APPROVALS: readonly string[] = [];
const EMPTY_EDITS: Record<string, EditableFields> = {};

export interface SupersededPatchNoticeProps {
  patch: ChangeSet;
  patches: readonly ChangeSet[];
  isSampleMode?: boolean;
  headingRef?: React.RefObject<HTMLHeadingElement | null>;
}

export function SupersededPatchNotice({
  patch,
  patches,
  isSampleMode = false,
  headingRef,
}: SupersededPatchNoticeProps) {
  const supersededTarget = getSupersededRedirectTarget(patch, patches);
  const supersededTargetPosition = useMemo(() => {
    if (!supersededTarget) return null;
    const proposed = orderPatchesInPlanOrder(patches.filter((p) => p.status === "proposed"));
    return describePatchPlanPosition(supersededTarget, proposed);
  }, [patches, supersededTarget]);

  return (
    <section
      data-testid="patch-superseded"
      className="rounded-xl border-2 border-ink bg-paper p-6 shadow-print"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <CareLabel tone="apricot">REPLACED PLAN</CareLabel>
        {isSampleMode ? <span className="font-mono text-xs text-ink/80">Sandbox</span> : null}
      </div>
      <h1
        ref={headingRef}
        tabIndex={-1}
        className="mt-4 font-serif text-3xl leading-tight text-ink outline-none sm:text-4xl"
      >
        This fix was replaced by a new plan
      </h1>
      <p className="mt-2 max-w-[60ch] text-[15px] text-ink/85">
        Another merged fix changed your week, so &ldquo;{patch.title}&rdquo; is out of date and
        cannot be stitched. Continue with the new plan built from your current week.
      </p>
      <div className="mt-5 flex flex-wrap items-center gap-3">
        {supersededTarget ? (
          <Link
            href={`/app/patch/${encodeURIComponent(supersededTarget.id)}`}
            data-testid="superseded-next-fix-link"
            className="tactile-btn tactile-btn-primary inline-flex items-center justify-center"
          >
            {supersededTargetPosition
              ? `Go to new ${supersededTargetPosition.positionLabel}: ${supersededTarget.title}`
              : `Go to new first fix: ${supersededTarget.title}`}
          </Link>
        ) : null}
        <Link href="/app" className="stitched-link text-[15px] font-semibold text-ink">
          Back to Week Loom
        </Link>
      </div>
    </section>
  );
}

export function AppPatchView({ patchId }: { patchId: string }) {
  const loom = useLoomStore((s) => s.loom);
  const violations = useLoomStore((s) => s.violations);
  const patches = useLoomStore((s) => s.patches);
  const loadingPatchId = useLoomStore((s) => s.loadingPatchId);
  const patchNotFoundId = useLoomStore((s) => s.patchNotFoundId);
  const patchError = useLoomStore((s) => s.patchError);
  const preview = useLoomStore((s) => s.previewByPatchId[patchId] ?? null);
  const editedPreview = useLoomStore((s) => s.editedPreviewByPatchId[patchId] ?? null);
  const patchEdits = useLoomStore((s) => s.editsByPatchId[patchId] ?? EMPTY_EDITS);
  const loadingPreview = useLoomStore((s) => s.loadingPreviewId === patchId);
  const previewError = useLoomStore((s) => s.previewError);
  const isSampleMode = useLoomStore((s) => s.isSampleMode);
  const approvedActionIds = useLoomStore(
    (s) => s.approvedActionIdsByPatchId[patchId] ?? EMPTY_APPROVALS
  );
  const fetchPatch = useLoomStore((s) => s.fetchPatch);
  const fetchPatchPreview = useLoomStore((s) => s.fetchPatchPreview);
  const previewPatchEdits = useLoomStore((s) => s.previewPatchEdits);
  const applyActionEdit = useLoomStore((s) => s.applyActionEdit);
  const clearPatchEdits = useLoomStore((s) => s.clearPatchEdits);
  const toggleActionApproval = useLoomStore((s) => s.toggleActionApproval);

  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const [editingTarget, setEditingTarget] = useState<{
    action: PatchAction;
    triggerEl: HTMLElement | null;
  } | null>(null);

  const patch = useMemo(
    () => patches.find((item) => item.id === patchId) ?? null,
    [patches, patchId]
  );

  useEffect(() => {
    void fetchPatch(patchId);
  }, [fetchPatch, patchId]);

  useEffect(() => {
    if (patch && patch.status === "proposed") {
      void fetchPatchPreview(patch.id);
    }
  }, [fetchPatchPreview, patch]);

  const isNotFound = patch === null && patchNotFoundId === patchId;
  const isError = patch === null && patchError !== null && !isNotFound;
  const isLoading = patch === null && !isNotFound && !isError && loadingPatchId !== null;
  const showSkeleton = patch === null && !isNotFound && !isError;

  const readyToFocus = patch !== null || isNotFound || isError;
  useEffect(() => {
    if (readyToFocus) {
      headingRef.current?.focus({ preventScroll: true });
    }
  }, [readyToFocus, patch?.id, isNotFound, isError]);

  useEffect(() => {
    if (patch) {
      document.title = `Fix: ${patch.title} · Lifelint`;
    } else if (isNotFound) {
      document.title = "Fix not found · Lifelint";
    } else {
      document.title = "Review fix · Lifelint";
    }
  }, [isNotFound, patch]);

  const hasEdits = Boolean(editedPreview && Object.keys(patchEdits).length > 0);
  const activePreview = hasEdits ? editedPreview : preview;
  const effectiveVerification =
    hasEdits && editedPreview ? editedPreview.verification : (patch?.verification ?? null);

  const orderedSnags = useMemo(() => orderSnags(violations), [violations]);
  const resolvedItems = useMemo(() => {
    if (!patch || !effectiveVerification) return [];
    return effectiveVerification.resolves.map((violationId) => {
      const matched = orderedSnags.find((s) => s.violation.id === violationId) ?? null;
      const snagWeek = matched?.violation.dueAt ? weekContaining(matched.violation.dueAt) : null;
      const params = new URLSearchParams();
      if (snagWeek) params.set("week", snagWeek);
      params.set("violation", violationId);
      return {
        id: violationId,
        number: matched?.number ?? null,
        title: matched?.violation.title ?? "Flagged commitment snag",
        severity: matched?.violation.severity ?? null,
        href: `/app?${params.toString()}`,
      };
    });
  }, [effectiveVerification, orderedSnags, patch]);

  const rationales = useMemo(() => {
    if (!patch) return [];
    return orderPatchActions(patch.actions)
      .map((a) => a.rationale.trim())
      .filter((r) => r.length > 0);
  }, [patch]);

  const introducesCount = effectiveVerification?.introduces.length ?? 0;
  const planPosition = useMemo(
    () => (patch ? describePatchPlanPosition(patch, patches) : null),
    [patch, patches]
  );

  const verificationLabelText = useMemo(() => {
    if (!planPosition || !effectiveVerification) return "";
    if (hasEdits) {
      const fixes = effectiveVerification.resolves.length;
      const creates = effectiveVerification.introduces.length;
      const problemWord = creates === 1 ? "problem" : "problems";
      return `Edited. Tested again on a copy of your week: fixes ${fixes}, creates ${creates} new ${problemWord}. Score ${effectiveVerification.scoreBefore} to ${effectiveVerification.scoreAfter}.`;
    }
    return planPosition.verificationSentence;
  }, [effectiveVerification, hasEdits, planPosition]);

  const introducedItems = useMemo(() => {
    if (!effectiveVerification) return [];
    return effectiveVerification.introduces.map((violationId) => {
      const matched = orderedSnags.find((s) => s.violation.id === violationId);
      if (matched) return `${matched.number}. ${matched.violation.title}`;
      const fallback = violations.find((v) => v.id === violationId);
      if (fallback) return fallback.title;
      return "Flagged schedule conflict";
    });
  }, [effectiveVerification, orderedSnags, violations]);

  return (
    <AppShell activeTab="loom" headerVariant="compact">
      <div className="space-y-5">
        <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-2 text-[15px]">
          <Link href="/app" className="stitched-link font-medium">
            Week Loom
          </Link>
          <span aria-hidden="true" className="text-ink/70">
            /
          </span>
          <span className="text-ink">
            {patch ? `Fix: ${patch.title}` : isNotFound ? "Fix not found" : "Fix details"}
          </span>
        </nav>

        {patch && patch.status === "superseded" ? (
          <SupersededPatchNotice
            patch={patch}
            patches={patches}
            isSampleMode={isSampleMode}
            headingRef={headingRef}
          />
        ) : patch && planPosition ? (
          <>
            <section className="rounded-xl border-2 border-ink bg-paper p-5 shadow-print sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div data-testid="patch-verification-label">
                  <CareLabel tone={introducesCount > 0 ? "snag" : "healed"}>
                    {verificationLabelText}
                  </CareLabel>
                </div>
                <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-ink/80">
                  <span
                    data-testid="patch-page-position"
                    className="rounded border border-ink/25 bg-cotton px-2 py-0.5 font-semibold text-ink"
                  >
                    {planPosition.positionLabel}
                  </span>
                  {hasEdits ? (
                    <button
                      type="button"
                      data-testid="undo-patch-edits"
                      onClick={() => clearPatchEdits(patch.id)}
                      className="stitched-link cursor-pointer font-mono text-xs font-semibold text-ink"
                    >
                      Undo my edits
                    </button>
                  ) : null}
                  {isSampleMode ? <span>Sandbox</span> : null}
                </div>
              </div>

              <h1
                ref={headingRef}
                tabIndex={-1}
                className="mt-4 font-serif text-3xl leading-tight text-ink outline-none sm:text-4xl"
              >
                {patch.title}
              </h1>

              <p className="mt-2 max-w-[65ch] text-base text-ink/85">{patch.summary}</p>

              <div data-testid="patch-merge-slot" />

              {introducesCount > 0 ? (
                <div
                  data-testid="verification-introduces-warning"
                  className="mt-3 flex items-start gap-2 rounded-lg border-2 border-snag bg-apricot-wash/60 px-3.5 py-2.5 text-snag"
                >
                  <SnagKnotMark className="mt-0.5 h-4 w-4 shrink-0" />
                  <p className="text-[15px] font-semibold text-snag">
                    New problems introduced ({introducesCount}): {introducedItems.join("; ")}
                  </p>
                </div>
              ) : null}
            </section>

            <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
              <StitchPlan
                patch={patch}
                events={loom?.events}
                actionEdits={patchEdits}
                editedActions={hasEdits ? editedPreview?.actions : undefined}
                actionPolicies={hasEdits ? editedPreview?.actionPolicies : undefined}
                approvedActionIds={approvedActionIds}
                onToggleActionApproval={(actionId, approved) =>
                  toggleActionApproval(patch.id, actionId, approved)
                }
                onEditAction={(action, triggerEl) => setEditingTarget({ action, triggerEl })}
              />

              <aside aria-label="Fix context and solved snags" className="space-y-5">
                <div data-testid="patch-preview-slot">
                  <PatchWeekPreview
                    key={patch.id}
                    patch={patch}
                    patches={patches}
                    preview={activePreview}
                    isEdited={hasEdits}
                    loading={loadingPreview}
                    error={previewError}
                    onRetry={() => void fetchPatchPreview(patch.id, { force: true })}
                  />
                </div>

                <section
                  aria-labelledby="problems-this-fixes-heading"
                  className="rounded-xl border-2 border-ink bg-paper p-5 shadow-print"
                >
                  <h2
                    id="problems-this-fixes-heading"
                    className="font-serif text-xl leading-snug text-ink sm:text-2xl"
                  >
                    Problems this fixes
                  </h2>

                  {resolvedItems.length === 0 ? (
                    <p className="mt-3 text-[15px] text-ink/80">
                      No open snags are linked directly to this fix.
                    </p>
                  ) : (
                    <ul className="mt-3 space-y-2.5">
                      {resolvedItems.map((item) => (
                        <li
                          key={item.id}
                          data-resolved-snag={item.id}
                          className="rounded-lg border border-ink/25 bg-cotton p-3 text-[15px]"
                        >
                          <Link href={item.href} className="stitched-link font-semibold">
                            {item.number !== null ? `${item.number}. ${item.title}` : item.title}
                          </Link>
                          {item.severity ? (
                            <span className="mt-1 block font-mono text-xs text-snag">
                              {item.severity} urgency
                            </span>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                <section
                  aria-labelledby="why-this-plan-heading"
                  className="rounded-xl border-2 border-ink bg-paper p-5 shadow-print"
                >
                  <h2
                    id="why-this-plan-heading"
                    className="font-serif text-xl leading-snug text-ink sm:text-2xl"
                  >
                    Why this plan
                  </h2>
                  <p className="mt-2.5 text-[15px] leading-relaxed text-ink/85">{patch.summary}</p>
                  {rationales.length > 0 ? (
                    <ul className="mt-3 space-y-2 border-t border-dashed border-thread pt-3">
                      {rationales.map((reason, idx) => (
                        <li key={`${idx}-${reason}`} className="text-[15px] text-ink/85">
                          {reason}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </section>
              </aside>
            </div>
          </>
        ) : isNotFound ? (
          <section
            data-testid="patch-not-found"
            className="rounded-xl border-2 border-ink bg-paper p-6 shadow-print"
          >
            <h1
              ref={headingRef}
              tabIndex={-1}
              className="font-serif text-3xl leading-tight text-ink outline-none"
            >
              This fix no longer exists.
            </h1>
            <p className="mt-2 max-w-[60ch] text-[15px] text-ink/85">
              It may have been cleared when the sandbox week was reset or expired after a new scan.
            </p>
            <div className="mt-4">
              <Link href="/app" className="stitched-link text-[15px] font-semibold">
                Back to Week Loom
              </Link>
            </div>
          </section>
        ) : isError ? (
          <section
            data-testid="patch-load-error"
            className="rounded-xl border-2 border-snag bg-paper p-6 shadow-print"
          >
            <div className="inline-flex items-center gap-2 font-mono text-xs font-semibold text-snag">
              <SnagKnotMark className="h-4 w-4 shrink-0" />
              <span>Could not load fix</span>
            </div>
            <h1
              ref={headingRef}
              tabIndex={-1}
              className="mt-2 font-serif text-3xl leading-tight text-ink outline-none"
            >
              Could not load this fix
            </h1>
            <p className="mt-2 max-w-[60ch] text-[15px] text-ink/85">{patchError}</p>
            <div className="mt-4 flex flex-wrap items-center gap-3">
              <Button type="button" tone="paper" size="sm" onClick={() => void fetchPatch(patchId)}>
                Try again
              </Button>
              <Link href="/app" className="stitched-link text-[15px] font-semibold">
                Back to Week Loom
              </Link>
            </div>
          </section>
        ) : showSkeleton ? (
          <section
            aria-busy={isLoading || showSkeleton}
            data-testid="patch-loading-skeleton"
            className="rounded-xl border-2 border-ink bg-paper p-6 shadow-print"
          >
            <p className="font-serif text-2xl text-ink">Loading fix...</p>
            <div className="mt-4 space-y-3" aria-hidden="true">
              <div className="h-5 w-1/3 rounded bg-cotton" />
              <div className="h-9 w-2/3 rounded bg-cotton" />
              <div className="h-24 w-full rounded bg-cotton" />
            </div>
          </section>
        ) : null}
      </div>

      {patch && editingTarget ? (
        <ActionEditDialog
          patchId={patch.id}
          action={editingTarget.action}
          existingPatchEdits={patchEdits}
          returnFocusEl={editingTarget.triggerEl}
          onTestEdits={previewPatchEdits}
          onApply={(actionId, fields, nextPreview) => {
            applyActionEdit(patch.id, actionId, fields, nextPreview);
            setEditingTarget(null);
          }}
          onClose={() => setEditingTarget(null)}
        />
      ) : null}
    </AppShell>
  );
}
