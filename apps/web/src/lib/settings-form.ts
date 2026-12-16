import type {
  DayWorkingHours,
  InvariantId,
  RuleEnabledMap,
  RuleThresholds,
  UserSettings,
  UserSettingsPatch,
  WeekdayKey,
  WorkingHoursMap,
} from "@contracts/types";
import { DISPLAY_TZ } from "./loom-layout";

export const SANDBOX_ORIGIN_TIMEZONE = DISPLAY_TZ;

export const WEEKDAY_ORDER: readonly WeekdayKey[] = [
  "mon",
  "tue",
  "wed",
  "thu",
  "fri",
  "sat",
  "sun",
];

export const WEEKDAY_LABELS: Readonly<Record<WeekdayKey, string>> = {
  mon: "Monday",
  tue: "Tuesday",
  wed: "Wednesday",
  thu: "Thursday",
  fri: "Friday",
  sat: "Saturday",
  sun: "Sunday",
};

export interface TimezoneOption {
  id: string;
  label: string;
  region: string;
}

export const COMMON_TIMEZONES: readonly TimezoneOption[] = [
  {
    id: "Asia/Kolkata",
    label: "India Standard Time (Asia/Kolkata)",
    region: "India · Bengaluru, Mumbai, Delhi",
  },
  { id: "UTC", label: "Coordinated Universal Time (UTC)", region: "Global" },
  { id: "Europe/London", label: "London (Europe/London)", region: "United Kingdom" },
  { id: "Europe/Berlin", label: "Berlin (Europe/Berlin)", region: "Central Europe" },
  { id: "Europe/Paris", label: "Paris (Europe/Paris)", region: "Central Europe" },
  { id: "America/New_York", label: "New York (America/New_York)", region: "US Eastern" },
  { id: "America/Chicago", label: "Chicago (America/Chicago)", region: "US Central" },
  { id: "America/Denver", label: "Denver (America/Denver)", region: "US Mountain" },
  { id: "America/Los_Angeles", label: "Los Angeles (America/Los_Angeles)", region: "US Pacific" },
  { id: "America/Toronto", label: "Toronto (America/Toronto)", region: "Canada Eastern" },
  { id: "America/Sao_Paulo", label: "Sao Paulo (America/Sao_Paulo)", region: "Brazil" },
  { id: "Asia/Dubai", label: "Dubai (Asia/Dubai)", region: "UAE" },
  { id: "Asia/Singapore", label: "Singapore (Asia/Singapore)", region: "Singapore" },
  { id: "Asia/Tokyo", label: "Tokyo (Asia/Tokyo)", region: "Japan" },
  { id: "Australia/Sydney", label: "Sydney (Australia/Sydney)", region: "Australia" },
];

export type ThresholdKey = keyof RuleThresholds;

export interface RuleSpec {
  id: InvariantId;
  label: string;
  description: string;
  thresholdKey?: ThresholdKey;
  thresholdLabel?: string;
  thresholdUnit?: string;
  min?: number;
  max?: number;
}

