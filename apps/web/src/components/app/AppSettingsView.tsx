"use client";

import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import { useRouter } from "next/navigation";
import clsx from "clsx";
import type { UserSettings, WeekdayKey } from "@contracts/types";
import { CareLabel } from "@/components/CareLabel";
import { SnagKnotMark } from "@/components/RisoIllustrations";
import { AppShell } from "@/components/app/AppShell";
import { ErrorState, LoadingSkeleton, OfflineBanner, StaleBanner } from "@/components/app/states";
import { Button } from "@/components/ui/Button";
import { ApiError } from "@/lib/errors";
import {
  END_TIME_OPTIONS,
  RULE_METADATA,
  SANDBOX_ORIGIN_TIMEZONE,
  START_TIME_OPTIONS,
  WEEKDAY_LABELS,
  WEEKDAY_ORDER,
  buildSettingsPatchFromDraft,
  cloneUserSettings,
  copyDayToWeekdays,
  createDefaultSettings,
  filterTimezones,
  hasUnsavedSettingsChanges,
  validateSettingsDraft,
  type ThresholdKey,
} from "@/lib/settings-form";
import { useOnlineStatus } from "@/lib/useOnlineStatus";
import {
  PLAIN_STALE_DATA_MESSAGE,
  deriveViewState,
  describePlainError,
  plainMessage,
} from "@/lib/view-state";
import { useLoomStore } from "@/store/loomStore";

type NumericFieldKey = "horizonDays" | "mailLookbackDays" | `thresholds.${ThresholdKey}`;

function extractNumericInputs(settings: UserSettings): Record<NumericFieldKey, string> {
  return {
    horizonDays: String(settings.horizonDays),
    mailLookbackDays: String(settings.mailLookbackDays),
    "thresholds.unansweredRequestDays": String(settings.thresholds.unansweredRequestDays),
    "thresholds.renewalReminderLeadDays": String(settings.thresholds.renewalReminderLeadDays),
    "thresholds.deadlineRunwayHours": String(settings.thresholds.deadlineRunwayHours),
    "thresholds.promiseBufferMinutes": String(settings.thresholds.promiseBufferMinutes),
    "thresholds.focusFloorMeetingHours": String(settings.thresholds.focusFloorMeetingHours),
  };
}

function parseWholeNumber(raw: string): number {
  const trimmed = raw.trim();
  if (!/^-?\d+$/.test(trimmed)) return Number.NaN;
  return Number.parseInt(trimmed, 10);
}

function FieldErrorLine({
  id,
  message,
  testId,
}: {
  id: string;
  message?: string;
  testId?: string;
}) {
  if (!message) return null;
  return (
    <p
      id={id}
      data-testid={testId}
      role="alert"
      className="mt-1.5 flex items-start gap-1.5 text-[15px] font-semibold text-snag"
    >
      <SnagKnotMark className="mt-1 h-3.5 w-3.5 shrink-0" />
      <span>{message}</span>
    </p>
  );
}

