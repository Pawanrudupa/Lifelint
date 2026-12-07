"use client";

import React, { useEffect } from "react";
import { CareLabel } from "@/components/CareLabel";
import { AppShell } from "@/components/app/AppShell";
import { formatAuditEntryDisplay } from "@/lib/people";
import { useLoomStore } from "@/store/loomStore";

export function AppAuditView() {
  const auditEntries = useLoomStore((s) => s.auditEntries);
  const auditIsSample = useLoomStore((s) => s.auditIsSample);
  const loadingWorkspace = useLoomStore((s) => s.loadingWorkspace);
  const loadWorkspace = useLoomStore((s) => s.loadWorkspace);
  const peopleById = useLoomStore((s) => s.peopleById);
  const patches = useLoomStore((s) => s.patches);
  const settleByPatchId = useLoomStore((s) => s.settleByPatchId);

  useEffect(() => {
    void loadWorkspace();
  }, [loadWorkspace]);

  return (
    <AppShell activeTab="audit">
      <section className="rounded-xl border-2 border-ink bg-paper p-6 shadow-print sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <CareLabel tone="apricot">AUDIT TRAIL</CareLabel>
          {auditIsSample ? (
            <span className="rounded border border-ink bg-apricot-wash px-2.5 py-1 font-mono text-xs font-semibold text-ink">
              Sample data
            </span>
          ) : null}
        </div>

        <h1 className="mt-5 font-serif text-3xl leading-tight text-ink sm:text-4xl">Audit log</h1>

        <p className="mt-4 max-w-[62ch] text-base text-ink">
          {loadingWorkspace
            ? "Loading recorded actions..."
            : auditEntries.length === 0
              ? "No recorded entries yet. Actions appear here after your first scan."
              : `${auditEntries.length} recorded ${auditEntries.length === 1 ? "entry" : "entries"} captured in reverse time order. Hangtag filtering and chain inspection arrive in the full audit view.`}
        </p>

        {auditIsSample ? (
          <p className="mt-2 max-w-[62ch] text-[15px] text-ink/80">
            Showing sample fixture activity while running in offline preview mode.
          </p>
        ) : null}

        {auditEntries.length > 0 ? (
          <ol
            aria-label="Audit trail entries"
            data-testid="audit-entries-list"
            className="mt-6 space-y-2.5"
          >
            {auditEntries.map((entry) => {
              const formatted = formatAuditEntryDisplay(entry, {
                peopleById,
                patches,
                settleByPatchId,
              });
              return (
                <li
                  key={entry.seq}
                  data-audit-seq={entry.seq}
                  data-audit-event={entry.event}
                  className="rounded-lg border border-ink/25 bg-cotton px-3.5 py-2.5 text-[15px] text-ink"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2 font-mono text-xs text-ink/80">
                    <span className="rounded border border-ink/25 bg-paper px-2 py-0.5 font-semibold text-ink">
                      {formatted.actorLabel}
                    </span>
                    <span>{formatted.tsLabel}</span>
                  </div>
                  <p className="mt-1.5 text-[15px] font-medium leading-snug text-ink">
                    {formatted.summary}
                  </p>
                </li>
              );
            })}
          </ol>
        ) : null}
      </section>
    </AppShell>
  );
}