export const RULE_METADATA: readonly RuleSpec[] = [
  {
    id: "PROMISE_HAS_SLOT",
    label: "Promises have time set aside",
    description:
      "Flags promises you made in email when there is not enough focus time on your calendar before the due time.",
    thresholdKey: "promiseBufferMinutes",
    thresholdLabel: "Buffer before due time",
    thresholdUnit: "minutes",
    min: 0,
    max: 240,
  },
  {
    id: "DEADLINE_RUNWAY",
    label: "Deadlines have runway ahead of them",
    description:
      "Flags upcoming deadlines that lack a work block finishing ahead of the deadline cutoff.",
    thresholdKey: "deadlineRunwayHours",
    thresholdLabel: "Minimum runway before deadline",
    thresholdUnit: "hours",
    min: 1,
    max: 48,
  },
  {
    id: "NO_OVERLAP",
    label: "No overlapping calendar events",
    description: "Flags any two meetings or work blocks that overlap in time.",
  },
  {
    id: "TRAVEL_BUFFER",
    label: "Enough travel time between places",
    description:
      "Flags back-to-back events in different physical locations when the gap is shorter than the travel time.",
  },
  {
    id: "DATE_DISAGREEMENT",
    label: "Calendar matches rescheduled emails",
    description:
      "Flags calendar events whose start time disagrees with a newer rescheduled time in email.",
  },
  {
    id: "RENEWAL_REMINDER",
    label: "Renewals have an advance reminder",
    description:
      "Flags upcoming renewals and bills inside your look-ahead window that do not have an advance reminder.",
    thresholdKey: "renewalReminderLeadDays",
    thresholdLabel: "Reminder lead time",
    thresholdUnit: "days",
    min: 2,
    max: 21,
  },
  {
    id: "UNANSWERED_REQUEST",
    label: "Unanswered requests get a reply draft",
    description:
      "Flags requests sent to you that have had no reply or draft after your waiting threshold.",
    thresholdKey: "unansweredRequestDays",
    thresholdLabel: "Wait before flagging",
    thresholdUnit: "days",
    min: 1,
    max: 14,
  },
  {
    id: "FOCUS_FLOOR",
    label: "Daily meeting limit (Focus floor)",
    description:
      "Flags any single day whose scheduled meetings exceed your daily meeting limit. Off by default.",
    thresholdKey: "focusFloorMeetingHours",
    thresholdLabel: "Maximum meetings per day",
    thresholdUnit: "hours",
    min: 1,
    max: 8,
  },
];

export const START_TIME_OPTIONS: readonly string[] = Array.from({ length: 96 }, (_, idx) => {
  const total = idx * 15;
  const hh = String(Math.floor(total / 60)).padStart(2, "0");
  const mm = String(total % 60).padStart(2, "0");
  return `${hh}:${mm}`;
});

export const END_TIME_OPTIONS: readonly string[] = [...START_TIME_OPTIONS.slice(4), "24:00"];

export function createDefaultSettings(): UserSettings {
  return {
    timezone: DISPLAY_TZ,
    workingHours: {
      mon: { dayOff: false, start: "09:00", end: "20:00" },
      tue: { dayOff: false, start: "09:00", end: "20:00" },
      wed: { dayOff: false, start: "09:00", end: "20:00" },
      thu: { dayOff: false, start: "09:00", end: "20:00" },
      fri: { dayOff: false, start: "09:00", end: "20:00" },
      sat: { dayOff: true, start: "09:00", end: "20:00" },
      sun: { dayOff: true, start: "09:00", end: "20:00" },
    },
    horizonDays: 14,
    mailLookbackDays: 30,
    rules: {
      PROMISE_HAS_SLOT: true,
      DEADLINE_RUNWAY: true,
      NO_OVERLAP: true,
      TRAVEL_BUFFER: true,
      DATE_DISAGREEMENT: true,
      RENEWAL_REMINDER: true,
      UNANSWERED_REQUEST: true,
      FOCUS_FLOOR: false,
    },
    thresholds: {
      unansweredRequestDays: 3,
      renewalReminderLeadDays: 7,
      deadlineRunwayHours: 3,
      promiseBufferMinutes: 60,
      focusFloorMeetingHours: 4,
    },
  };
}

export function cloneUserSettings(src: UserSettings): UserSettings {
  const defaults = createDefaultSettings();
  const workingHours = {} as WorkingHoursMap;
  for (const wd of WEEKDAY_ORDER) {
    workingHours[wd] = { ...defaults.workingHours[wd], ...(src.workingHours?.[wd] ?? {}) };
  }
  const rules = { ...defaults.rules, ...(src.rules ?? {}) } as RuleEnabledMap;
  return {
    timezone: src.timezone ?? defaults.timezone,
    workingHours,
    horizonDays: src.horizonDays ?? defaults.horizonDays,
    mailLookbackDays: src.mailLookbackDays ?? defaults.mailLookbackDays,
    rules,
    thresholds: { ...defaults.thresholds, ...(src.thresholds ?? {}) },
  };
}

