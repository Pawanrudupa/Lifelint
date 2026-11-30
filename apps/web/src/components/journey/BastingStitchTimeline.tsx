"use client";

import React, { useState } from "react";
import type { Violation } from "@contracts/types";
import { SnagKnotMark } from "@/components/RisoIllustrations";

interface CrossCheckItem {
  id: string;
  mailSnippet: string;
  calendarState: string;
  statusLabel: string;
}

function buildCrossChecks(violations: Violation[]): CrossCheckItem[] {
  const promise = violations.find((v) => v.invariant === "PROMISE_HAS_SLOT");
  const overlap = violations.find((v) => v.invariant === "NO_OVERLAP");
  const dateMismatch = violations.find((v) => v.invariant === "DATE_DISAGREEMENT");

  return [
    {
      id: "promise",
      mailSnippet: promise?.evidence[0]?.quote ?? "Rohan email: send the logo pack by Friday 17:00",
      calendarState: "Calendar: 0h blocked before Fri 17:00",
      statusLabel: "3h work block missing",
    },
    {
      id: "overlap",
      mailSnippet: overlap ? "Client call with Rohan (Wed 15:30–16:30)" : "Client call Wednesday",
      calendarState: "Club sync scheduled Wed 15:00–16:00",
      statusLabel: "30m double-booked",
    },
    {
      id: "disagreement",
      mailSnippet: dateMismatch?.evidence[0]?.quote ?? "Prof. Mehta: review moved to Thu 11:00 AM",
      calendarState: "Calendar event still sits on Fri 11:00 AM",
      statusLabel: "Calendar out of sync",
    },
  ];
}

export function BastingStitchTimeline({ violations }: { violations: Violation[] }) {
  const items = buildCrossChecks(violations);
  const [selectedId, setSelectedId] = useState<string>(items[0].id);

  return (
    <div
      className="mt-5 rounded-lg border-2 border-ink bg-paper p-4 shadow-print"
      aria-label="Mail and calendar thread cross-checks"
    >
      <div className="flex flex-wrap items-center justify-between gap-2 pb-2.5 border-b border-ink/20">
        <span className="font-mono text-xs font-semibold uppercase tracking-[0.08em] text-ink">
          Cross-check loom · select a thread
        </span>
        <span className="font-mono text-xs text-apricot-deep">Sample week · Mail vs. Calendar</span>
      </div>

      <ul className="mt-3 space-y-2.5">
        {items.map((item) => {
          const active = item.id === selectedId;
          return (
            <li key={item.id}>
              <button
                type="button"
                onClick={() => setSelectedId(item.id)}
                aria-pressed={active}
                className={`w-full rounded border-2 p-2.5 text-left transition-colors duration-150 ${
                  active
                    ? "border-snag bg-apricot-wash/60 shadow-print"
                    : "border-thread bg-cotton/70 hover:border-ink/60"
                }`}
              >
                <div className="grid grid-cols-1 items-center gap-2 sm:grid-cols-11">
                  <div className="sm:col-span-5">
                    <div className="font-mono text-xs uppercase tracking-wider text-ink/70">
                      Mail note
                    </div>
                    <div className="text-[15px] font-medium leading-snug text-ink">
                      {item.mailSnippet}
                    </div>
                  </div>

                  {/* Stitched SVG basting link */}
                  <div
                    className="hidden items-center justify-center sm:col-span-1 sm:flex"
                    aria-hidden="true"
                  >
                    <svg viewBox="0 0 36 16" className="h-4 w-9" fill="none">
                      <path
                        d="M2 8 Q18 2 34 8"
                        stroke={active ? "var(--snag)" : "var(--apricot-deep)"}
                        strokeWidth="2"
                        strokeDasharray={active ? "none" : "4 3"}
                      />
                      <circle
                        cx="18"
                        cy="5"
                        r="3"
                        fill={active ? "var(--snag)" : "var(--apricot)"}
                        stroke="var(--ink)"
                        strokeWidth="1.2"
                      />
                    </svg>
                  </div>

                  <div className="sm:col-span-5">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <span className="font-mono text-xs uppercase tracking-wider text-ink/70">
                        Calendar check
                      </span>
                      <span className="inline-flex items-center gap-1 rounded border border-snag/40 bg-paper px-1.5 py-0.5 font-mono text-xs font-semibold text-snag">
                        <SnagKnotMark className="h-3 w-3 shrink-0" />
                        <span>{item.statusLabel}</span>
                      </span>
                    </div>
                    <div className="mt-0.5 text-[15px] font-medium leading-snug text-ink">
                      {item.calendarState}
                    </div>
                  </div>
                </div>
              </button>
            </li>
          );
        })}
      </ul>
    </div>
  );
}
