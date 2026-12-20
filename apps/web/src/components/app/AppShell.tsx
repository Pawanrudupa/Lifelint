"use client";

import React, { useEffect, useId, useRef, useState } from "react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import clsx from "clsx";
import { NeedleSvg, SnagKnotMark } from "@/components/RisoIllustrations";
import { SpoolMeter } from "@/components/SpoolMeter";
import { Toast } from "@/components/Toast";
import { ErrorState } from "@/components/app/states";
import { Button } from "@/components/ui/Button";
import { isDevToolsEnabled } from "@/lib/api";
import { SCAN_ACTIVE_STATUS_LABEL, SCAN_STEPS } from "@/lib/scan-machine";
import { describePlainError, plainMessage } from "@/lib/view-state";
import { useLoomStore } from "@/store/loomStore";

function StepStateIcon({ state }: { state: "waiting" | "running" | "done" }) {
  if (state === "done") {
    return (
      <svg
        viewBox="0 0 16 16"
        className="h-3.5 w-3.5 shrink-0 text-healed"
        fill="none"
        aria-hidden="true"
      >
        <path
          d="M3.5 8.5 L6.5 11.5 L12.5 4.5"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    );
  }
  if (state === "running") {
    return (
      <svg
        viewBox="0 0 16 16"
        className="h-3.5 w-3.5 shrink-0 text-ink"
        fill="none"
        aria-hidden="true"
      >
        <circle cx="8" cy="8" r="5" stroke="currentColor" strokeWidth="1.8" />
        <circle cx="8" cy="8" r="2.2" fill="currentColor" />
      </svg>
    );
  }
  return (
    <svg
      viewBox="0 0 16 16"
      className="h-3.5 w-3.5 shrink-0 text-ink/75"
      fill="none"
      aria-hidden="true"
    >
      <circle cx="8" cy="8" r="4.5" stroke="currentColor" strokeWidth="1.6" strokeDasharray="2 2" />
    </svg>
  );
}

export type AppNavTab = "loom" | "audit" | "settings";
export type AppHeaderVariant = "full" | "compact";

interface AppShellProps {
  activeTab: AppNavTab;
  headerVariant?: AppHeaderVariant;
  isSandbox?: boolean;
  children: React.ReactNode;
}

