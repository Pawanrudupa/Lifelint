"use client";

import React, { useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import { NeedleSvg, SnagKnotMark } from "@/components/RisoIllustrations";
import { SpoolMeter } from "@/components/SpoolMeter";
import { Toast } from "@/components/Toast";
import { Button } from "@/components/ui/Button";
import { isDevToolsEnabled } from "@/lib/api";
import { useLoomStore } from "@/store/loomStore";

export type AppNavTab = "loom" | "audit";

interface AppShellProps {
  activeTab: AppNavTab;
  isSandbox?: boolean;
  children: React.ReactNode;
}

export function AppShell({ activeTab, isSandbox = true, children }: AppShellProps) {
  const isSampleMode = useLoomStore((s) => s.isSampleMode);
  const hasScanned = useLoomStore((s) => s.hasScanned);
  const scanStatus = useLoomStore((s) => s.scanStatus);
  const scanProgressLabel = useLoomStore((s) => s.scanProgressLabel);
  const score = useLoomStore((s) => s.score);
  const loadingWorkspace = useLoomStore((s) => s.loadingWorkspace);
  const runningSafetyCheck = useLoomStore((s) => s.runningSafetyCheck);
  const safetyCheckResult = useLoomStore((s) => s.safetyCheckResult);
  const toast = useLoomStore((s) => s.toast);

  const runScan = useLoomStore((s) => s.runScan);
  const resetWorkspace = useLoomStore((s) => s.resetWorkspace);
  const runSafetyCheck = useLoomStore((s) => s.runSafetyCheck);

  const [confirmingReset, setConfirmingReset] = useState(false);

  const devToolsEnabled = isDevToolsEnabled();
  const isScanning = scanStatus === "scanning";
  const displayedScore = hasScanned && score ? score.score : null;
  const openHigh = hasScanned && score ? score.open.high : null;
  const openMedium = hasScanned && score ? score.open.medium : null;
  const openLow = hasScanned && score ? score.open.low : null;

  async function handleConfirmReset() {
    const ok = await resetWorkspace();
    if (ok) {
      setConfirmingReset(false);
    }
  }

  return (
    <div className="min-h-screen bg-cotton text-ink">
      <a
        href="#main-content"
        className="sr-only focus:not-sr-only focus:fixed focus:left-4 focus:top-4 focus:z-50 focus:rounded-md focus:border-2 focus:border-ink focus:bg-paper focus:px-4 focus:py-2 focus:text-[15px] focus:font-semibold focus:text-ink focus:shadow-print"
      >
        Skip to content
      </a>

      <header className="relative z-40 mx-auto max-w-[1380px] px-3 pt-3 sm:px-6 lg:sticky lg:top-3">
        <div className="rounded-2xl border-2 border-ink bg-paper/95 px-4 py-2.5 shadow-print backdrop-blur-[3px] lg:rounded-full lg:px-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <Link
              href="/"
              className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap font-serif text-xl text-ink sm:text-2xl"
            >
              <NeedleSvg className="h-7 w-7 shrink-0 sm:h-8 sm:w-8" />
              <span>Lifelint</span>
            </Link>

            <nav aria-label="App" className="flex flex-wrap items-center gap-1.5 sm:gap-2">
              <Link
                href="/app"
                aria-current={activeTab === "loom" ? "page" : undefined}
                className={clsx(
                  "rounded-full border px-3 py-1.5 text-[15px] transition-colors",
                  activeTab === "loom"
                    ? "border-ink bg-apricot-wash font-semibold text-ink shadow-[2px_2px_0_rgb(var(--ink-rgb)/0.18)]"
                    : "border-transparent font-medium text-ink/80 hover:border-ink/35 hover:bg-apricot-wash/60 hover:text-ink"
                )}
              >
                Week Loom
              </Link>
              <Link
                href="/app/audit"
                aria-current={activeTab === "audit" ? "page" : undefined}
                className={clsx(
                  "rounded-full border px-3 py-1.5 text-[15px] transition-colors",
                  activeTab === "audit"
                    ? "border-ink bg-apricot-wash font-semibold text-ink shadow-[2px_2px_0_rgb(var(--ink-rgb)/0.18)]"
                    : "border-transparent font-medium text-ink/80 hover:border-ink/35 hover:bg-apricot-wash/60 hover:text-ink"
                )}
              >
                Audit
              </Link>
              <Link href="/" className="stitched-link px-1.5 py-1 text-[15px]">
                Story
              </Link>
            </nav>

            <div className="flex flex-wrap items-center gap-2">
              {isSandbox ? (
                <span className="inline-flex items-center rounded border border-ink bg-apricot-wash px-2.5 py-1 font-mono text-xs font-semibold text-ink">
                  Sandbox
                </span>
              ) : null}
              {isSampleMode ? (
                <span className="inline-flex items-center rounded border border-ink bg-paper px-2.5 py-1 font-mono text-xs font-semibold text-ink">
                  Sample data
                </span>
              ) : null}
            </div>
          </div>
        </div>

        <div className="mt-2.5 rounded-xl border-2 border-ink bg-paper px-4 py-3 shadow-print">
          <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              <SpoolMeter score={displayedScore} />
              <div
                aria-label="Open snags by urgency"
                className="flex flex-wrap items-center gap-3 font-mono text-xs text-ink"
              >
                <span className="inline-flex items-center gap-1.5">
                  {openHigh !== null && openHigh > 0 ? (
                    <SnagKnotMark className="h-3.5 w-3.5 shrink-0" />
                  ) : null}
                  <span
                    className={
                      openHigh !== null && openHigh > 0 ? "font-semibold text-snag" : "text-ink/80"
                    }
                  >
                    High {openHigh === null ? "—" : openHigh}
                  </span>
                </span>
                <span className="text-ink/80">Medium {openMedium === null ? "—" : openMedium}</span>
                <span className="text-ink/80">Low {openLow === null ? "—" : openLow}</span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <span
                role="status"
                aria-live="polite"
                className={
                  scanProgressLabel
                    ? "basis-full font-mono text-xs text-ink/80 sm:basis-auto"
                    : "sr-only"
                }
              >
                {scanProgressLabel ?? ""}
              </span>

              <Button
                tone="primary"
                size="sm"
                onClick={() => void runScan()}
                disabled={isScanning || loadingWorkspace}
                aria-busy={isScanning}
              >
                {isScanning ? "Scanning week..." : "Scan my week"}
              </Button>

              {isSandbox ? (
                <Button
                  tone="paper"
                  size="sm"
                  onClick={() => setConfirmingReset((open) => !open)}
                  disabled={loadingWorkspace || isScanning}
                  aria-expanded={confirmingReset}
                >
                  Reset sandbox week
                </Button>
              ) : null}

              {devToolsEnabled ? (
                <Button
                  tone="paper"
                  size="sm"
                  onClick={() => void runSafetyCheck()}
                  disabled={runningSafetyCheck || loadingWorkspace}
                  aria-busy={runningSafetyCheck}
                >
                  {runningSafetyCheck ? "Checking safety..." : "Run safety check"}
                </Button>
              ) : null}
            </div>
          </div>

          {confirmingReset ? (
            <div
              role="region"
              aria-label="Confirm sandbox reset"
              className="mt-3 flex flex-col gap-3 rounded-lg border-2 border-ink bg-apricot-wash px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
            >
              <p className="text-[15px] font-medium text-ink">
                Reset the sandbox week? Patches and audit entries will be cleared.
              </p>
              <div className="flex flex-wrap items-center gap-2">
                <Button
                  tone="primary"
                  size="sm"
                  onClick={() => void handleConfirmReset()}
                  disabled={loadingWorkspace}
                >
                  Confirm
                </Button>
                <Button
                  tone="paper"
                  size="sm"
                  onClick={() => setConfirmingReset(false)}
                  disabled={loadingWorkspace}
                >
                  Cancel
                </Button>
              </div>
            </div>
          ) : null}
        </div>
      </header>

      <main
        id="main-content"
        tabIndex={-1}
        className="mx-auto max-w-[1380px] px-3 pb-20 pt-6 outline-none sm:px-6"
      >
        {devToolsEnabled && safetyCheckResult ? (
          <section
            aria-label="Safety check outcome"
            className="mb-6 rounded-xl border-2 border-snag bg-apricot-wash p-4 shadow-print"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="inline-flex items-center gap-2 font-mono text-xs font-semibold text-snag">
                <SnagKnotMark className="h-4 w-4 shrink-0" />
                <span>
                  {safetyCheckResult.decision === "deny"
                    ? "Policy check · Write blocked"
                    : `Policy check · ${safetyCheckResult.decision}`}
                </span>
              </div>
              {safetyCheckResult.isSample ? (
                <span className="rounded border border-ink bg-paper px-2 py-0.5 font-mono text-xs font-semibold text-ink">
                  Sample data
                </span>
              ) : null}
            </div>
            <p className="mt-2 text-[15px] text-ink">{safetyCheckResult.reason}</p>
          </section>
        ) : null}

        {children}
      </main>

      <div className="pointer-events-none fixed bottom-4 right-4 z-50 max-w-[calc(100vw-2rem)]">
        <Toast
          message={toast?.message ?? null}
          tone={toast?.tone ?? "apricot"}
          className="pointer-events-auto"
        />
      </div>
    </div>
  );
}
