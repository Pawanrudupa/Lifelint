"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import cn from "clsx";
import type { ChangeSet, Commitment, PeopleDisplayMap } from "@contracts/types";
import { CareLabel } from "@/components/CareLabel";
import { SnagKnotMark } from "@/components/RisoIllustrations";
import { ErrorState } from "@/components/app/states";
import { Button } from "@/components/ui/Button";
import { describePatchPlanPosition, patchForViolation } from "@/lib/patch-text";
import { getCounterpartyForViolation } from "@/lib/people";
import { formatSnagEvidence, formatSnagLabels, type PlacedSnag } from "@/lib/snags";
import { describePlainError, plainMessage } from "@/lib/view-state";

interface SnagRailProps {
  hasScanned: boolean;
  snags: readonly PlacedSnag[];
  commitments?: readonly Commitment[];
  peopleById?: PeopleDisplayMap;
  patches?: readonly ChangeSet[];
  planningPatches?: boolean;
  planAnnouncement?: string;
  planError?: unknown | null;
  onPlanFixes?: () => void;
  selectedViolationId: string | null;
  onSelectViolation: (violationId: string | null) => void;
  onShowViolationWeek?: (violation: PlacedSnag["violation"]) => void;
  loadingWeek?: boolean;
}

export function SnagRail({
  hasScanned,
  snags,
  commitments = [],
  peopleById,
  patches = [],
  planningPatches = false,
  planAnnouncement = "",
  planError = null,
  onPlanFixes,
  selectedViolationId,
  onSelectViolation,
  onShowViolationWeek,
  loadingWeek = false,
}: SnagRailProps) {
  const [rovingViolationId, setRovingViolationId] = useState<string | null>(null);
  const cardButtonRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const planErrorRef = useRef<HTMLDivElement | null>(null);
  const hadPlanErrorRef = useRef(false);

  useEffect(() => {
    if (planError) {
      hadPlanErrorRef.current = true;
      planErrorRef.current?.focus({ preventScroll: true });
    } else if (hadPlanErrorRef.current) {
      hadPlanErrorRef.current = false;
      document.getElementById("plan-fixes-button")?.focus({ preventScroll: true });
    }
  }, [planError]);

  const effectiveRovingId = useMemo(() => {
    if (rovingViolationId && snags.some((s) => s.violation.id === rovingViolationId)) {
      return rovingViolationId;
    }
    if (selectedViolationId && snags.some((s) => s.violation.id === selectedViolationId)) {
      return selectedViolationId;
    }
    return snags[0]?.violation.id ?? null;
  }, [rovingViolationId, selectedViolationId, snags]);

  const selectedSnagIndex = useMemo(
    () => snags.findIndex((s) => s.violation.id === selectedViolationId),
    [snags, selectedViolationId]
  );

  const selectedAnnouncement = useMemo(() => {
    if (selectedSnagIndex === -1) return null;
    const snag = snags[selectedSnagIndex]!;
    return formatSnagLabels(snag, snags.length).liveAnnouncement;
  }, [selectedSnagIndex, snags]);

  function focusRailButton(violationId: string) {
    setRovingViolationId(violationId);
    cardButtonRefs.current[violationId]?.focus();
  }

  function handleListKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, index: number) {
    if (snags.length === 0) return;
    if (event.key === "ArrowDown") {
      event.preventDefault();
      const next = snags[Math.min(snags.length - 1, index + 1)];
      if (next) focusRailButton(next.violation.id);
    } else if (event.key === "ArrowUp") {
      event.preventDefault();
      const prev = snags[Math.max(0, index - 1)];
      if (prev) focusRailButton(prev.violation.id);
    } else if (event.key === "Home") {
      event.preventDefault();
      const first = snags[0];
      if (first) focusRailButton(first.violation.id);
    } else if (event.key === "End") {
      event.preventDefault();
      const last = snags[snags.length - 1];
      if (last) focusRailButton(last.violation.id);
    } else if (event.key === "Escape" && selectedViolationId) {
      event.preventDefault();
      onSelectViolation(null);
    }
  }

  const activeCount = snags.filter((s) => s.isActive).length;

  return (
    <aside
      data-testid="loom-rail"
      aria-label="Snags"
      className="w-full rounded-xl border-2 border-ink bg-paper p-4 shadow-print sm:p-5"
    >
      <div className="border-b border-ink/15 pb-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h2 className="font-serif text-xl leading-tight text-ink sm:text-2xl">
            Snags ({hasScanned ? snags.length : 0})
          </h2>
          <CareLabel
            tone={!hasScanned ? "apricot" : activeCount > 0 ? "snag" : "healed"}
            className="px-3 py-1.5 pl-4"
          >
            {!hasScanned ? "WAITING" : activeCount > 0 ? `${activeCount} OPEN` : "ALL CLEAR"}
          </CareLabel>
        </div>

        {hasScanned && activeCount > 0 && onPlanFixes ? (
          <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
            <Button
              id="plan-fixes-button"
              data-testid="plan-fixes-button"
              type="button"
              tone="primary"
              size="sm"
              disabled={planningPatches}
              aria-busy={planningPatches}
              onClick={onPlanFixes}
            >
              {planningPatches ? "Planning fixes..." : "Plan fixes"}
            </Button>
            <span className="font-mono text-xs text-ink/80">
              {patches.length > 0
                ? `${patches.length} ${patches.length === 1 ? "fix" : "fixes"} ready`
                : "No plan yet"}
            </span>
            <span
              role="status"
              aria-live="polite"
              data-testid="plan-live-status"
              className="sr-only"
            >
              {planAnnouncement}
            </span>
          </div>
        ) : null}

        {planError ? (
          <ErrorState
            compact
            announce
            containerRef={planErrorRef}
            testId="plan-error-state"
            retryTestId="plan-retry-button"
            label="Could not plan fixes"
            message={plainMessage(planError)}
            developerDetail={describePlainError(planError).developerDetail}
            onRetry={onPlanFixes}
            className="mt-3"
          />
        ) : null}
      </div>

      {!hasScanned ? (
        <p className="mt-3 text-[15px] text-ink">No scan yet. Press Scan my week.</p>
      ) : snags.length === 0 ? (
        <p className="mt-3 text-[15px] text-ink">Nothing is snagging. Your week adds up.</p>
      ) : (
        <>
          <div
            role="status"
            aria-live="polite"
            data-testid="snag-live-strip"
            className="mt-3 rounded-lg border border-ink/25 bg-cotton/75 px-3 py-2 text-ink"
          >
            <p className="text-[15px] leading-snug text-ink">
              {selectedAnnouncement ??
                "Select a snag pin or card below to highlight it on the week."}
            </p>
          </div>

          <ol aria-label="Open commitment snags" className="mt-3 space-y-3">
            {snags.map((snag, index) => {
              const { violation, anchor, isActive } = snag;
              const isSelected = selectedViolationId === violation.id;
              const isTabTarget = effectiveRovingId === violation.id;
              const labels = formatSnagLabels(snag, snags.length);
              const evidence = formatSnagEvidence(violation);
              const matchingPatch = patchForViolation(patches, violation.id);
              const matchingPlanPos = matchingPatch
                ? describePatchPlanPosition(matchingPatch, patches)
                : null;
              const counterpartyName = getCounterpartyForViolation(
                violation,
                commitments,
                peopleById
              );
              const threadHeightClass =
                violation.severity === "high"
                  ? "h-[3px]"
                  : violation.severity === "medium"
                    ? "h-[2px]"
                    : "h-[1px]";

              return (
                <li key={violation.id} data-snag-rail-item={violation.id} className="text-[15px]">
                  <div
                    data-snag-card={violation.id}
                    className={cn(
                      "care-label relative p-3.5 pl-4",
                      isActive ? "bg-paper text-ink" : "bg-cotton/90 text-ink/80",
                      isSelected
                        ? "border-2 border-ink ring-2 ring-apricot-deep ring-offset-1 ring-offset-cotton shadow-print"
                        : "has-[>button:focus-visible]:ring-2 has-[>button:focus-visible]:ring-apricot-deep has-[>button:focus-visible]:ring-offset-1 has-[>button:focus-visible]:ring-offset-cotton"
                    )}
                  >
                    {/* Visual thread weight encoding severity: 3px high, 2px medium, 1px low */}
                    <div
                      aria-hidden="true"
                      data-severity-thread={violation.severity}
                      className={cn(
                        "mb-2 w-full rounded-full",
                        threadHeightClass,
                        isActive ? "bg-snag" : "bg-ink/35"
                      )}
                    />

                    <button
                      ref={(el) => {
                        cardButtonRefs.current[violation.id] = el;
                      }}
                      type="button"
                      tabIndex={isTabTarget ? 0 : -1}
                      aria-label={labels.railAriaLabel}
                      aria-pressed={isSelected}
                      onClick={() => onSelectViolation(violation.id)}
                      onFocus={() => setRovingViolationId(violation.id)}
                      onKeyDown={(e) => handleListKeyDown(e, index)}
                      className="flex w-full cursor-pointer items-start gap-2 text-left focus:outline-none after:absolute after:inset-0"
                    >
                      <span className="font-sans text-[15px] font-semibold leading-snug text-ink">
                        {labels.titleWithNumber}
                      </span>
                    </button>

                    <div className="mt-1.5 flex flex-wrap items-center gap-2 font-mono text-xs">
                      <span
                        className={cn(
                          "inline-flex items-center gap-1 rounded border px-1.5 py-0.5 font-semibold",
                          isActive
                            ? "border-snag/45 bg-paper text-snag"
                            : "border-ink/30 bg-cotton text-ink/80"
                        )}
                      >
                        <SnagKnotMark className="h-3 w-3 shrink-0" />
                        <span>{violation.severity} urgency</span>
                      </span>

                      <span className="text-ink/80">
                        {anchor.dueLabel ? `Due ${anchor.dueLabel}` : "No due date"}
                      </span>

                      {counterpartyName ? (
                        <span data-snag-counterparty={violation.id} className="text-ink/85">
                          With {counterpartyName}
                        </span>
                      ) : null}

                      {!isActive ? (
                        <span className="rounded border border-ink/25 bg-cotton px-1.5 py-0.5 text-ink/80">
                          {violation.status}
                        </span>
                      ) : null}
                    </div>

                    <p className="mt-2 text-[15px] leading-snug text-ink/85">
                      {violation.explanation}
                    </p>

                    {evidence ? (
                      <div className="mt-2 border-t border-dashed border-thread pt-2">
                        <span className="block font-mono text-xs text-ink/80">
                          {evidence.attribution}
                        </span>
                        {evidence.quote ? (
                          <blockquote className="mt-1 border-l-2 border-thread pl-2.5 text-[14px] italic leading-snug text-ink/85">
                            “{evidence.quote}”
                          </blockquote>
                        ) : null}
                      </div>
                    ) : null}

                    {anchor.status === "unanchored" ? (
                      <div className="mt-2 flex flex-wrap items-center gap-2">
                        <span
                          data-testid={`unanchored-note-${violation.id}`}
                          className="inline-block rounded border border-ink/25 bg-cotton px-2 py-0.5 font-mono text-xs text-ink"
                        >
                          Not on this week&apos;s grid: {anchor.reason}
                        </span>
                        {anchor.reason === "outside this week" &&
                        violation.dueAt &&
                        onShowViolationWeek ? (
                          <Button
                            type="button"
                            tone="paper"
                            size="sm"
                            disabled={loadingWeek}
                            aria-busy={loadingWeek}
                            data-show-week-for={violation.id}
                            onClick={() => onShowViolationWeek(violation)}
                            className="relative z-10"
                          >
                            Show this week
                          </Button>
                        ) : null}
                      </div>
                    ) : null}

                    {matchingPatch && matchingPlanPos ? (
                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-t border-dashed border-thread pt-2">
                        <Link
                          href={`/app/patch/${encodeURIComponent(matchingPatch.id)}`}
                          data-see-fix-for={violation.id}
                          className="stitched-link relative z-10 inline-flex items-center text-[15px] font-semibold"
                        >
                          See the fix
                        </Link>
                        <span className="font-mono text-xs text-ink/80">
                          {matchingPlanPos.positionLabel} · Score{" "}
                          {matchingPatch.verification.scoreBefore} to{" "}
                          {matchingPatch.verification.scoreAfter}
                        </span>
                      </div>
                    ) : patches.length === 0 && isActive ? (
                      <div className="mt-2.5 border-t border-dashed border-thread pt-2">
                        <span
                          data-plan-prompt-for={violation.id}
                          className="font-mono text-xs text-ink/80"
                        >
                          Plan fixes to see a fix for this snag.
                        </span>
                      </div>
                    ) : null}
                  </div>
                </li>
              );
            })}
          </ol>
        </>
      )}
    </aside>
  );
}
