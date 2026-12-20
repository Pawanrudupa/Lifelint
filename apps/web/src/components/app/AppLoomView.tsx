"use client";

import React, { useCallback, useEffect, useMemo, useRef } from "react";
import { useRouter } from "next/navigation";
import cn from "clsx";
import { CareLabel } from "@/components/CareLabel";
import { SnagKnotMark } from "@/components/RisoIllustrations";
import { AppShell } from "@/components/app/AppShell";
import { FixesReadySection } from "@/components/app/FixesReadySection";
import { GridSnagOverlay } from "@/components/app/GridSnagOverlay";
import { SnagRail } from "@/components/app/SnagRail";
import { WeekLoom } from "@/components/app/WeekLoom";
import {
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  OfflineBanner,
  StaleBanner,
} from "@/components/app/states";
import { buildWeekLayout, type DayColumnLayout } from "@/lib/loom-layout";
import { layoutSnags, type PlacedSnag } from "@/lib/snags";
import { useOnlineStatus } from "@/lib/useOnlineStatus";
import { consumeFocusAppHeadingFlag } from "@/lib/motion-pack";
import {
  PLAIN_PARTIAL_NAMES_MESSAGE,
  PLAIN_STALE_DATA_MESSAGE,
  deriveViewState,
  describePlainError,
  plainMessage,
} from "@/lib/view-state";
import { parseWeekKey } from "@/lib/weeks";
import { loomStore, useLoomStore } from "@/store/loomStore";

function syncUrlWeek(weekKey: string, mode: "push" | "replace"): void {
  if (typeof window === "undefined") return;
  const nextUrl = new URL(window.location.href);
  if (nextUrl.searchParams.get("week") === weekKey) return;
  nextUrl.searchParams.set("week", weekKey);
  if (mode === "replace") {
    window.history.replaceState({ week: weekKey }, "", nextUrl.toString());
  } else {
    window.history.pushState({ week: weekKey }, "", nextUrl.toString());
  }
}

