import { DISPLAY_TZ, formatWeekAriaLabel, getZonedDayBounds, getZonedParts } from "./loom-layout";

/** Monday-first canonical week key in `"YYYY-MM-DD"` format. */
export type WeekKey = string;

export interface WeekRange {
  weekKey: WeekKey;
  days: WeekKey[];
  from: string;
  to: string;
  startMs: number;
  endMs: number;
  label: string;
}

const YMD_RE = /^(\d{4})-(\d{2})-(\d{2})$/;

function parseYmdParts(raw: string): { year: number; month: number; day: number } | null {
  const match = YMD_RE.exec(raw.trim());
  if (!match) return null;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;

  const utc = new Date(Date.UTC(year, month - 1, day, 0, 0, 0));
  if (
    utc.getUTCFullYear() !== year ||
    utc.getUTCMonth() !== month - 1 ||
    utc.getUTCDate() !== day
  ) {
    return null;
  }

  return { year, month, day };
}

function formatYmd(year: number, month: number, day: number): string {
  return `${String(year).padStart(4, "0")}-${String(month).padStart(2, "0")}-${String(day).padStart(2, "0")}`;
}

function addDaysCivil(dayKey: string, deltaDays: number): string {
  const parts = parseYmdParts(dayKey);
  if (!parts) {
    throw new Error(`Invalid date key: ${dayKey}`);
  }
  const shifted = new Date(Date.UTC(parts.year, parts.month - 1, parts.day + deltaDays, 0, 0, 0));
  return formatYmd(shifted.getUTCFullYear(), shifted.getUTCMonth() + 1, shifted.getUTCDate());
}

/** 0 = Monday .. 6 = Sunday using pure Gregorian calendar arithmetic (TZ-independent). */
function mondayZeroWeekday(dayKey: string): number {
  const parts = parseYmdParts(dayKey);
  if (!parts) {
    throw new Error(`Invalid date key: ${dayKey}`);
  }
  const utcDay = new Date(Date.UTC(parts.year, parts.month - 1, parts.day, 0, 0, 0)).getUTCDay();
  return utcDay === 0 ? 6 : utcDay - 1;
}

function toZonedDayKey(input: string | number | Date, timeZone: string): string | null {
  if (typeof input === "string") {
    const trimmed = input.trim();
    if (!trimmed) return null;
    const civil = parseYmdParts(trimmed);
    if (civil) {
      return formatYmd(civil.year, civil.month, civil.day);
    }
    const ms = Date.parse(trimmed);
    if (Number.isNaN(ms)) return null;
    return getZonedParts(ms, timeZone).dayKey;
  }

  const ms = input instanceof Date ? input.getTime() : input;
  if (!Number.isFinite(ms)) return null;
  return getZonedParts(ms, timeZone).dayKey;
}

/**
 * Validate and return a Monday-start week key (`"YYYY-MM-DD"`), or `null` if malformed,
 * non-existent (e.g. Feb 30), or not a Monday.
 */
export function parseWeekKey(raw: string | null | undefined): WeekKey | null {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  const parts = parseYmdParts(trimmed);
  if (!parts) return null;
  const normalized = formatYmd(parts.year, parts.month, parts.day);
  return mondayZeroWeekday(normalized) === 0 ? normalized : null;
}

/**
 * Format an arbitrary timestamp, date key, or Date into its canonical Monday week key `"YYYY-MM-DD"`
 * in `timeZone` (defaults to `DISPLAY_TZ`).
 */
export function formatWeekKey(date: string | number | Date, timeZone = DISPLAY_TZ): WeekKey {
  if (typeof date === "string") {
    const validKey = parseWeekKey(date);
    if (validKey) return validKey;
  }
  return weekStartOf(date, timeZone);
}

/**
 * Compute the Monday-start week key `"YYYY-MM-DD"` containing `date` in `timeZone`
 * (`DISPLAY_TZ` by default, never host-local timezone).
 */
export function weekStartOf(date: string | number | Date, timeZone = DISPLAY_TZ): WeekKey {
  const dayKey = toZonedDayKey(date, timeZone);
  if (!dayKey) {
    throw new Error(`Invalid date for weekStartOf: ${String(date)}`);
  }
  const offset = mondayZeroWeekday(dayKey);
  return addDaysCivil(dayKey, -offset);
}

/**
 * Safe variant of `weekStartOf` that returns `null` on missing or unparseable timestamps.
 */
export function weekContaining(
  timestamp: string | number | Date | null | undefined,
  timeZone = DISPLAY_TZ
): WeekKey | null {
  if (timestamp === null || timestamp === undefined) return null;
  const dayKey = toZonedDayKey(timestamp, timeZone);
  if (!dayKey) return null;
  const offset = mondayZeroWeekday(dayKey);
  return addDaysCivil(dayKey, -offset);
}

/**
 * Shift `weekStart` (or any date inside a week) forward or backward by `deltaWeeks` calendar weeks.
 */
export function addWeeks(
  weekStart: string | number | Date,
  deltaWeeks: number,
  timeZone = DISPLAY_TZ
): WeekKey {
  const monday = weekStartOf(weekStart, timeZone);
  return addDaysCivil(monday, Math.trunc(deltaWeeks) * 7);
}

/**
 * Build the ordered list of 7 `"YYYY-MM-DD"` day keys (Monday through Sunday) for a week.
 */
export function getWeekDays(weekStart: string | number | Date, timeZone = DISPLAY_TZ): WeekKey[] {
  const monday = weekStartOf(weekStart, timeZone);
  return Array.from({ length: 7 }, (_, idx) => addDaysCivil(monday, idx));
}

function formatIsoWithZoneOffset(ms: number, timeZone: string): string {
  const p = getZonedParts(ms, timeZone);
  const wallUtcMs = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  const offsetMin = Math.round((wallUtcMs - ms) / 60_000);
  const sign = offsetMin >= 0 ? "+" : "-";
  const absMin = Math.abs(offsetMin);
  const offH = String(Math.floor(absMin / 60)).padStart(2, "0");
  const offM = String(absMin % 60).padStart(2, "0");
  return `${p.dayKey}T${String(p.hour).padStart(2, "0")}:${String(p.minute).padStart(2, "0")}:${String(p.second).padStart(2, "0")}${sign}${offH}:${offM}`;
}

/**
 * Compute the 7 day keys, zoned ISO-8601 `from` (`00:00:00`) and `to` (`23:59:59`) bounds,
 * epoch boundaries, and display label for a Monday-start week in `timeZone`.
 */
export function weekRange(weekStart: string | number | Date, timeZone = DISPLAY_TZ): WeekRange {
  const weekKey = weekStartOf(weekStart, timeZone);
  const days = getWeekDays(weekKey, timeZone);
  const { startMs } = getZonedDayBounds(days[0]!, timeZone);
  // 23:59:59 on Sunday in timeZone cleanly covers all Sunday events without overlapping next Monday 00:00:00.
  const endMs = getZonedDayBounds(days[6]!, timeZone).endMs - 1000;

  return {
    weekKey,
    days,
    from: formatIsoWithZoneOffset(startMs, timeZone),
    to: formatIsoWithZoneOffset(endMs, timeZone),
    startMs,
    endMs,
    label: formatWeekAriaLabel(days, timeZone),
  };
}