export function isValidIanaTimezone(raw: string): boolean {
  const trimmed = raw.trim();
  if (!trimmed) return false;
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: trimmed });
    return true;
  } catch {
    return false;
  }
}

export function filterTimezones(query: string, currentTimezone?: string): TimezoneOption[] {
  const q = query.trim().toLowerCase();
  const list = [...COMMON_TIMEZONES];
  if (
    currentTimezone &&
    isValidIanaTimezone(currentTimezone) &&
    !list.some((item) => item.id === currentTimezone)
  ) {
    list.unshift({ id: currentTimezone, label: currentTimezone, region: "Selected zone" });
  }
  if (!q) return list;
  const filtered = list.filter(
    (item) =>
      item.id.toLowerCase().includes(q) ||
      item.label.toLowerCase().includes(q) ||
      item.region.toLowerCase().includes(q)
  );
  if (filtered.length === 0 && query.trim().includes("/") && isValidIanaTimezone(query.trim())) {
    return [{ id: query.trim(), label: query.trim(), region: "Custom IANA timezone" }];
  }
  return filtered;
}

export function parseHhMmMinutes(raw: string, allowEndOfDay = false): number | null {
  if (typeof raw !== "string") return null;
  const text = raw.trim();
  if (!/^\d{2}:\d{2}$/.test(text)) return null;
  const [hhStr, mmStr] = text.split(":");
  const hour = Number(hhStr);
  const minute = Number(mmStr);
  if (![0, 15, 30, 45].includes(minute)) return null;
  if (allowEndOfDay && hour === 24 && minute === 0) return 24 * 60;
  if (hour < 0 || hour > 23) return null;
  return hour * 60 + minute;
}

export function copyDayToWeekdays(
  current: WorkingHoursMap,
  source: DayWorkingHours
): WorkingHoursMap {
  const next = {} as WorkingHoursMap;
  for (const wd of WEEKDAY_ORDER) {
    if (wd === "sat" || wd === "sun") {
      next[wd] = { ...current[wd] };
    } else {
      next[wd] = { ...source };
    }
  }
  return next;
}

export function validateSettingsDraft(draft: UserSettings): Record<string, string> {
  const errors: Record<string, string> = {};

  if (!isValidIanaTimezone(draft.timezone)) {
    errors.timezone = "Choose a valid timezone name (for example, Asia/Kolkata or Europe/London).";
  }

  if (!Number.isInteger(draft.horizonDays) || draft.horizonDays < 7 || draft.horizonDays > 60) {
    errors.horizonDays = "Look-ahead horizon must be a whole number from 7 to 60 days.";
  }

  if (
    !Number.isInteger(draft.mailLookbackDays) ||
    draft.mailLookbackDays < 7 ||
    draft.mailLookbackDays > 90
  ) {
    errors.mailLookbackDays = "Mail lookback must be a whole number from 7 to 90 days.";
  }

  for (const wd of WEEKDAY_ORDER) {
    const day = draft.workingHours[wd];
    const label = WEEKDAY_LABELS[wd];
    const startMin = parseHhMmMinutes(day.start, false);
    const endMin = parseHhMmMinutes(day.end, true);
    if (startMin === null || endMin === null) {
      errors[`workingHours.${wd}`] =
        `${label} times must use 15-minute steps (for example, 09:00 and 17:30).`;
      continue;
    }
    if (!day.dayOff) {
      if (endMin <= startMin) {
        errors[`workingHours.${wd}`] = `${label} end time must be after start time.`;
      } else if (endMin - startMin < 60) {
        errors[`workingHours.${wd}`] = `${label} working hours must be at least 1 hour long.`;
      }
    }
  }

  const th = draft.thresholds;
  if (
    !Number.isInteger(th.unansweredRequestDays) ||
    th.unansweredRequestDays < 1 ||
    th.unansweredRequestDays > 14
  ) {
    errors["thresholds.unansweredRequestDays"] =
      "Unanswered request window must be a whole number from 1 to 14 days.";
  }
  if (
    !Number.isInteger(th.renewalReminderLeadDays) ||
    th.renewalReminderLeadDays < 2 ||
    th.renewalReminderLeadDays > 21
  ) {
    errors["thresholds.renewalReminderLeadDays"] =
      "Renewal reminder lead time must be a whole number from 2 to 21 days.";
  }
  if (
    !Number.isInteger(th.deadlineRunwayHours) ||
    th.deadlineRunwayHours < 1 ||
    th.deadlineRunwayHours > 48
  ) {
    errors["thresholds.deadlineRunwayHours"] =
      "Deadline runway must be a whole number from 1 to 48 hours.";
  }
  if (
    !Number.isInteger(th.promiseBufferMinutes) ||
    th.promiseBufferMinutes < 0 ||
    th.promiseBufferMinutes > 240
  ) {
    errors["thresholds.promiseBufferMinutes"] =
      "Promise buffer must be a whole number from 0 to 240 minutes.";
  }
  if (
    !Number.isInteger(th.focusFloorMeetingHours) ||
    th.focusFloorMeetingHours < 1 ||
    th.focusFloorMeetingHours > 8
  ) {
    errors["thresholds.focusFloorMeetingHours"] =
      "Daily meeting limit must be a whole number from 1 to 8 hours.";
  }

  return errors;
}