export function AppShell({
  activeTab,
  headerVariant = "full",
  isSandbox = true,
  children,
}: AppShellProps) {
  const pathname = usePathname();
  const isCompactHeader = headerVariant === "compact";
  const isSampleMode = useLoomStore((s) => s.isSampleMode);
  const hasScanned = useLoomStore((s) => s.hasScanned);
  const sandboxEmpty = useLoomStore((s) => s.sandboxEmpty);
  const scanStatus = useLoomStore((s) => s.scanStatus);
  const scanStepIndex = useLoomStore((s) => s.scanStepIndex);
  const scanMachine = useLoomStore((s) => s.scanMachine);
  const scanProgressLabel = useLoomStore((s) => s.scanProgressLabel);
  const score = useLoomStore((s) => s.score);
  const loadingWorkspace = useLoomStore((s) => s.loadingWorkspace);
  const runningSafetyCheck = useLoomStore((s) => s.runningSafetyCheck);
  const safetyCheckResult = useLoomStore((s) => s.safetyCheckResult);
  const scanError = useLoomStore((s) => s.scanError);
  const toast = useLoomStore((s) => s.toast);
  const toastRoute = useLoomStore((s) => s.toastRoute);

  const runScan = useLoomStore((s) => s.runScan);
  const resetWorkspace = useLoomStore((s) => s.resetWorkspace);
  const runSafetyCheck = useLoomStore((s) => s.runSafetyCheck);
  const setActiveRoute = useLoomStore((s) => s.setActiveRoute);

  const stepsListId = useId();
  const scanDisabledReasonId = useId();
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [stepsExpanded, setStepsExpanded] = useState(false);
  const scanTriggeredRef = useRef(false);
  const wasScanningRef = useRef(false);
  const scanErrorRef = useRef<HTMLDivElement | null>(null);
  const hadScanErrorRef = useRef(false);

  useEffect(() => {
    if (scanError) {
      hadScanErrorRef.current = true;
      scanErrorRef.current?.focus({ preventScroll: true });
    } else if (hadScanErrorRef.current) {
      hadScanErrorRef.current = false;
      document.getElementById("scan-week-button")?.focus({ preventScroll: true });
    }
  }, [scanError]);

  useEffect(() => {
    setActiveRoute(pathname);
  }, [pathname, setActiveRoute]);

  const visibleToast =
    toast && (toastRoute === null || !pathname || toastRoute === pathname) ? toast : null;

  const devToolsEnabled = isDevToolsEnabled();
  const isScanning = scanStatus === "scanning";
  const showScanProgress = scanStatus === "scanning" || scanStatus === "done";
  const displayedScore = hasScanned && score ? score.score : null;
  const openHigh = hasScanned && score ? score.open.high : null;
  const openMedium = hasScanned && score ? score.open.medium : null;
  const openLow = hasScanned && score ? score.open.low : null;

  useEffect(() => {
    if (wasScanningRef.current && !isScanning && scanTriggeredRef.current) {
      scanTriggeredRef.current = false;
      if (!scanError) {
        document.getElementById("scan-week-button")?.focus({ preventScroll: true });
      }
    }
    wasScanningRef.current = isScanning;
  }, [isScanning, scanError]);

  function handleScanClick() {
    if (isScanning || loadingWorkspace || sandboxEmpty) return;
    scanTriggeredRef.current = true;
    setStepsExpanded(false);
    void runScan();
  }

  const liveAnnouncement =
    scanStatus === "scanning" && scanStepIndex !== null
      ? `${SCAN_ACTIVE_STATUS_LABEL}: ${SCAN_STEPS[scanStepIndex]?.label ?? ""}`
      : scanStatus === "done"
        ? (scanProgressLabel ?? "")
        : "";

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
              <Link
                href="/app/settings"
                aria-current={activeTab === "settings" ? "page" : undefined}
                className={clsx(
                  "rounded-full border px-3 py-1.5 text-[15px] transition-colors",
                  activeTab === "settings"
                    ? "border-ink bg-apricot-wash font-semibold text-ink shadow-[2px_2px_0_rgb(var(--ink-rgb)/0.18)]"
                    : "border-transparent font-medium text-ink/80 hover:border-ink/35 hover:bg-apricot-wash/60 hover:text-ink"
                )}
              >
                Settings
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
          {isCompactHeader ? (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <SpoolMeter score={displayedScore} />
              <Link
                href="/app"
                className="tactile-btn inline-flex min-h-[38px] items-center justify-center rounded-lg border-2 border-ink bg-paper px-3.5 py-1.5 font-mono text-xs font-semibold text-ink shadow-print transition-colors hover:bg-apricot-wash"
              >
                Back to the week
              </Link>
            </div>
          ) : (
            <>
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
                          openHigh !== null && openHigh > 0
                            ? "font-semibold text-snag"
                            : "text-ink/80"
                        }
                      >
                        High {openHigh === null ? "—" : openHigh}
                      </span>
                    </span>
                    <span className="text-ink/80">
                      Medium {openMedium === null ? "—" : openMedium}
                    </span>
                    <span className="text-ink/80">Low {openLow === null ? "—" : openLow}</span>
                  </div>
                </div>

                <div className="flex flex-wrap items-center gap-2.5">
                  <span
                    role="status"
                    aria-live="polite"
                    data-testid="scan-live-status"
                    className={
                      isScanning && liveAnnouncement
                        ? "basis-full font-mono text-xs text-ink/80 sm:basis-auto"
                        : "sr-only"
                    }
                  >
                    {liveAnnouncement}
                  </span>

                  <div className="flex flex-col items-start gap-1 sm:items-end">
                    <Button
                      id="scan-week-button"
                      tone="primary"
                      size="sm"
                      onClick={handleScanClick}
                      disabled={isScanning || loadingWorkspace || sandboxEmpty}
                      aria-busy={isScanning}
                      aria-describedby={sandboxEmpty ? scanDisabledReasonId : undefined}
                    >
                      {isScanning ? "Checking..." : "Scan my week"}
                    </Button>
                    {sandboxEmpty ? (
                      <span
                        id={scanDisabledReasonId}
                        data-testid="scan-disabled-reason"
                        className="font-mono text-xs text-ink/80"
                      >
                        Load the sample week first to scan.
                      </span>
                    ) : null}
                  </div>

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

              {scanError ? (
                <ErrorState
                  compact
                  announce
                  containerRef={scanErrorRef}
                  testId="scan-error-state"
                  retryTestId="scan-retry-button"
                  label="Scan failed"
                  message={plainMessage(scanError)}
                  developerDetail={describePlainError(scanError).developerDetail}
                  onRetry={handleScanClick}
                  className="mt-3"
                />
              ) : null}

              {confirmingReset ? (
                <div
                  role="region"
                  aria-label="Confirm sandbox reset"
                  className="mt-3 flex flex-col gap-3 rounded-lg border-2 border-ink bg-apricot-wash px-4 py-3 sm:flex-row sm:items-center sm:justify-between"
                >
                  <p className="text-[15px] font-medium text-ink">
                    Reset the sandbox week? Fixes and audit entries will be cleared.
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

              {showScanProgress ? (
                <div
                  data-testid="scan-progress-panel"
                  className="mt-2.5 border-t border-ink/15 pt-2.5"
                >
                  {scanStatus === "done" && scanMachine.phase === "done" ? (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <p data-testid="scan-summary-compact" className="font-mono text-xs text-ink">
                        {scanMachine.compactSummary}
                      </p>
                      <Button
                        type="button"
                        tone="paper"
                        size="sm"
                        aria-expanded={stepsExpanded}
                        aria-controls={stepsListId}
                        onClick={() => setStepsExpanded((open) => !open)}
                      >
                        Show steps
                      </Button>
                    </div>
                  ) : null}

                  {isScanning || (scanStatus === "done" && stepsExpanded) ? (
                    <ul
                      id={stepsListId}
                      aria-label="Scan progress steps"
                      className={clsx(
                        "flex flex-wrap items-center gap-2",
                        scanStatus === "done" && "mt-2"
                      )}
                    >
                      {SCAN_STEPS.map((step, idx) => {
                        const state: "waiting" | "running" | "done" =
                          scanStatus === "done"
                            ? "done"
                            : scanMachine.phase === "scanning" &&
                                idx <= scanMachine.highestCompletedStep
                              ? "done"
                              : idx === scanStepIndex
                                ? "running"
                                : "waiting";

                        return (
                          <li
                            key={step.id}
                            data-scan-step={step.id}
                            data-scan-step-state={state}
                            className={clsx(
                              "care-label inline-flex items-center gap-1.5 px-3 py-1 pl-5 font-mono text-xs text-ink",
                              state === "done"
                                ? "border-l-4 border-l-healed bg-paper"
                                : state === "running"
                                  ? "border-l-4 border-l-apricot-deep bg-apricot-wash"
                                  : "bg-cotton/85 text-ink/75"
                            )}
                          >
                            <StepStateIcon state={state} />
                            <span>{step.label}</span>
                            <span
                              className={clsx(
                                "rounded border px-1.5 py-0.5 text-xs font-semibold",
                                state === "done"
                                  ? "border-healed/50 bg-paper text-healed"
                                  : state === "running"
                                    ? "border-ink/40 bg-paper text-ink"
                                    : "border-thread bg-paper text-ink/75"
                              )}
                            >
                              {state}
                            </span>
                          </li>
                        );
                      })}
                    </ul>
                  ) : null}
                </div>
              ) : null}
            </>
          )}
        </div>
      </header>

      <main
        id="main-content"
        tabIndex={-1}
        className={clsx(
          "mx-auto max-w-[1380px] px-3 pb-20 outline-none sm:px-6",
          visibleToast ? "pt-3" : "pt-6"
        )}
      >
        {visibleToast ? (
          <div
            aria-hidden="true"
            data-testid="app-toast"
            className="mb-3 flex justify-center sm:justify-end"
          >
            <Toast message={visibleToast.message} tone={visibleToast.tone} live={false} />
          </div>
        ) : null}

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
    </div>
  );
}
