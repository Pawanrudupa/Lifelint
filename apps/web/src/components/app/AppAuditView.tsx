"use client";

import React, { useEffect } from "react";
import { CareLabel } from "@/components/CareLabel";
import { AppShell } from "@/components/app/AppShell";
import { useLoomStore } from "@/store/loomStore";

export function AppAuditView() {
  const auditEntries = useLoomStore((s) => s.auditEntries);
  const auditIsSample = useLoomStore((s) => s.auditIsSample);
  const loadingWorkspace = useLoomStore((s) => s.loadingWorkspace);
  const loadWorkspace = useLoomStore((s) => s.loadWorkspace);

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
      </section>
    </AppShell>
  );
}
