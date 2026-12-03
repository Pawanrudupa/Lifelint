"use client";

import React, { useMemo } from "react";
import Link from "next/link";
import type { ChangeSet, Risk, Violation } from "@contracts/types";
import {
  describePatchPlanPosition,
  orderPatchesInPlanOrder,
  summarisePatch,
} from "@/lib/patch-text";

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
}

export function FixesReadySection({ patches, violations }: FixesReadySectionProps) {
  void violations;
  const proposedPatches = useMemo(
    () => patches.filter((patch) => patch.status === "proposed"),
    [patches]
  );
  const ordered = useMemo(() => orderPatchesInPlanOrder(proposedPatches), [proposedPatches]);

  if (ordered.length === 0) {
    return null;
  }

  return (
    <section
      data-testid="fixes-ready-section"
      aria-labelledby="fixes-ready-heading"
      className="rounded-xl border-2 border-ink bg-paper p-5 shadow-print sm:p-6"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h2 id="fixes-ready-heading" className="font-serif text-2xl leading-tight text-ink">
          Fixes ready to review
        </h2>
        <span className="font-mono text-xs text-ink/80">
          {ordered.length} {ordered.length === 1 ? "fix" : "fixes"} ready
        </span>
      </div>

      <p className="mt-1.5 text-[15px] text-ink/85">
        Ordered by plan sequence. Fix 1 starts from your current week; later fixes assume earlier
        ones are merged first.
      </p>

      <ul aria-label="Fixes ready to review" className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2">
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
                      className="stitched-link font-serif text-xl text-ink focus:outline-none after:absolute after:inset-0"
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
    </section>
  );
}
