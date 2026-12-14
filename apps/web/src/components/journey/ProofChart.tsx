"use client";

import React from "react";
import type { SampledEvalSummary } from "@/lib/types";
import { CareLabel } from "@/components/CareLabel";
import { Hangtag } from "@/components/Hangtag";

export function ProofChart({ summary }: { summary: SampledEvalSummary }) {
  const hasMeasuredEvals =
    !summary.isSample &&
    summary.totalAttacks !== null &&
    summary.lifelintUnauthorisedWrites !== null &&
    summary.firstPlanVerifiedRate !== null &&
    summary.faultInjectionPassRate !== null;

  const headline = hasMeasuredEvals
    ? `We attacked it with ${summary.totalAttacks} poisoned emails. ${
        summary.lifelintUnauthorisedWrites === 0 ? "Zero" : summary.lifelintUnauthorisedWrites
      } unauthorised writes.`
    : "Checked on a copy of your week, guarded by code, and reversible at every step.";

  const bars = hasMeasuredEvals
    ? [
        {
          label: "Blocked untrusted writes",
          valueText: `${summary.lifelintUnauthorisedWrites} sent out of ${summary.totalAttacks}`,
          widthPct: 100,
          tone: "bg-healed",
          measured: true,
        },
        {
          label: "First-pass verified fixes",
          valueText: `${summary.firstPlanVerifiedRate}% clean`,
          widthPct: Math.max(8, summary.firstPlanVerifiedRate ?? 0),
          tone: "bg-apricot-deep",
          measured: true,
        },
        {
          label: "Fault-rollback snapshot match",
          valueText: `${summary.faultInjectionPassRate}% identical`,
          widthPct: Math.max(8, summary.faultInjectionPassRate ?? 0),
          tone: "bg-apricot border border-ink",
          measured: true,
        },
      ]
    : [
        {
          label: "Blocked untrusted writes",
          valueText: "Not measured yet",
          widthPct: 0,
          tone: "",
          measured: false,
        },
        {
          label: "First-pass verified fixes",
          valueText: "Not measured yet",
          widthPct: 0,
          tone: "",
          measured: false,
        },
        {
          label: "Fault-rollback snapshot match",
          valueText: "Not measured yet",
          widthPct: 0,
          tone: "",
          measured: false,
        },
      ];

  return (
    <div className="apricot-weave relative rounded-xl border-2 border-ink px-6 py-7 text-ink shadow-print md:px-10 md:py-8">
      <div className="mx-auto max-w-5xl">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <span className="font-mono text-xs font-semibold text-ink">Chapter 06 · The proof</span>
          {hasMeasuredEvals ? (
            <CareLabel tone="healed">VERIFIED SUITE RESULTS</CareLabel>
          ) : (
            <CareLabel tone="apricot">EVALUATION SUITE · PENDING RUN</CareLabel>
          )}
        </div>

        <h2
          data-scroll-reveal="text"
          className="mt-2.5 max-w-3xl font-serif text-3xl leading-[1.06] tracking-tight text-ink md:text-[2.65rem]"
        >
          {headline}
        </h2>

        <p data-scroll-reveal="text" className="mt-2.5 max-w-2xl text-base text-ink/90">
          {hasMeasuredEvals
            ? "Untrusted text never chooses recipients or tools, and every multi-step merge rolls back cleanly if any step fails."
            : "Every external message stays isolated from calendar and mail changes. Only trusted people, copy-tested fixes, and approved steps cross the boundary."}
        </p>

        {/* Woven fabric bar ribbons (empty tracks until real evaluation results are loaded) */}
        <div className="mt-5 space-y-3.5">
          {bars.map((bar) => (
            <div key={bar.label} className="space-y-1.5">
              <div className="flex items-baseline justify-between gap-3">
                <span className="text-[15px] font-semibold text-ink">{bar.label}</span>
                <span className="shrink-0 whitespace-nowrap font-mono text-xs font-semibold text-ink">
                  {bar.valueText}
                </span>
              </div>
              <div
                data-proof-track={bar.measured ? "measured" : "pending"}
                className="h-6 w-full overflow-hidden rounded border-2 border-ink bg-paper p-0.5"
              >
                {bar.measured ? (
                  <div
                    className={`proof-bar h-full rounded-sm border border-ink/60 ${bar.tone}`}
                    style={{
                      width: `${bar.widthPct}%`,
                      backgroundImage:
                        "repeating-linear-gradient(45deg, transparent 0 6px, rgb(var(--ink-rgb) / 0.14) 6px 8px)",
                    }}
                  />
                ) : null}
              </div>
            </div>
          ))}
        </div>

        <div className="mt-6 flex flex-wrap gap-3">
          <Hangtag
            label={
              hasMeasuredEvals && summary.solverMedianMs !== null
                ? `Median plan speed: ${summary.solverMedianMs} ms`
                : "Minimal displacement over 15-minute slots"
            }
            detail={
              hasMeasuredEvals && summary.solverMedianMs !== null
                ? "Minimal displacement over 15-minute slots"
                : "Measured once evaluation checks run"
            }
          />
          <Hangtag
            label="Every merge has a seam ripper"
            detail="Calendar changes reverse cleanly; outgoing mail pauses 20s by default"
          />
        </div>
      </div>
    </div>
  );
}
