import { describe, expect, it } from "vitest";
import type { UserSettingsResponse } from "@contracts/types";
import { createApiClient, FixtureClient } from "@/lib/api";
import {
  COMMON_TIMEZONES,
  RULE_METADATA,
  WEEKDAY_ORDER,
  buildSettingsPatchFromDraft,
  copyDayToWeekdays,
  createDefaultSettings,
  filterTimezones,
  hasUnsavedSettingsChanges,
  isRuleOrPlanningPatch,
  isValidIanaTimezone,
  validateSettingsDraft,
} from "@/lib/settings-form";
import { createLoomStore } from "@/store/loomStore";

describe("settings-form helpers", () => {
  it("builds valid defaults matching sandbox settings", () => {
    const defaults = createDefaultSettings();
    expect(defaults.timezone).toBe("Asia/Kolkata");
    expect(defaults.horizonDays).toBe(14);
    expect(defaults.mailLookbackDays).toBe(30);
    expect(defaults.rules.FOCUS_FLOOR).toBe(false);
    expect(defaults.rules.NO_OVERLAP).toBe(true);
    expect(defaults.workingHours.mon).toEqual({ dayOff: false, start: "09:00", end: "20:00" });
    expect(defaults.workingHours.sat.dayOff).toBe(true);
    expect(defaults.workingHours.sun.dayOff).toBe(true);
    expect(validateSettingsDraft(defaults)).toEqual({});
  });

  it("validates timezone, working hours, horizon, mail lookback, and thresholds with plain messages", () => {
    const base = createDefaultSettings();
    const bad = {
      ...base,
      timezone: "Mars/Olympus",
      horizonDays: 99,
      mailLookbackDays: 3,
      workingHours: {
        ...base.workingHours,
        mon: { dayOff: false, start: "09:07", end: "17:00" },
        tue: { dayOff: false, start: "15:00", end: "15:00" },
        wed: { dayOff: false, start: "10:00", end: "10:45" },
        sat: { dayOff: true, start: "09:00", end: "09:30" }, // day off -> allowed even if < 1h
      },
      thresholds: {
        unansweredRequestDays: 0,
        renewalReminderLeadDays: 25,
        deadlineRunwayHours: 60,
        promiseBufferMinutes: -5,
        focusFloorMeetingHours: 12,
      },
    };

    const errors = validateSettingsDraft(bad);
    expect(errors.timezone).toBeTruthy();
    expect(errors.horizonDays).toBeTruthy();
    expect(errors.mailLookbackDays).toBeTruthy();
    expect(errors["workingHours.mon"]).toBeTruthy();
    expect(errors["workingHours.tue"]).toBeTruthy();
    expect(errors["workingHours.wed"]).toBeTruthy();
    expect(errors["workingHours.sat"]).toBeUndefined();
    expect(errors["thresholds.unansweredRequestDays"]).toBeTruthy();
    expect(errors["thresholds.renewalReminderLeadDays"]).toBeTruthy();
    expect(errors["thresholds.deadlineRunwayHours"]).toBeTruthy();
    expect(errors["thresholds.promiseBufferMinutes"]).toBeTruthy();
    expect(errors["thresholds.focusFloorMeetingHours"]).toBeTruthy();

    // Plain-language scan: no forbidden technical jargon in error messages or rule descriptions.
    const visibleStrings = [
      ...Object.values(errors),
      ...RULE_METADATA.map((r) => `${r.label} ${r.description}`),
    ];
    for (const text of visibleStrings) {
      expect(text).not.toMatch(/\bpatch\b/i);
      expect(text).not.toMatch(/HTTP_|\{|undefined/);
    }
  });

  it("copies one day's hours to Monday through Friday without altering weekends", () => {
    const base = createDefaultSettings();
    const updated = copyDayToWeekdays(base.workingHours, {
      dayOff: false,
      start: "10:00",
      end: "16:30",
    });
    for (const wd of ["mon", "tue", "wed", "thu", "fri"] as const) {
      expect(updated[wd]).toEqual({ dayOff: false, start: "10:00", end: "16:30" });
    }
    expect(updated.sat.dayOff).toBe(true);
    expect(updated.sun.dayOff).toBe(true);
    expect(WEEKDAY_ORDER).toHaveLength(7);
  });

  it("filters common timezones and validates IANA names", () => {
    expect(isValidIanaTimezone("Asia/Kolkata")).toBe(true);
    expect(isValidIanaTimezone("America/New_York")).toBe(true);
    expect(isValidIanaTimezone("Not/A_Zone")).toBe(false);
    expect(COMMON_TIMEZONES.length).toBeGreaterThanOrEqual(10);

    const london = filterTimezones("london");
    expect(london.some((tz) => tz.id === "Europe/London")).toBe(true);
    const kolkata = filterTimezones("kolkata");
    expect(kolkata.some((tz) => tz.id === "Asia/Kolkata")).toBe(true);
  });

  it("detects dirty state and produces minimal partial updates", () => {
    const saved = createDefaultSettings();
    expect(hasUnsavedSettingsChanges(saved, saved)).toBe(false);

    const tzOnly = { ...saved, timezone: "Europe/London" };
    expect(hasUnsavedSettingsChanges(saved, tzOnly)).toBe(true);
    const tzPatch = buildSettingsPatchFromDraft(saved, tzOnly);
    expect(tzPatch).toEqual({ timezone: "Europe/London" });
    expect(isRuleOrPlanningPatch(tzPatch)).toBe(true);
    expect(isRuleOrPlanningPatch({ mailLookbackDays: 45 })).toBe(false);

    const ruleEdit = {
      ...saved,
      workingHours: {
        ...saved.workingHours,
        wed: { dayOff: false, start: "10:00", end: "16:00" },
      },
      rules: { ...saved.rules, NO_OVERLAP: false },
    };
    expect(buildSettingsPatchFromDraft(saved, ruleEdit)).toEqual({
      workingHours: { wed: { dayOff: false, start: "10:00", end: "16:00" } },
      rules: { NO_OVERLAP: false },
    });
  });
});

describe("FixtureClient stateful settings & loomStore integration", () => {
  it("updates rules and working hours in memory, supersedes patches, and honours them in scan/plan", async () => {
    const client = new FixtureClient({ latencyMs: 0 });
    const initial = await client.getSettings();
    expect(initial.timezone).toBe("Asia/Kolkata");
    expect(initial.settingsVersion).toBe(1);

    await client.runScan();
    const firstPlan = await client.planPatches();
    expect(firstPlan).toHaveLength(5);

    // Disable NO_OVERLAP and narrow Wednesday to 10:00-16:00.
    const updated = await client.updateSettings({
      rules: { NO_OVERLAP: false },
      workingHours: { wed: { dayOff: false, start: "10:00", end: "16:00" } },
    });
    expect(updated.settingsVersion).toBe(2);
    expect(updated.rulesChanged).toBe(true);
    expect(updated.supersededPatchIds.length).toBeGreaterThan(0);

    const scanAfter = await client.runScan();
    expect(scanAfter.violations.some((v) => v.invariant === "NO_OVERLAP")).toBe(false);

    const replanned = await client.planPatches();
    const firstAction = replanned[0]?.actions[0];
    expect(firstAction?.tool).toBe("calendar_create_event");
    expect(String(firstAction?.args.start ?? "")).toContain("2026-12-02T12:00:00");
    expect(String(firstAction?.args.end ?? "")).toContain("2026-12-02T13:00:00");

    // Audit includes settings.changed
    const auditRes = await client.getAudit();
    expect(auditRes.entries.some((e) => e.event === "settings.changed")).toBe(true);

    // Reset restores defaults
    const reset = await client.resetSettings();
    expect(reset.rules.NO_OVERLAP).toBe(true);
    expect(reset.workingHours.wed.end).toBe("20:00");
  });

  it("treats timezone changes as planning changes: bumps graphVersion, supersedes proposed patches, and adjusts plan to new zone", async () => {
    const client = new FixtureClient({ latencyMs: 0 });
    await client.runScan();
    const initialPlan = await client.planPatches();
    expect(initialPlan).toHaveLength(5);

    const tzUpdated = await client.updateSettings({ timezone: "America/New_York" });
    expect(tzUpdated.timezone).toBe("America/New_York");
    expect(tzUpdated.rulesChanged).toBe(true);
    expect(tzUpdated.graphVersion).toBe(2);
    expect(tzUpdated.supersededPatchIds).toHaveLength(5);

    const patchesAfterTz = await client.getPatches();
    expect(patchesAfterTz.every((p) => p.status === "superseded")).toBe(true);

    // Rescan & replan places Wednesday work block inside America/New_York working hours (-05:00)
    await client.runScan();
    const replanned = await client.planPatches();
    const firstAction = replanned[0]?.actions[0];
    expect(String(firstAction?.args.start ?? "")).toContain("2026-12-02T12:00:00-05:00");
    expect(String(firstAction?.args.end ?? "")).toContain("2026-12-02T13:00:00-05:00");
  });

  it("loomStore falls back to Asia/Kolkata with settingsStale when getSettings fails", async () => {
    const baseClient = createApiClient({ useFixtures: true, latencyMs: 0 });
    const failingClient = Object.assign(
      Object.create(Object.getPrototypeOf(baseClient)),
      baseClient,
      {
        getSettings: async (): Promise<UserSettingsResponse & { isSample: boolean }> => {
          throw new Error("Server unreachable");
        },
      }
    );
    const store = createLoomStore({ client: failingClient });
    await store.getState().loadSettings();
    expect(store.getState().displayTimeZone).toBe("Asia/Kolkata");
    expect(store.getState().settingsStale).toBe(true);
  });
});
