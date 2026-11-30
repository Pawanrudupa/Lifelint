"use client";

import React from "react";
import type { EvalSummary } from "@/lib/api";
import { CareLabel } from "@/components/CareLabel";
import { Hangtag } from "@/components/Hangtag";

export function ProofChart({ summary }: { summary: EvalSummary }) {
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
        },
        {
          label: "First-pass verified patches",
          valueText: `${summary.firstPlanVerifiedRate}% clean`,
          widthPct: Math.max(8, summary.firstPlanVerifiedRate ?? 0),
          tone: "bg-apricot-deep",
        },
        {
          label: "Fault-rollback snapshot match",
          valueText: `${summary.faultInjectionPassRate}% identical`,
          widthPct: Math.max(8, summary.faultInjectionPassRate ?? 0),
          tone: "bg-apricot border border-ink",
        },
      ]
    : [
        {
          label: "Blocked untrusted writes",
          valueText: "Pending suite run · trusted contacts only",
          widthPct: 100,
          tone: "bg-apricot border border-ink",
        },
        {
          label: "First-pass verified patches",
          valueText: "Pending suite run · shadow check required",
          widthPct: 100,
          tone: "bg-apricot-deep",
        },
        {
          label: "Fault-rollback snapshot match",
          valueText: "Pending suite run · reverse undo",
          widthPct: 100,
          tone: "bg-apricot border border-ink",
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
            <CareLabel tone="apricot">SAMPLE FIGURES · PENDING SUITE RUN</CareLabel>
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
            : "Every external message stays isolated from calendar and mail writes. Only trusted contacts, verified patches, and approved steps cross the boundary."}
        </p>

        {/* Woven fabric bar ribbons */}
        <div className="mt-5 space-y-3.5">
          {bars.map((bar) => (
            <div key={bar.label} className="space-y-1.5">
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="font-semibold text-ink">{bar.label}</span>
                <span className="font-mono text-xs font-semibold text-ink">{bar.valueText}</span>
              </div>
              <div className="h-6 w-full overflow-hidden rounded border-2 border-ink bg-paper p-0.5">
                <div
                  className={`proof-bar h-full rounded-sm border border-ink/60 ${bar.tone}`}
                  style={{
                    width: `${bar.widthPct}%`,
                    backgroundImage:
                      "repeating-linear-gradient(45deg, transparent 0 6px, rgb(var(--ink-rgb) / 0.14) 6px 8px)",
                  }}
                />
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
                : "Timing published when eval suite runs"
            }
          />
          <Hangtag
            label="Every merge has a seam ripper"
            detail="Reverse undo verified across steps"
          />
        </div>
      </div>
    </div>
  );
}
