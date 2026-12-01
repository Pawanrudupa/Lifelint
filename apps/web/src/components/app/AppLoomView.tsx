"use client";

import React, { useEffect } from "react";
import { CareLabel } from "@/components/CareLabel";
import { SnagKnotMark } from "@/components/RisoIllustrations";
import { AppShell } from "@/components/app/AppShell";
import { WeekLoom } from "@/components/app/WeekLoom";
import { useLoomStore } from "@/store/loomStore";

export function AppLoomView() {
  const hasScanned = useLoomStore((s) => s.hasScanned);
  const loadingWorkspace = useLoomStore((s) => s.loadingWorkspace);
  const isSampleMode = useLoomStore((s) => s.isSampleMode);
  const loom = useLoomStore((s) => s.loom);
  const violations = useLoomStore((s) => s.violations);
  const patches = useLoomStore((s) => s.patches);
  const selectedEventId = useLoomStore((s) => s.selectedEventId);
  const selectEvent = useLoomStore((s) => s.selectEvent);
  const loadWorkspace = useLoomStore((s) => s.loadWorkspace);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  const openViolations = violations.filter(
    (violation) => violation.status === "open" || violation.status === "patched"
  );
  const eventCount = loom?.events.length ?? 0;

  return (
    <AppShell activeTab="loom">
      <section className="rounded-xl border-2 border-ink bg-paper p-5 shadow-print sm:p-6">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <CareLabel tone={!hasScanned ? "apricot" : openViolations.length > 0 ? "snag" : "healed"}>
            {!hasScanned
              ? "THE LOOM · NOT SCANNED YET"
              : openViolations.length > 0
                ? `${openViolations.length} OPEN SNAGS · ${patches.length} PATCHES READY`
                : "WEEK CLEAN · NO OPEN SNAGS"}
          </CareLabel>
          {isSampleMode ? <span className="font-mono text-xs text-ink/80">Sample week</span> : null}
        </div>

        <h1 className="mt-4 font-serif text-3xl leading-tight text-ink sm:text-4xl">Week Loom</h1>

        {eventCount === 0 && !hasScanned ? (
          <div className="mt-4 space-y-2">
            <p className="max-w-[60ch] text-base text-ink">
              Nothing is snagging. Scan to check your week.
            </p>
            <p className="max-w-[60ch] text-[15px] text-ink/80">
              {loadingWorkspace
                ? "Loading calendar threads..."
                : "No calendar threads loaded yet. Press Scan my week to inspect commitments against your schedule."}
            </p>
          </div>
        ) : !hasScanned ? (
          <p className="mt-2 max-w-[65ch] text-[15px] text-ink/80">
            {eventCount} calendar threads loaded. Press Scan my week to check commitments against
            your schedule.
          </p>
        ) : openViolations.length === 0 ? (
          <p className="mt-2 max-w-[65ch] text-base text-ink">
            Nothing is snagging. Your mail and calendar commitments line up cleanly.
          </p>
        ) : (
          <p className="mt-2 max-w-[65ch] text-[15px] text-ink/85">
            Found {openViolations.length} open snags across {loom?.commitments.length ?? 0}{" "}
            commitments and {eventCount} calendar events.
          </p>
        )}
      </section>

      {loom && eventCount > 0 ? (
        <div
          data-testid="loom-workspace"
          className="mt-5 grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_280px]"
        >
          <WeekLoom
            loom={loom}
            selectedEventId={selectedEventId}
            onSelectEvent={selectEvent}
            isSandboxMode
          />

          <aside
            data-testid="loom-rail"
            aria-label="Snag summary rail"
            className="w-full rounded-xl border-2 border-ink bg-paper p-5 shadow-print"
          >
            <CareLabel
              tone={!hasScanned ? "apricot" : openViolations.length > 0 ? "snag" : "healed"}
            >
              {!hasScanned
                ? "SNAGS · READY TO SCAN"
                : openViolations.length > 0
                  ? `${openViolations.length} OPEN SNAGS`
                  : "SNAGS · ALL CLEAR"}
            </CareLabel>

            {!hasScanned ? (
              <p className="mt-3 text-[15px] text-ink">
                Nothing is snagging. Scan to check your week.
              </p>
            ) : openViolations.length === 0 ? (
              <p className="mt-3 text-[15px] text-ink">
                Nothing is snagging. Commitments line up cleanly.
              </p>
            ) : (
              <ul className="mt-4 space-y-3" aria-label="Open commitment snags">
                {openViolations.map((violation) => (
                  <li key={violation.id} className="rounded-lg border-2 border-ink bg-cotton p-3.5">
                    <div className="flex flex-wrap items-center gap-2 font-mono text-xs">
                      <SnagKnotMark className="h-3.5 w-3.5 shrink-0" />
                      <span className="font-semibold text-snag">
                        Snag · {violation.severity} urgency
                      </span>
                    </div>
                    <p className="mt-1.5 text-[15px] font-semibold text-ink">{violation.title}</p>
                    <p className="mt-1 text-[15px] text-ink/85">{violation.explanation}</p>
                  </li>
                ))}
              </ul>
            )}
          </aside>
        </div>
      ) : null}
    </AppShell>
  );
}