export function AppSettingsView() {
  const router = useRouter();
  const isOnline = useOnlineStatus();

  const savedSettings = useLoomStore((s) => s.settings);
  const loadingSettings = useLoomStore((s) => s.loadingSettings);
  const savingSettings = useLoomStore((s) => s.savingSettings);
  const settingsStale = useLoomStore((s) => s.settingsStale);
  const settingsErrorObj = useLoomStore((s) => s.settingsErrorObj);
  const settingsNeedsRescan = useLoomStore((s) => s.settingsNeedsRescan);
  const scanStatus = useLoomStore((s) => s.scanStatus);
  const scanError = useLoomStore((s) => s.scanError);
  const isSampleMode = useLoomStore((s) => s.isSampleMode);

  const loadSettings = useLoomStore((s) => s.loadSettings);
  const saveSettings = useLoomStore((s) => s.saveSettings);
  const resetSettingsToDefaults = useLoomStore((s) => s.resetSettingsToDefaults);
  const runScan = useLoomStore((s) => s.runScan);

  const [draft, setDraft] = useState<UserSettings>(() =>
    savedSettings ? cloneUserSettings(savedSettings) : createDefaultSettings()
  );
  const [numericInputs, setNumericInputs] = useState<Record<NumericFieldKey, string>>(() =>
    extractNumericInputs(savedSettings ?? createDefaultSettings())
  );
  const [tzFilter, setTzFilter] = useState("");
  const [showValidation, setShowValidation] = useState(false);
  const [serverFieldErrors, setServerFieldErrors] = useState<Record<string, string>>({});
  const [saveError, setSaveError] = useState<unknown | null>(null);
  const [statusMessage, setStatusMessage] = useState("");
  const [statusTone, setStatusTone] = useState<"neutral" | "saved" | "error">("neutral");
  const [confirmingReset, setConfirmingReset] = useState(false);
  const [rescanningAfterSave, setRescanningAfterSave] = useState(false);

  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const loadErrorRef = useRef<HTMLDivElement | null>(null);
  const saveErrorRef = useRef<HTMLDivElement | null>(null);
  const hydratedVersionRef = useRef<number | null>(savedSettings?.settingsVersion ?? null);
  const hadLoadErrorRef = useRef(false);

  const tzFilterId = useId();
  const tzSelectId = useId();
  const horizonId = useId();
  const mailLookbackId = useId();

  useEffect(() => {
    void loadSettings({ force: true });
  }, [loadSettings]);

  // Hydrate form from saved settings when first loaded or when settingsVersion updates externally
  useEffect(() => {
    if (!savedSettings) return;
    if (hydratedVersionRef.current !== savedSettings.settingsVersion) {
      hydratedVersionRef.current = savedSettings.settingsVersion;
      const cloned = cloneUserSettings(savedSettings);
      setDraft(cloned);
      setNumericInputs(extractNumericInputs(cloned));
      setServerFieldErrors({});
      setShowValidation(false);
    }
  }, [savedSettings]);

  const viewState = deriveViewState({
    loading: loadingSettings,
    error: !savedSettings ? settingsErrorObj : null,
    data: savedSettings,
    isEmpty: false,
    stale: Boolean(savedSettings && settingsStale),
    offline: !isOnline,
  });

  useEffect(() => {
    if ((viewState === "error" || viewState === "offline") && !savedSettings) {
      hadLoadErrorRef.current = true;
      loadErrorRef.current?.focus({ preventScroll: true });
    } else if (hadLoadErrorRef.current && savedSettings && viewState === "ready") {
      hadLoadErrorRef.current = false;
      headingRef.current?.focus({ preventScroll: true });
    }
  }, [savedSettings, viewState]);

  useEffect(() => {
    if (saveError) {
      saveErrorRef.current?.focus({ preventScroll: true });
    }
  }, [saveError]);

  useEffect(() => {
    if (confirmingReset) {
      document.getElementById("settings-reset-confirm-button")?.focus({ preventScroll: true });
    }
  }, [confirmingReset]);

  const effectiveSaved = useMemo(
    () => (savedSettings ? cloneUserSettings(savedSettings) : createDefaultSettings()),
    [savedSettings]
  );

  const isDirty = useMemo(
    () => (savedSettings ? hasUnsavedSettingsChanges(effectiveSaved, draft) : false),
    [draft, effectiveSaved, savedSettings]
  );

  const clientErrors = useMemo(() => validateSettingsDraft(draft), [draft]);
  const displayedErrors = useMemo(() => {
    const merged: Record<string, string> = {};
    if (showValidation) {
      Object.assign(merged, clientErrors);
    }
    Object.assign(merged, serverFieldErrors);
    return merged;
  }, [clientErrors, serverFieldErrors, showValidation]);

  const filteredTimezones = useMemo(
    () => filterTimezones(tzFilter, draft.timezone),
    [draft.timezone, tzFilter]
  );

  function clearFieldError(key: string) {
    setSaveError(null);
    setServerFieldErrors((prev) => {
      if (!(key in prev)) return prev;
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }

  function handleNumericChange(key: NumericFieldKey, rawValue: string) {
    setNumericInputs((prev) => ({ ...prev, [key]: rawValue }));
    clearFieldError(key);
    const parsed = parseWholeNumber(rawValue);
    if (key === "horizonDays") {
      setDraft((prev) => ({ ...prev, horizonDays: parsed }));
    } else if (key === "mailLookbackDays") {
      setDraft((prev) => ({ ...prev, mailLookbackDays: parsed }));
    } else {
      const thresholdKey = key.replace("thresholds.", "") as ThresholdKey;
      setDraft((prev) => ({
        ...prev,
        thresholds: { ...prev.thresholds, [thresholdKey]: parsed },
      }));
    }
  }

  function handleDayChange(
    wd: WeekdayKey,
    patch: Partial<{ dayOff: boolean; start: string; end: string }>
  ) {
    clearFieldError(`workingHours.${wd}`);
    setDraft((prev) => ({
      ...prev,
      workingHours: {
        ...prev.workingHours,
        [wd]: { ...prev.workingHours[wd], ...patch },
      },
    }));
  }

  function handleCopyToWeekdays(sourceDay: WeekdayKey) {
    setSaveError(null);
    setDraft((prev) => ({
      ...prev,
      workingHours: copyDayToWeekdays(prev.workingHours, prev.workingHours[sourceDay]),
    }));
    setStatusTone("neutral");
    setStatusMessage(`Copied ${WEEKDAY_LABELS[sourceDay]} hours to Monday through Friday.`);
  }

  async function submitSave() {
    setShowValidation(true);
    setSaveError(null);
    setServerFieldErrors({});

    const errors = validateSettingsDraft(draft);
    if (Object.keys(errors).length > 0) {
      setStatusTone("error");
      setStatusMessage("Check the highlighted fields before saving.");
      const firstKey = Object.keys(errors)[0];
      if (firstKey) {
        const target = document.querySelector<HTMLElement>(`[data-field-key="${firstKey}"]`);
        target?.focus({ preventScroll: true });
      }
      return;
    }

    const patch = buildSettingsPatchFromDraft(effectiveSaved, draft);
    if (Object.keys(patch).length === 0) {
      setStatusTone("neutral");
      setStatusMessage("No changes to save.");
      return;
    }

    try {
      const updated = await saveSettings(patch);
      hydratedVersionRef.current = updated.settingsVersion;
      const cloned = cloneUserSettings(updated);
      setDraft(cloned);
      setNumericInputs(extractNumericInputs(cloned));
      setShowValidation(false);
      setServerFieldErrors({});
      setSaveError(null);
      setStatusTone("saved");
      setStatusMessage(
        updated.rulesChanged
          ? "Saved. Scan again to apply your new rules."
          : "Saved. Display timezone updated."
      );
    } catch (error) {
      setSaveError(error);
      if (error instanceof ApiError && error.fieldErrors) {
        setServerFieldErrors(error.fieldErrors);
      }
    }
  }

  async function handleFormSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    await submitSave();
  }

  async function handleConfirmReset() {
    setSaveError(null);
    setServerFieldErrors({});
    try {
      const restored = await resetSettingsToDefaults();
      hydratedVersionRef.current = restored.settingsVersion;
      const cloned = cloneUserSettings(restored);
      setDraft(cloned);
      setNumericInputs(extractNumericInputs(cloned));
      setTzFilter("");
      setShowValidation(false);
      setConfirmingReset(false);
      setStatusTone("saved");
      setStatusMessage(
        restored.rulesChanged
          ? "Defaults restored. Scan again to apply your new rules."
          : "Defaults restored."
      );
      window.requestAnimationFrame(() => {
        document.getElementById("settings-reset-button")?.focus({ preventScroll: true });
      });
    } catch (error) {
      setConfirmingReset(false);
      setSaveError(error);
    }
  }

  async function handleScanAgain() {
    if (scanStatus === "scanning" || rescanningAfterSave) return;
    setRescanningAfterSave(true);
    try {
      const ok = await runScan();
      if (ok) {
        router.push("/app");
      }
    } finally {
      setRescanningAfterSave(false);
    }
  }

  const isScanningNow = scanStatus === "scanning" || rescanningAfterSave;

  return (
    <AppShell activeTab="settings" headerVariant="compact">
      <div className="space-y-5">
        <section className="rounded-xl border-2 border-ink bg-paper p-5 shadow-print sm:p-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-2">
              <CareLabel tone="apricot">
                {isDirty ? "UNSAVED CHANGES" : "RULES & SCHEDULE"}
              </CareLabel>
              {isDirty ? (
                <span
                  data-testid="settings-dirty-badge"
                  className="inline-flex items-center rounded-full border border-ink bg-apricot-wash px-2.5 py-0.5 font-mono text-xs font-semibold text-ink"
                >
                  Unsaved changes
                </span>
              ) : null}
            </div>
            {isSampleMode ? (
              <span className="font-mono text-xs text-ink/80">Sample data</span>
            ) : null}
          </div>

          <h1
            ref={headingRef}
            tabIndex={-1}
            className="mt-4 font-serif text-3xl leading-tight text-ink outline-none sm:text-4xl"
          >
            Settings
          </h1>
          <p className="mt-2 max-w-[65ch] text-[15px] leading-relaxed text-ink/85">
            Choose your timezone, working hours, look-ahead window, and which commitment rules run
            when Lifelint checks your week.
          </p>
        </section>

        {!savedSettings && viewState === "loading" ? (
          <LoadingSkeleton
            label="Loading settings"
            minHeight={420}
            rows={5}
            testId="settings-loading-skeleton"
          />
        ) : null}

        {!savedSettings && viewState === "offline" ? (
          <OfflineBanner
            containerRef={loadErrorRef}
            testId="settings-offline-banner"
            retryTestId="settings-retry-button"
            onRetry={() => void loadSettings({ force: true })}
            developerDetail={describePlainError(settingsErrorObj).developerDetail}
          />
        ) : null}

        {!savedSettings && viewState === "error" ? (
          <ErrorState
            containerRef={loadErrorRef}
            testId="settings-load-error"
            retryTestId="settings-retry-button"
            label="Could not load settings"
            title="Could not load your settings"
            message={plainMessage(settingsErrorObj)}
            developerDetail={describePlainError(settingsErrorObj).developerDetail}
            onRetry={() => void loadSettings({ force: true })}
            secondaryHref="/app"
            secondaryLabel="Back to the week"
            announce
          />
        ) : null}

        {savedSettings && !isOnline ? (
          <OfflineBanner
            testId="settings-offline-banner"
            retryTestId="settings-retry-button"
            onRetry={() => void loadSettings({ force: true })}
          />
        ) : savedSettings && settingsStale ? (
          <StaleBanner
            testId="settings-stale-banner"
            retryTestId="settings-stale-retry-button"
            message={PLAIN_STALE_DATA_MESSAGE}
            onRetry={() => void loadSettings({ force: true })}
            developerDetail={describePlainError(settingsErrorObj).developerDetail}
          />
        ) : null}

        {savedSettings ? (
          <form
            noValidate
            onSubmit={(e) => void handleFormSubmit(e)}
            data-testid="settings-form"
            className="space-y-5"
          >
            {/* Section 1: Time */}
            <section
              aria-labelledby="settings-time-heading"
              className="rounded-xl border-2 border-ink bg-paper p-5 shadow-print sm:p-6"
            >
              <h2 id="settings-time-heading" className="font-serif text-2xl leading-snug text-ink">
                Time
              </h2>
              <p className="mt-1 max-w-[65ch] text-[15px] text-ink/85">
                Pick the timezone used to display your week, audit timestamps, and schedule edits.
              </p>

              <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div>
                  <label htmlFor={tzFilterId} className="block text-[15px] font-semibold text-ink">
                    Filter timezones
                  </label>
                  <input
                    id={tzFilterId}
                    data-testid="settings-timezone-filter"
                    type="text"
                    value={tzFilter}
                    onChange={(e) => setTzFilter(e.target.value)}
                    placeholder="Type a city, region, or zone (e.g. London)"
                    className="mt-1.5 min-h-[44px] w-full rounded-lg border-2 border-ink bg-paper px-3 py-2 text-[15px] text-ink placeholder:text-ink/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-apricot-deep"
                  />
                  <p className="mt-1 font-mono text-xs text-ink/75">
                    Matches common zones or any valid IANA name (Area/City).
                  </p>
                </div>

                <div>
                  <label htmlFor={tzSelectId} className="block text-[15px] font-semibold text-ink">
                    Display timezone
                  </label>
                  <select
                    id={tzSelectId}
                    data-testid="settings-timezone-select"
                    data-field-key="timezone"
                    value={draft.timezone}
                    onChange={(e) => {
                      clearFieldError("timezone");
                      setDraft((prev) => ({ ...prev, timezone: e.target.value }));
                    }}
                    aria-invalid={Boolean(displayedErrors.timezone)}
                    aria-describedby={displayedErrors.timezone ? "err-timezone" : undefined}
                    className="mt-1.5 min-h-[44px] w-full rounded-lg border-2 border-ink bg-paper px-3 py-2 text-[15px] text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-apricot-deep"
                  >
                    {filteredTimezones.length === 0 ? (
                      <option value={draft.timezone}>{draft.timezone}</option>
                    ) : (
                      filteredTimezones.map((tz) => (
                        <option key={tz.id} value={tz.id}>
                          {tz.label}
                        </option>
                      ))
                    )}
                  </select>
                  <FieldErrorLine
                    id="err-timezone"
                    testId="settings-error-timezone"
                    message={displayedErrors.timezone}
                  />
                </div>
              </div>

              <p
                data-testid="settings-sandbox-tz-note"
                className={clsx(
                  "mt-4 rounded-lg border px-3.5 py-2.5 text-[15px] text-ink",
                  draft.timezone !== SANDBOX_ORIGIN_TIMEZONE
                    ? "border-ink bg-apricot-wash/75"
                    : "border-ink/25 bg-cotton"
                )}
              >
                Your working hours and day boundaries follow this timezone. Changing it asks you to
                scan again. Sample events keep their real time (the sample week is set in{" "}
                {SANDBOX_ORIGIN_TIMEZONE} time).
              </p>
            </section>

            {/* Section 2: Working hours */}
            <section
              aria-labelledby="settings-hours-heading"
              className="rounded-xl border-2 border-ink bg-paper p-5 shadow-print sm:p-6"
            >
              <h2 id="settings-hours-heading" className="font-serif text-2xl leading-snug text-ink">
                Working hours
              </h2>
              <p className="mt-1 max-w-[65ch] text-[15px] text-ink/85">
                Lifelint only schedules suggested work blocks inside these hours and skips days
                marked off.
              </p>

              <div className="mt-4 divide-y divide-ink/15 border-t border-b border-ink/15">
                {WEEKDAY_ORDER.map((wd) => {
                  const day = draft.workingHours[wd];
                  const label = WEEKDAY_LABELS[wd];
                  const fieldKey = `workingHours.${wd}`;
                  const err = displayedErrors[fieldKey];
                  const errId = `err-hours-${wd}`;
                  const offId = `hours-${wd}-off`;
                  const startId = `hours-${wd}-start`;
                  const endId = `hours-${wd}-end`;

                  return (
                    <div key={wd} data-testid={`working-hours-row-${wd}`} className="py-3.5">
                      <div className="flex flex-col gap-3 lg:flex-row lg:items-center lg:justify-between">
                        <div className="flex flex-wrap items-center gap-3 sm:min-w-[190px]">
                          <span className="min-w-[96px] text-[15px] font-semibold text-ink">
                            {label}
                          </span>
                          <label
                            htmlFor={offId}
                            className="inline-flex min-h-[36px] cursor-pointer items-center gap-2 text-[15px] text-ink"
                          >
                            <input
                              id={offId}
                              data-testid={`hours-${wd}-dayoff`}
                              type="checkbox"
                              checked={day.dayOff}
                              onChange={(e) => handleDayChange(wd, { dayOff: e.target.checked })}
                              className="h-4 w-4 rounded border-2 border-ink accent-apricot-deep"
                            />
                            <span>Day off</span>
                          </label>
                        </div>

                        <div className="flex flex-wrap items-center gap-2.5">
                          <div className="flex items-center gap-1.5">
                            <label
                              htmlFor={startId}
                              className="font-mono text-xs font-semibold text-ink/80"
                            >
                              Start
                            </label>
                            <select
                              id={startId}
                              aria-label={`${label} start time`}
                              data-testid={`hours-${wd}-start`}
                              data-field-key={fieldKey}
                              value={day.start}
                              disabled={day.dayOff}
                              aria-invalid={Boolean(err)}
                              aria-describedby={err ? errId : undefined}
                              onChange={(e) => handleDayChange(wd, { start: e.target.value })}
                              className="min-h-[40px] rounded-lg border-2 border-ink bg-paper px-2.5 py-1.5 font-mono text-xs font-semibold text-ink disabled:cursor-not-allowed disabled:bg-cotton disabled:text-ink/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-apricot-deep"
                            >
                              {START_TIME_OPTIONS.map((slot) => (
                                <option key={slot} value={slot}>
                                  {slot}
                                </option>
                              ))}
                            </select>
                          </div>

                          <div className="flex items-center gap-1.5">
                            <label
                              htmlFor={endId}
                              className="font-mono text-xs font-semibold text-ink/80"
                            >
                              End
                            </label>
                            <select
                              id={endId}
                              aria-label={`${label} end time`}
                              data-testid={`hours-${wd}-end`}
                              value={day.end}
                              disabled={day.dayOff}
                              aria-invalid={Boolean(err)}
                              aria-describedby={err ? errId : undefined}
                              onChange={(e) => handleDayChange(wd, { end: e.target.value })}
                              className="min-h-[40px] rounded-lg border-2 border-ink bg-paper px-2.5 py-1.5 font-mono text-xs font-semibold text-ink disabled:cursor-not-allowed disabled:bg-cotton disabled:text-ink/55 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-apricot-deep"
                            >
                              {END_TIME_OPTIONS.map((slot) => (
                                <option key={slot} value={slot}>
                                  {slot}
                                </option>
                              ))}
                            </select>
                          </div>

                          <Button
                            type="button"
                            tone="paper"
                            size="sm"
                            data-testid={`hours-${wd}-copy-weekdays`}
                            aria-label={`Copy to weekdays from ${label}`}
                            onClick={() => handleCopyToWeekdays(wd)}
                          >
                            Copy to weekdays
                          </Button>
                        </div>
                      </div>

                      <FieldErrorLine
                        id={errId}
                        testId={`settings-error-hours-${wd}`}
                        message={err}
                      />
                    </div>
                  );
                })}
              </div>
            </section>

            {/* Section 3: Looking ahead */}
            <section
              aria-labelledby="settings-horizon-heading"
              className="rounded-xl border-2 border-ink bg-paper p-5 shadow-print sm:p-6"
            >
              <h2
                id="settings-horizon-heading"
                className="font-serif text-2xl leading-snug text-ink"
              >
                Looking ahead
              </h2>
              <p className="mt-1 max-w-[65ch] text-[15px] text-ink/85">
                Control how far ahead commitment checks scan for upcoming deadlines and renewals.
              </p>

              <div className="mt-4 grid grid-cols-1 gap-4 sm:grid-cols-2">
                <div className="rounded-lg border border-ink/25 bg-cotton/50 p-4">
                  <label htmlFor={horizonId} className="block text-[15px] font-semibold text-ink">
                    Look-ahead horizon
                  </label>
                  <p className="mt-1 text-[15px] text-ink/80">
                    How many days ahead rules check for promises, deadlines, and renewals.
                  </p>
                  <div className="mt-3 flex items-center gap-2">
                    <input
                      id={horizonId}
                      data-testid="settings-horizon-input"
                      data-field-key="horizonDays"
                      type="text"
                      inputMode="numeric"
                      value={numericInputs.horizonDays}
                      onChange={(e) => handleNumericChange("horizonDays", e.target.value)}
                      aria-invalid={Boolean(displayedErrors.horizonDays)}
                      aria-describedby={
                        displayedErrors.horizonDays
                          ? "horizon-hint err-horizonDays"
                          : "horizon-hint"
                      }
                      className="min-h-[44px] w-24 rounded-lg border-2 border-ink bg-paper px-3 py-2 font-mono text-[15px] font-semibold text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-apricot-deep"
                    />
                    <span className="font-mono text-xs font-semibold text-ink/80">days</span>
                  </div>
                  <p id="horizon-hint" className="mt-1.5 font-mono text-xs text-ink/75">
                    Allowed range: 7 to 60 days (default 14).
                  </p>
                  <FieldErrorLine
                    id="err-horizonDays"
                    testId="settings-error-horizonDays"
                    message={displayedErrors.horizonDays}
                  />
                </div>

                <div className="rounded-lg border border-ink/25 bg-cotton/50 p-4">
                  <div className="flex flex-wrap items-center gap-2">
                    <label
                      htmlFor={mailLookbackId}
                      className="block text-[15px] font-semibold text-ink"
                    >
                      Mail lookback window
                    </label>
                    <span
                      data-testid="settings-mail-lookback-planned"
                      className="inline-flex items-center rounded-full border border-ink/40 bg-paper px-2 py-0.5 font-mono text-xs font-semibold text-ink"
                    >
                      Planned
                    </span>
                  </div>
                  <p className="mt-1 text-[15px] text-ink/80">
                    Stored now; applies once live Google mail sync is connected.
                  </p>
                  <div className="mt-3 flex items-center gap-2">
                    <input
                      id={mailLookbackId}
                      data-testid="settings-mail-lookback-input"
                      data-field-key="mailLookbackDays"
                      type="text"
                      inputMode="numeric"
                      value={numericInputs.mailLookbackDays}
                      onChange={(e) => handleNumericChange("mailLookbackDays", e.target.value)}
                      aria-invalid={Boolean(displayedErrors.mailLookbackDays)}
                      aria-describedby={
                        displayedErrors.mailLookbackDays
                          ? "lookback-hint err-mailLookbackDays"
                          : "lookback-hint"
                      }
                      className="min-h-[44px] w-24 rounded-lg border-2 border-ink bg-paper px-3 py-2 font-mono text-[15px] font-semibold text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-apricot-deep"
                    />
                    <span className="font-mono text-xs font-semibold text-ink/80">days</span>
                  </div>
                  <p id="lookback-hint" className="mt-1.5 font-mono text-xs text-ink/75">
                    Allowed range: 7 to 90 days (default 30).
                  </p>
                  <FieldErrorLine
                    id="err-mailLookbackDays"
                    testId="settings-error-mailLookbackDays"
                    message={displayedErrors.mailLookbackDays}
                  />
                </div>
              </div>
            </section>

            {/* Section 4: Rules */}
            <section
              aria-labelledby="settings-rules-heading"
              className="rounded-xl border-2 border-ink bg-paper p-5 shadow-print sm:p-6"
            >
              <h2 id="settings-rules-heading" className="font-serif text-2xl leading-snug text-ink">
                Rules
              </h2>
              <p className="mt-1 max-w-[65ch] text-[15px] text-ink/85">
                Turn individual checks on or off and adjust their thresholds. Changes take effect on
                your next scan.
              </p>

              <ul className="mt-4 space-y-3">
                {RULE_METADATA.map((rule) => {
                  const enabled = draft.rules[rule.id];
                  const toggleId = `rule-toggle-${rule.id}`;
                  const thresholdFieldKey = rule.thresholdKey
                    ? (`thresholds.${rule.thresholdKey}` as NumericFieldKey)
                    : null;
                  const thresholdInputId = rule.thresholdKey
                    ? `threshold-${rule.thresholdKey}`
                    : undefined;
                  const thresholdErr = thresholdFieldKey
                    ? displayedErrors[thresholdFieldKey]
                    : undefined;
                  const thresholdErrId = rule.thresholdKey
                    ? `err-threshold-${rule.thresholdKey}`
                    : undefined;

                  return (
                    <li
                      key={rule.id}
                      data-testid={`rule-row-${rule.id}`}
                      className={clsx(
                        "rounded-xl border-2 p-4 transition-colors",
                        enabled ? "border-ink bg-paper" : "border-ink/30 bg-cotton/70"
                      )}
                    >
                      <div className="flex flex-col gap-3 sm:flex-row sm:items-start sm:justify-between">
                        <div className="min-w-0 flex-1">
                          <label
                            htmlFor={toggleId}
                            className="inline-flex cursor-pointer items-center gap-2.5 text-[15px] font-semibold text-ink"
                          >
                            <input
                              id={toggleId}
                              data-testid={`rule-toggle-${rule.id}`}
                              type="checkbox"
                              checked={enabled}
                              onChange={(e) => {
                                clearFieldError(`rules.${rule.id}`);
                                setDraft((prev) => ({
                                  ...prev,
                                  rules: { ...prev.rules, [rule.id]: e.target.checked },
                                }));
                              }}
                              className="h-4 w-4 shrink-0 rounded border-2 border-ink accent-apricot-deep"
                            />
                            <span>{rule.label}</span>
                          </label>
                          <p className="mt-1.5 pl-6 text-[15px] leading-relaxed text-ink/85">
                            {rule.description}
                          </p>
                        </div>

                        {rule.thresholdKey && thresholdFieldKey && thresholdInputId ? (
                          <div className="pl-6 sm:w-[240px] sm:shrink-0 sm:pl-0">
                            <label
                              htmlFor={thresholdInputId}
                              className="block font-mono text-xs font-semibold text-ink/85"
                            >
                              {rule.thresholdLabel}
                            </label>
                            <div className="mt-1.5 flex items-center gap-2">
                              <input
                                id={thresholdInputId}
                                data-testid={`threshold-input-${rule.thresholdKey}`}
                                data-field-key={thresholdFieldKey}
                                type="text"
                                inputMode="numeric"
                                value={numericInputs[thresholdFieldKey]}
                                onChange={(e) =>
                                  handleNumericChange(thresholdFieldKey, e.target.value)
                                }
                                aria-invalid={Boolean(thresholdErr)}
                                aria-describedby={
                                  thresholdErr && thresholdErrId
                                    ? `hint-${rule.thresholdKey} ${thresholdErrId}`
                                    : `hint-${rule.thresholdKey}`
                                }
                                className="min-h-[40px] w-20 rounded-lg border-2 border-ink bg-paper px-2.5 py-1.5 font-mono text-[15px] font-semibold text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-apricot-deep"
                              />
                              <span className="font-mono text-xs font-semibold text-ink/80">
                                {rule.thresholdUnit}
                              </span>
                            </div>
                            <p
                              id={`hint-${rule.thresholdKey}`}
                              className="mt-1 font-mono text-xs text-ink/75"
                            >
                              {rule.min} to {rule.max} {rule.thresholdUnit}
                            </p>
                            {thresholdErrId ? (
                              <FieldErrorLine
                                id={thresholdErrId}
                                testId={`settings-error-${rule.thresholdKey}`}
                                message={thresholdErr}
                              />
                            ) : null}
                          </div>
                        ) : null}
                      </div>
                    </li>
                  );
                })}
              </ul>
            </section>

            {/* Save error (preserves form values) */}
            {saveError ? (
              <ErrorState
                compact
                announce
                containerRef={saveErrorRef}
                testId="settings-save-error"
                retryTestId="settings-save-retry-button"
                label="Could not save settings"
                message={plainMessage(saveError)}
                developerDetail={describePlainError(saveError).developerDetail}
                onRetry={() => void submitSave()}
              />
            ) : null}

            {/* Scan error if Scan again fails */}
            {scanError ? (
              <ErrorState
                compact
                announce
                testId="settings-scan-error"
                retryTestId="settings-scan-retry-button"
                label="Could not scan week"
                message={plainMessage(scanError)}
                developerDetail={describePlainError(scanError).developerDetail}
                onRetry={() => void handleScanAgain()}
              />
            ) : null}

            {/* Action bar + polite announcement + Scan again */}
            <section
              aria-label="Save or reset settings"
              className="rounded-xl border-2 border-ink bg-paper p-5 shadow-print"
            >
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  <Button
                    type="submit"
                    tone="primary"
                    data-testid="settings-save-button"
                    disabled={savingSettings}
                    aria-busy={savingSettings}
                  >
                    {savingSettings ? "Saving..." : "Save settings"}
                  </Button>

                  {settingsNeedsRescan ? (
                    <Button
                      type="button"
                      tone="paper"
                      data-testid="settings-scan-again-button"
                      disabled={isScanningNow}
                      aria-busy={isScanningNow}
                      onClick={() => void handleScanAgain()}
                    >
                      {isScanningNow ? "Scanning..." : "Scan again"}
                    </Button>
                  ) : null}
                </div>

                {!confirmingReset ? (
                  <Button
                    id="settings-reset-button"
                    type="button"
                    tone="paper"
                    data-testid="settings-reset-button"
                    disabled={savingSettings}
                    onClick={() => setConfirmingReset(true)}
                  >
                    Reset to defaults
                  </Button>
                ) : null}
              </div>

              {confirmingReset ? (
                <div
                  role="region"
                  aria-label="Confirm reset settings"
                  data-testid="settings-reset-confirm"
                  className="mt-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border-2 border-ink bg-apricot-wash p-3.5"
                >
                  <p className="text-[15px] font-medium text-ink">
                    Restore default timezone, working hours, and rules? Any proposed fixes will be
                    replaced after you scan again.
                  </p>
                  <div className="flex flex-wrap items-center gap-2">
                    <Button
                      id="settings-reset-confirm-button"
                      type="button"
                      tone="primary"
                      size="sm"
                      data-testid="settings-reset-confirm-button"
                      disabled={savingSettings}
                      onClick={() => void handleConfirmReset()}
                    >
                      {savingSettings ? "Resetting..." : "Confirm reset"}
                    </Button>
                    <Button
                      type="button"
                      tone="paper"
                      size="sm"
                      data-testid="settings-reset-cancel-button"
                      disabled={savingSettings}
                      onClick={() => {
                        setConfirmingReset(false);
                        window.requestAnimationFrame(() => {
                          document
                            .getElementById("settings-reset-button")
                            ?.focus({ preventScroll: true });
                        });
                      }}
                    >
                      Cancel
                    </Button>
                  </div>
                </div>
              ) : null}

              <div
                role="status"
                aria-live="polite"
                data-testid="settings-live-status"
                className={clsx(
                  "mt-3 text-[15px] font-semibold",
                  statusMessage
                    ? statusTone === "saved"
                      ? "text-healed"
                      : statusTone === "error"
                        ? "text-snag"
                        : "text-ink"
                    : "sr-only"
                )}
              >
                {statusMessage}
              </div>
            </section>
          </form>
        ) : null}
      </div>
    </AppShell>
  );
}
