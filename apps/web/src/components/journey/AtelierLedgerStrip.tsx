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
            label: "Week health score",
            detail: "Cumulative verified stitch plan",
          },
          {
            value: `${openCount} / ${openCount}`,
            label: "Snags resolved cleanly",
            detail: `${highCount} urgent commitments protected`,
          },
          {
            value: "20 sec",
            label: "Settle guard on mail",
            detail: "Cancel window before send fires",
          },
          {
            value: "0",
            label: "Unapproved writes",
            detail: "Trusted contacts only",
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
      aria-label="Week ledger metrics"
      className="relative z-10 mx-auto max-w-6xl px-4 pb-10 sm:px-6 md:px-10"
    >
      <div className="ledger-grid rounded-2xl border-2 border-ink px-5 py-6 text-paper shadow-print sm:px-8 sm:py-8">
        <div
          data-scroll-reveal="text"
          className="flex flex-wrap items-center justify-between gap-4 border-b border-paper/15 pb-4"
        >
          <div className="flex flex-wrap items-center gap-3">
            <span className="inline-flex items-center gap-2 rounded-full border border-apricot bg-apricot px-3 py-1 font-mono text-[11px] font-semibold uppercase tracking-[0.08em] text-ink">
              WEEK LEDGER · DEC 01
            </span>
            <span className="font-mono text-xs text-paper/85">
              Compare Meera&apos;s raw inbox against one mended scan
            </span>
          </div>

          <div
            role="group"
            aria-label="Ledger state comparison"
            className="inline-flex rounded-full border border-paper/30 bg-ink p-1"
          >
            <button
              type="button"
              onClick={() => setView("before")}
              aria-pressed={view === "before"}
              className={`rounded-full px-3 py-1 font-mono text-[11px] font-semibold transition-colors ${
                view === "before"
                  ? "bg-turmeric text-ink"
                  : "text-paper/80 hover:text-paper"
              }`}
            >
              Before scan
            </button>
            <button
              type="button"
              onClick={() => setView("after")}
              aria-pressed={view === "after"}
              className={`rounded-full px-3 py-1 font-mono text-[11px] font-semibold transition-colors ${
                view === "after"
                  ? "bg-apricot text-ink"
                  : "text-paper/80 hover:text-paper"
              }`}
            >
              After patches
            </button>
          </div>
        </div>

        <div className="mt-5 grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
          {stats.map((item) => (
            <div
              key={item.label}
              data-scroll-reveal="text"
              className="rounded-lg border border-paper/20 bg-paper/[0.04] p-4 transition-all duration-200 hover:-translate-y-0.5 hover:border-apricot/80 hover:bg-paper/[0.08]"
            >
              <div className="font-serif text-3xl tracking-tight text-apricot sm:text-4xl">
                {item.value}
              </div>
              <div className="mt-1 font-mono text-xs font-semibold uppercase tracking-[0.06em] text-paper">
                {item.label}
              </div>
              <div className="mt-1 text-xs text-paper/75">{item.detail}</div>
            </div>
          ))}
        </div>
      </div>
    </section>
  );
}