export function AppLoomView() {
  const router = useRouter();
  const hasScanned = useLoomStore((s) => s.hasScanned);
  const sandboxEmpty = useLoomStore((s) => s.sandboxEmpty);
  const scanStatus = useLoomStore((s) => s.scanStatus);
  const scanStepIndex = useLoomStore((s) => s.scanStepIndex);
  const loadingWorkspace = useLoomStore((s) => s.loadingWorkspace);
  const loadingWeek = useLoomStore((s) => s.loadingWeek);
  const selectedWeek = useLoomStore((s) => s.selectedWeek);
  const homeWeek = useLoomStore((s) => s.homeWeek);
  const isSampleMode = useLoomStore((s) => s.isSampleMode);
  const loom = useLoomStore((s) => s.loom);
  const peopleById = useLoomStore((s) => s.peopleById);
  const violations = useLoomStore((s) => s.violations);
  const patches = useLoomStore((s) => s.patches);
  const planningPatches = useLoomStore((s) => s.planningPatches);
  const planAnnouncement = useLoomStore((s) => s.planAnnouncement);
  const selectedEventId = useLoomStore((s) => s.selectedEventId);
  const selectEvent = useLoomStore((s) => s.selectEvent);
  const selectedViolationId = useLoomStore((s) => s.selectedViolationId);
  const selectViolation = useLoomStore((s) => s.selectViolation);
  const loadWorkspace = useLoomStore((s) => s.loadWorkspace);
  const resetWorkspace = useLoomStore((s) => s.resetWorkspace);
  const planFixes = useLoomStore((s) => s.planFixes);
  const selectWeek = useLoomStore((s) => s.selectWeek);
  const goToPreviousWeek = useLoomStore((s) => s.goToPreviousWeek);
  const goToNextWeek = useLoomStore((s) => s.goToNextWeek);
  const goToThisWeek = useLoomStore((s) => s.goToThisWeek);
  const goToWeekContaining = useLoomStore((s) => s.goToWeekContaining);
  const cancelScanStream = useLoomStore((s) => s.cancelScanStream);
  const settleByPatchId = useLoomStore((s) => s.settleByPatchId);
  const settleReceiptMsByPatchId = useLoomStore((s) => s.settleReceiptMsByPatchId);
  const settleOutcomeMessageByPatchId = useLoomStore((s) => s.settleOutcomeMessageByPatchId);
  const preparingSendDraftId = useLoomStore((s) => s.preparingSendDraftId);
  const cancellingPatchId = useLoomStore((s) => s.cancellingPatchId);
  const revertingPatchId = useLoomStore((s) => s.revertingPatchId);
  const revertPatch = useLoomStore((s) => s.revertPatch);
  const prepareSendPatch = useLoomStore((s) => s.prepareSendPatch);
  const fetchPatchSettle = useLoomStore((s) => s.fetchPatchSettle);
  const cancelScheduledSend = useLoomStore((s) => s.cancelScheduledSend);
  const workspaceError = useLoomStore((s) => s.workspaceError);
  const weekError = useLoomStore((s) => s.weekError);
  const peopleError = useLoomStore((s) => s.peopleError);
  const planError = useLoomStore((s) => s.planError);
  const prepareSendError = useLoomStore((s) => s.prepareSendError);
  const revertError = useLoomStore((s) => s.revertError);
  const revertFailedPatchId = useLoomStore((s) => s.revertFailedPatchId);
  const settleErrorByPatchId = useLoomStore((s) => s.settleErrorByPatchId);
  const retryPeople = useLoomStore((s) => s.retryPeople);
  const displayTimeZone = useLoomStore((s) => s.displayTimeZone);
  const settingsStale = useLoomStore((s) => s.settingsStale);
  const settingsErrorObj = useLoomStore((s) => s.settingsErrorObj);
  const loadSettings = useLoomStore((s) => s.loadSettings);

  const isOnline = useOnlineStatus();
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const workspaceErrorRef = useRef<HTMLDivElement | null>(null);
  const hadWorkspaceErrorRef = useRef(false);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const rawWeek = params.get("week");
    const validWeek = parseWeekKey(rawWeek);
    const requestedViolationId = params.get("violation")?.trim() || undefined;
    if (rawWeek !== null && !validWeek) {
      syncUrlWeek(loomStore.getState().homeWeek, "replace");
    }
    void loadWorkspace(validWeek ?? undefined, {
      selectViolationId: requestedViolationId,
    });
    return () => {
      cancelScanStream();
    };
  }, [loadWorkspace, cancelScanStream]);

  useEffect(() => {
    const handlePopState = () => {
      const params = new URLSearchParams(window.location.search);
      const rawWeek = params.get("week");
      const validWeek = parseWeekKey(rawWeek);
      const target = validWeek ?? loomStore.getState().homeWeek;
      if (rawWeek !== null && !validWeek) {
        syncUrlWeek(target, "replace");
      }
      void selectWeek(target);
    };
    window.addEventListener("popstate", handlePopState);
    return () => window.removeEventListener("popstate", handlePopState);
  }, [selectWeek]);

  // Keep URL query aligned if sandbox reset returns selectedWeek to homeWeek while ?week= was set.
  useEffect(() => {
    if (loadingWorkspace || loadingWeek || hasScanned) return;
    const params = new URLSearchParams(window.location.search);
    if (params.has("week") && selectedWeek === homeWeek && params.get("week") !== homeWeek) {
      syncUrlWeek(homeWeek, "replace");
    }
  }, [hasScanned, homeWeek, loadingWeek, loadingWorkspace, selectedWeek]);

  const weekLayout = useMemo(
    () => (loom ? buildWeekLayout(loom, displayTimeZone) : null),
    [loom, displayTimeZone]
  );

  const snagPlacement = useMemo(() => {
    if (!weekLayout || !hasScanned) return null;
    return layoutSnags(violations, weekLayout);
  }, [weekLayout, hasScanned, violations]);

  const selectedSnag = useMemo(() => {
    if (!snagPlacement || !selectedViolationId) return null;
    return snagPlacement.snags.find((s) => s.violation.id === selectedViolationId) ?? null;
  }, [snagPlacement, selectedViolationId]);

  const highlightedEventIds = useMemo(() => {
    const ids = new Set<string>();
    if (selectedSnag) {
      for (const id of selectedSnag.anchor.relatedEventIds) {
        ids.add(id);
      }
    }
    return ids;
  }, [selectedSnag]);

  const handleSelectViolation = useCallback(
    (violationId: string | null, options: { scrollToSlot?: boolean } = {}) => {
      selectViolation(violationId);
      if (violationId) {
        selectEvent(null);
      }
      if (violationId && options.scrollToSlot) {
        const prefersReduced =
          typeof window !== "undefined" &&
          typeof window.matchMedia === "function" &&
          window.matchMedia("(prefers-reduced-motion: reduce)").matches;
        const targetEl = document.querySelector<HTMLElement>(`[data-snag-slot="${violationId}"]`);
        if (targetEl && targetEl.offsetParent !== null) {
          targetEl.scrollIntoView({
            block: "center",
            inline: "nearest",
            behavior: prefersReduced ? "auto" : "smooth",
          });
        }
      }
    },
    [selectViolation, selectEvent]
  );

  const handleLoadSampleWeek = useCallback(async () => {
    const ok = await resetWorkspace();
    if (ok) {
      window.requestAnimationFrame(() => {
        headingRef.current?.focus({ preventScroll: true });
      });
    }
  }, [resetWorkspace]);

  const handlePreviousWeek = useCallback(async () => {
    const ok = await goToPreviousWeek();
    if (ok) {
      syncUrlWeek(loomStore.getState().selectedWeek, "push");
    }
  }, [goToPreviousWeek]);

  const handleThisWeek = useCallback(async () => {
    const ok = await goToThisWeek();
    if (ok) {
      syncUrlWeek(loomStore.getState().selectedWeek, "push");
    }
  }, [goToThisWeek]);

  const handleNextWeek = useCallback(async () => {
    const ok = await goToNextWeek();
    if (ok) {
      syncUrlWeek(loomStore.getState().selectedWeek, "push");
    }
  }, [goToNextWeek]);

  const handlePrepareSend = useCallback(
    async (draftId: string) => {
      const created = await prepareSendPatch(draftId);
      if (created) {
        router.push(`/app/patch/${encodeURIComponent(created.id)}`);
      }
    },
    [prepareSendPatch, router]
  );

  const handleShowViolationWeek = useCallback(
    async (violation: PlacedSnag["violation"]) => {
      if (!violation.dueAt) return;
      const ok = await goToWeekContaining(violation.dueAt, {
        selectViolationId: violation.id,
      });
      if (!ok) return;
      syncUrlWeek(loomStore.getState().selectedWeek, "push");
      const prefersReduced =
        typeof window !== "undefined" &&
        typeof window.matchMedia === "function" &&
        window.matchMedia("(prefers-reduced-motion: reduce)").matches;
      window.requestAnimationFrame(() => {
        const cardBtn = document.querySelector<HTMLButtonElement>(
          `[data-snag-card="${violation.id}"] > button`
        );
        cardBtn?.focus({ preventScroll: true });
        const slotEl = document.querySelector<HTMLElement>(`[data-snag-slot="${violation.id}"]`);
        if (slotEl && slotEl.offsetParent !== null) {
          slotEl.scrollIntoView({
            block: "center",
            inline: "nearest",
            behavior: prefersReduced ? "auto" : "smooth",
          });
        }
      });
    },
    [goToWeekContaining]
  );

  const weekAnnouncement = useMemo(() => {
    if (!weekLayout || loadingWeek || loadingWorkspace) return "";
    const label = weekLayout.ariaLabel;
    return `Showing ${label.charAt(0).toLowerCase()}${label.slice(1)}`;
  }, [weekLayout, loadingWeek, loadingWorkspace]);

  const openViolations = violations.filter(
    (violation) => violation.status === "open" || violation.status === "patched"
  );
  const proposedPatches = useMemo(
    () => patches.filter((patch) => patch.status === "proposed"),
    [patches]
  );
  const eventCount = loom?.events.length ?? 0;
  const activeWorkspaceError = workspaceError ?? weekError;
  const workspaceViewState = deriveViewState({
    loading: loadingWorkspace,
    error: activeWorkspaceError,
    data: loom,
    isEmpty: false,
    stale: Boolean(loom && activeWorkspaceError),
    offline: !isOnline,
  });

  useEffect(() => {
    if (consumeFocusAppHeadingFlag()) {
      const rafId = window.requestAnimationFrame(() => {
        headingRef.current?.focus({ preventScroll: true });
      });
      return () => window.cancelAnimationFrame(rafId);
    }
  }, []);

  useEffect(() => {
    if ((workspaceViewState === "error" || workspaceViewState === "offline") && !loom) {
      hadWorkspaceErrorRef.current = true;
      workspaceErrorRef.current?.focus({ preventScroll: true });
    } else if (hadWorkspaceErrorRef.current && loom && workspaceViewState === "ready") {
      hadWorkspaceErrorRef.current = false;
      headingRef.current?.focus({ preventScroll: true });
    }
  }, [loom, workspaceViewState]);

  return (
    <AppShell activeTab="loom">
      <div
        onKeyDown={(e) => {
          if (e.key === "Escape" && selectedViolationId) {
            selectViolation(null);
          }
        }}
      >
        <section className="rounded-xl border-2 border-ink bg-paper p-5 shadow-print sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <CareLabel
              tone={
                sandboxEmpty
                  ? "apricot"
                  : !hasScanned
                    ? "apricot"
                    : openViolations.length > 0
                      ? "snag"
                      : "healed"
              }
            >
              {sandboxEmpty
                ? "SANDBOX · EMPTY"
                : !hasScanned
                  ? "THE LOOM · NOT SCANNED YET"
                  : openViolations.length > 0
                    ? `${openViolations.length} OPEN SNAGS · ${proposedPatches.length} ${proposedPatches.length === 1 ? "FIX" : "FIXES"} READY`
                    : "WEEK CLEAN · NO OPEN SNAGS"}
            </CareLabel>
            {isSampleMode ? (
              <span className="font-mono text-xs text-ink/80">Sample week</span>
            ) : null}
          </div>

          <h1
            ref={headingRef}
            tabIndex={-1}
            className="mt-4 font-serif text-3xl leading-tight text-ink outline-none sm:text-4xl"
          >
            Week Loom
          </h1>

          {sandboxEmpty ? (
            <p className="mt-2 max-w-[65ch] text-base text-ink">
              The sample week is not loaded yet. Load it below before scanning.
            </p>
          ) : !hasScanned ? (
            <div className="mt-2 space-y-1">
              <p className="max-w-[65ch] text-base text-ink">
                Nothing is snagging. Scan to check your week.
              </p>
              {loom ? (
                <p className="max-w-[65ch] text-[15px] text-ink/80">
                  {`${eventCount} calendar threads loaded. Press Scan my week to check commitments against your schedule.`}
                </p>
              ) : null}
            </div>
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

        {!loom && workspaceViewState === "loading" ? (
          <LoadingSkeleton
            label="Loading your week"
            minHeight={480}
            rows={5}
            testId="loom-loading-skeleton"
            className="mt-5"
          />
        ) : null}

        {!loom && workspaceViewState === "offline" ? (
          <OfflineBanner
            containerRef={workspaceErrorRef}
            testId="loom-offline-banner"
            retryTestId="loom-retry-button"
            onRetry={() => void loadWorkspace(selectedWeek)}
            developerDetail={describePlainError(activeWorkspaceError).developerDetail}
            className="mt-5"
          />
        ) : null}

        {!loom && workspaceViewState === "error" ? (
          <ErrorState
            containerRef={workspaceErrorRef}
            testId="loom-error-state"
            retryTestId="loom-retry-button"
            label="Could not load week"
            title="Could not load your week"
            message={plainMessage(activeWorkspaceError)}
            developerDetail={describePlainError(activeWorkspaceError).developerDetail}
            onRetry={() => void loadWorkspace(selectedWeek)}
            className="mt-5"
          />
        ) : null}

        {loom && !isOnline ? (
          <OfflineBanner
            testId="loom-offline-banner"
            retryTestId="loom-retry-button"
            onRetry={() => void loadWorkspace(selectedWeek)}
            className="mt-5"
          />
        ) : loom && activeWorkspaceError ? (
          <StaleBanner
            testId="loom-stale-banner"
            retryTestId="loom-stale-retry-button"
            message={PLAIN_STALE_DATA_MESSAGE}
            onRetry={() =>
              void (weekError ? selectWeek(selectedWeek) : loadWorkspace(selectedWeek))
            }
            developerDetail={describePlainError(activeWorkspaceError).developerDetail}
            className="mt-5"
          />
        ) : null}

        {loom && peopleError ? (
          <StaleBanner
            compact
            testId="people-partial-banner"
            retryTestId="people-retry-button"
            label="Contact names"
            message={PLAIN_PARTIAL_NAMES_MESSAGE}
            onRetry={() => void retryPeople()}
            developerDetail={describePlainError(peopleError).developerDetail}
            className="mt-4"
          />
        ) : null}

        {loom && settingsStale ? (
          <StaleBanner
            compact
            testId="settings-stale-banner"
            retryTestId="settings-stale-retry-button"
            label="Settings"
            message="Showing default timezone and settings. Couldn't load your saved settings. Try again."
            onRetry={() => void loadSettings({ force: true })}
            developerDetail={describePlainError(settingsErrorObj).developerDetail}
            className="mt-4"
          />
        ) : null}

        {loom && displayTimeZone !== "Asia/Kolkata" ? (
          <p
            data-testid="sandbox-timezone-note"
            className="mt-4 rounded-lg border border-ink/25 bg-cotton px-3.5 py-2.5 text-[15px] text-ink"
          >
            The sample week is set in Asia/Kolkata time. Events keep their real times and are shown
            here in {displayTimeZone}.
          </p>
        ) : null}

        {sandboxEmpty && !loadingWorkspace && !activeWorkspaceError ? (
          <EmptyState
            testId="sandbox-empty-state"
            careLabel="FIRST RUN · SANDBOX"
            title="The sandbox is empty."
            message="Load the sample week to explore snags, proposed fixes, and the audit trail. Nothing real is connected or changed."
            actionLabel="Load the sample week"
            actionDisabled={loadingWorkspace}
            onAction={() => void handleLoadSampleWeek()}
            className="mt-5"
          />
        ) : loom && weekLayout ? (
          <div
            data-testid="loom-workspace"
            className="mt-5 grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(0,1fr)_292px]"
          >
            <div className="min-w-0 space-y-5">
              <WeekLoom
                loom={loom}
                layout={weekLayout}
                selectedEventId={selectedEventId}
                highlightedEventIds={highlightedEventIds}
                onSelectEvent={(eventId) => {
                  selectEvent(eventId);
                  if (eventId && selectedViolationId) {
                    selectViolation(null);
                  }
                }}
                unanchoredSnagCount={snagPlacement?.unanchoredActiveCount ?? 0}
                isScanning={scanStatus === "scanning"}
                scanStepIndex={scanStepIndex}
                isSandboxMode
                loadingWeek={loadingWeek || loadingWorkspace}
                weekAnnouncement={weekAnnouncement}
                onPreviousWeek={() => void handlePreviousWeek()}
                onThisWeek={() => void handleThisWeek()}
                onNextWeek={() => void handleNextWeek()}
                renderDayOverlay={(day: DayColumnLayout, dayIndex: number) =>
                  snagPlacement ? (
                    <GridSnagOverlay
                      day={day}
                      dayIndex={dayIndex}
                      daySnags={snagPlacement.byDay[day.dayKey] ?? []}
                      totalSnagCount={snagPlacement.snags.length}
                      selectedViolationId={selectedViolationId}
                      onSelectViolation={(id) => handleSelectViolation(id, { scrollToSlot: false })}
                    />
                  ) : null
                }
                renderMobileDayFooter={(day: DayColumnLayout) => {
                  if (!hasScanned || !snagPlacement) return null;
                  const daySnags = snagPlacement.byDay[day.dayKey] ?? [];
                  if (daySnags.length === 0) return null;
                  return (
                    <div className="mt-3 border-t border-ink/15 pt-2.5">
                      <span className="block font-mono text-xs font-semibold text-snag">
                        Snags on this day ({daySnags.length})
                      </span>
                      <ul
                        aria-label={`${day.weekdayLong} ${day.dateLabel} snags`}
                        className="mt-1.5 space-y-1.5"
                      >
                        {daySnags.map((snag) => {
                          const isSelected = selectedViolationId === snag.violation.id;
                          return (
                            <li key={snag.violation.id} className="text-[15px]">
                              <div
                                className={cn(
                                  "relative flex items-start gap-2 rounded-md border-2 bg-paper px-2.5 py-2 has-[>button:focus-visible]:ring-2 has-[>button:focus-visible]:ring-apricot-deep has-[>button:focus-visible]:ring-offset-1 has-[>button:focus-visible]:ring-offset-paper",
                                  isSelected
                                    ? "border-ink ring-2 ring-apricot-deep ring-offset-1 ring-offset-paper shadow-print"
                                    : "border-snag/60"
                                )}
                              >
                                <SnagKnotMark className="mt-1 h-3.5 w-3.5 shrink-0" />
                                <div className="min-w-0 flex-1">
                                  <button
                                    type="button"
                                    aria-pressed={isSelected}
                                    onClick={() =>
                                      handleSelectViolation(snag.violation.id, {
                                        scrollToSlot: false,
                                      })
                                    }
                                    className="cursor-pointer text-left text-[15px] font-semibold text-ink focus:outline-none after:absolute after:inset-0"
                                  >
                                    {snag.number}. {snag.violation.title}
                                  </button>
                                  <span className="mt-0.5 block font-mono text-xs text-snag">
                                    {snag.violation.severity} urgency
                                  </span>
                                </div>
                              </div>
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  );
                }}
              />

              {hasScanned ? (
                <FixesReadySection
                  patches={patches}
                  violations={violations}
                  peopleById={peopleById}
                  settleByPatchId={settleByPatchId}
                  settleReceiptMsByPatchId={settleReceiptMsByPatchId}
                  settleOutcomeMessageByPatchId={settleOutcomeMessageByPatchId}
                  settleErrorByPatchId={settleErrorByPatchId}
                  preparingSendDraftId={preparingSendDraftId}
                  prepareSendError={prepareSendError}
                  cancellingPatchId={cancellingPatchId}
                  revertingPatchId={revertingPatchId}
                  revertError={revertError}
                  revertFailedPatchId={revertFailedPatchId}
                  onPrepareSend={(draftId) => void handlePrepareSend(draftId)}
                  onRefreshSettle={fetchPatchSettle}
                  onCancelSend={cancelScheduledSend}
                  onRevertPatch={(targetId) => void revertPatch(targetId)}
                />
              ) : null}
            </div>

            <SnagRail
              hasScanned={hasScanned}
              snags={snagPlacement?.snags ?? []}
              commitments={loom?.commitments}
              peopleById={peopleById}
              patches={proposedPatches}
              planningPatches={planningPatches}
              planAnnouncement={planAnnouncement}
              planError={planError}
              onPlanFixes={() => void planFixes()}
              selectedViolationId={selectedViolationId}
              onSelectViolation={(id) => handleSelectViolation(id, { scrollToSlot: Boolean(id) })}
              onShowViolationWeek={(violation) => void handleShowViolationWeek(violation)}
              loadingWeek={loadingWeek || loadingWorkspace}
            />
          </div>
        ) : hasScanned ? (
          <div className="mt-5 space-y-5">
            <FixesReadySection
              patches={patches}
              violations={violations}
              peopleById={peopleById}
              settleByPatchId={settleByPatchId}
              settleReceiptMsByPatchId={settleReceiptMsByPatchId}
              settleOutcomeMessageByPatchId={settleOutcomeMessageByPatchId}
              preparingSendDraftId={preparingSendDraftId}
              cancellingPatchId={cancellingPatchId}
              revertingPatchId={revertingPatchId}
              onPrepareSend={(draftId) => void handlePrepareSend(draftId)}
              onRefreshSettle={fetchPatchSettle}
              onCancelSend={cancelScheduledSend}
              onRevertPatch={(targetId) => void revertPatch(targetId)}
            />
            <SnagRail
              hasScanned={hasScanned}
              snags={snagPlacement?.snags ?? []}
              commitments={loom?.commitments}
              peopleById={peopleById}
              patches={proposedPatches}
              planningPatches={planningPatches}
              planAnnouncement={planAnnouncement}
              planError={planError}
              onPlanFixes={() => void planFixes()}
              selectedViolationId={selectedViolationId}
              onSelectViolation={(id) => handleSelectViolation(id, { scrollToSlot: Boolean(id) })}
              onShowViolationWeek={(violation) => void handleShowViolationWeek(violation)}
              loadingWeek={loadingWeek || loadingWorkspace}
            />
          </div>
        ) : null}
      </div>
    </AppShell>
  );
}