export function buildSettingsPatchFromDraft(
  saved: UserSettings,
  draft: UserSettings
): UserSettingsPatch {
  const patch: UserSettingsPatch = {};

  if (draft.timezone !== saved.timezone) {
    patch.timezone = draft.timezone;
  }
  if (draft.horizonDays !== saved.horizonDays) {
    patch.horizonDays = draft.horizonDays;
  }
  if (draft.mailLookbackDays !== saved.mailLookbackDays) {
    patch.mailLookbackDays = draft.mailLookbackDays;
  }

  const whDiff: Partial<Record<WeekdayKey, DayWorkingHours>> = {};
  for (const wd of WEEKDAY_ORDER) {
    const a = saved.workingHours[wd];
    const b = draft.workingHours[wd];
    if (a.dayOff !== b.dayOff || a.start !== b.start || a.end !== b.end) {
      whDiff[wd] = { ...b };
    }
  }
  if (Object.keys(whDiff).length > 0) {
    patch.workingHours = whDiff;
  }

  const rulesDiff: Partial<RuleEnabledMap> = {};
  for (const spec of RULE_METADATA) {
    if (saved.rules[spec.id] !== draft.rules[spec.id]) {
      rulesDiff[spec.id] = draft.rules[spec.id];
    }
  }
  if (Object.keys(rulesDiff).length > 0) {
    patch.rules = rulesDiff;
  }

  const thDiff: Partial<RuleThresholds> = {};
  const thKeys: readonly ThresholdKey[] = [
    "unansweredRequestDays",
    "renewalReminderLeadDays",
    "deadlineRunwayHours",
    "promiseBufferMinutes",
    "focusFloorMeetingHours",
  ];
  for (const key of thKeys) {
    if (saved.thresholds[key] !== draft.thresholds[key]) {
      thDiff[key] = draft.thresholds[key];
    }
  }
  if (Object.keys(thDiff).length > 0) {
    patch.thresholds = thDiff;
  }

  return patch;
}

export function hasUnsavedSettingsChanges(saved: UserSettings, draft: UserSettings): boolean {
  return Object.keys(buildSettingsPatchFromDraft(saved, draft)).length > 0;
}

export function isRuleOrPlanningPatch(patch: UserSettingsPatch): boolean {
  return Boolean(
    patch.timezone !== undefined ||
    patch.workingHours ||
    patch.horizonDays !== undefined ||
    patch.rules ||
    patch.thresholds
  );
}
