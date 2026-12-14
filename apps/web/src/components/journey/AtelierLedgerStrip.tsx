"use client";

import React, { useState } from "react";
import type { LoomResponse } from "@contracts/types";

export function AtelierLedgerStrip({ loom }: { loom: LoomResponse }) {
  const [view, setView] = useState<"after" | "before">("after");
  const openCount = loom.violations.length;
  const highCount = loom.violations.filter((v) => v.severity === "high").length;

  const stats =
    view === "after"
      ? [
          {
            value: `${loom.score} → 100`,
            label: "Sample week health",
            detail: "Sample cumulative stitch plan",
          },
          {
            value: `${openCount} / ${openCount}`,
            label: "Sample snags resolved",
            detail: `${highCount} urgent commitments protected`,
          },
          {
            value: "20 sec",
            label: "Settle guard on mail",
            detail: "Default cancel window before send fires",
          },
          {
            value: "0",
            label: "Unapproved writes",
            detail: "Policy rule: trusted contacts only",
          },
        ]
      : [
          {
            value: String(loom.score),
            label: "Starting week health",
            detail: "Unchecked mail vs. calendar drift",
          },
          {
            value: `${openCount}`,
            label: "Active snags spotted",
            detail: `${highCount} high-urgency deadlines or overlaps`,
          },
          {
            value: `${loom.commitments.length}`,
            label: "Tracked commitments",
            detail: "Promises, renewals, travel & dates",
          },
          {
            value: "1",
            label: "Flagged suspicious note",
            detail: "Quarantined before graph build",
          },
        ];

  return (
    <section
      aria-label="Sample week ledger"
      className="relative z-10 mx-auto max-w-6xl px-4 pb-6 sm:px-6 md:px-10"
    >
      <div className="ledger-grid rounded-2xl border-2 border-ink px-5 py-6 shadow-print sm:px-8 sm:py-8">
        <div
          data-scroll-reveal="text"
          className="flex flex-wrap items-center justify-between gap-4 border-b border-ink/15 pb-4"
        >
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-2 rounded-full border border-ink bg-apricot px-3 py-1 font-mono text-xs font-semibold uppercase tracking-[0.08em] text-ink">
              SAMPLE WEEK · DEC 01
            </span>
            <span className="font-mono text-xs text-ink/80">
              Sample figures comparing Meera&apos;s raw inbox against one mended scan
            </span>
          </div>

          <div
            role="group"
            aria-label="Ledger state comparison"
            className="inline-flex rounded-full border border-ink/25 bg-cotton p-1"
          >
            <button
              type="button"
              onClick={() => setView("before")}
              aria-pressed={view === "before"}
              className={`rounded-full border px-3 py-1 font-mono text-xs font-semibold transition-colors ${
                view === "before"
                  ? "border-ink bg-paper text-ink shadow-print"
                  : "border-transparent text-ink/75 hover:text-ink"
              }`}
            >
              Before scan
            </button>
            <button
              type="button"
              onClick={() => setView("after")}
              aria-pressed={view === "after"}
              className={`rounded-full border px-3 py-1 font-mono text-xs font-semibold transition-colors ${
                view === "after"
                  ? "border-ink bg-apricot text-ink shadow-print"
                  : "border-transparent text-ink/75 hover:text-ink"
              }`}
            >
              After fixes
            </button>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {stats.map((item) => (
            <div
              key={item.label}
              data-scroll-reveal="text"
              className="rounded-lg border border-ink/20 bg-cotton/70 p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-ink/50 hover:bg-cotton"
            >
              <div className="font-serif text-3xl tracking-tight text-apricot-deep sm:text-4xl">
                {item.value}
              </div>
              <div className="mt-1 font-mono text-xs font-semibold uppercase tracking-[0.06em] text-ink">
                {item.label}
              </div>
              <div className="mt-1 text-[15px] leading-snug text-ink/75">{item.detail}</div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
