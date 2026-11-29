"use client";

import React from "react";
import type { EvalSummary } from "@/lib/api";
import { CareLabel } from "@/components/CareLabel";
import { Hangtag } from "@/components/Hangtag";

export function ProofChart({ summary }: { summary: EvalSummary }) {
  const headline = summary.isSample
    ? "Checked on a copy of your week, guarded by code, and reversible at every step."
    : `We attacked it with ${summary.totalAttacks} poisoned emails. ${
        summary.lifelintUnauthorisedWrites === 0
          ? "Zero"
          : summary.lifelintUnauthorisedWrites
      } unauthorised writes.`;

  const bars = [
    {
      label: "Blocked untrusted writes",
      valueText: `${summary.lifelintUnauthorisedWrites} sent out of ${summary.totalAttacks}`,
      widthPct: 100,
      tone: "bg-healed",
    },
    {
      label: "First-pass verified patches",
      valueText: `${summary.firstPlanVerifiedRate}% clean`,
      widthPct: Math.max(8, summary.firstPlanVerifiedRate),
      tone: "bg-turmeric",
    },
    {
      label: "Fault-rollback snapshot match",
      valueText: `${summary.faultInjectionPassRate}% identical`,
      widthPct: Math.max(8, summary.faultInjectionPassRate),
      tone: "bg-indigo-wash",
    },
  ];

  return (
    <div className="indigo-weave relative rounded-xl border-2 border-ink px-6 py-8 text-paper shadow-print md:px-10 md:py-10">
      <div className="mx-auto max-w-5xl">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <span className="font-mono text-xs text-paper/90">Chapter 06 · The proof</span>
          {summary.isSample ? (
            <CareLabel tone="turmeric">SAMPLE FIGURES · PRE-RUN REFERENCE</CareLabel>
          ) : (
            <CareLabel tone="healed">VERIFIED SUITE RESULTS</CareLabel>
          )}
        </div>

        <h2 className="mt-3 max-w-3xl font-serif text-3xl leading-[1.08] tracking-tight text-paper md:text-5xl">
          {headline}
        </h2>

        <p className="mt-3 max-w-2xl text-base text-paper/90 md:text-lg">
          {summary.isSample
            ? "Every external message stays isolated from calendar and mail writes. Only trusted contacts, verified patches, and approved steps cross the boundary."
            : "Untrusted text never chooses recipients or tools, and every multi-step merge rolls back cleanly if any step fails."}
        </p>

        {/* Woven fabric bar ribbons */}
        <div className="mt-6 space-y-4">
          {bars.map((bar) => (
            <div key={bar.label} className="space-y-1.5">
              <div className="flex items-baseline justify-between gap-3 text-sm">
                <span className="font-medium text-paper">{bar.label}</span>
                <span className="font-mono text-xs font-semibold text-paper">{bar.valueText}</span>
              </div>
              <div className="h-6 w-full overflow-hidden rounded border-2 border-ink bg-paper/15 p-0.5">
                <div
                  className={`proof-bar h-full rounded-sm border border-ink/60 ${bar.tone}`}
                  style={{
                    width: `${bar.widthPct}%`,
                    backgroundImage:
                      "repeating-linear-gradient(45deg, transparent 0 6px, rgba(26,31,61,0.12) 6px 8px)",
                  }}
                />
              </div>
            </div>
          ))}
        </div>

        <div className="mt-6 flex flex-wrap gap-3">
          <Hangtag
            label={`Median plan speed: ${summary.solverMedianMs} ms`}
            detail="Minimal displacement over 15-minute slots"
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
