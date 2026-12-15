import type { CalEvent, CalEventKind, LoomResponse } from "@contracts/types";

// Default fallback display timezone; active timezone comes from user settings in loomStore.
export const DISPLAY_TZ = "Asia/Kolkata";

export const VISIBLE_START_MIN = 8 * 60;
export const VISIBLE_END_MIN = 20 * 60;
export const VISIBLE_WINDOW_MIN = VISIBLE_END_MIN - VISIBLE_START_MIN;
export const MIN_VISIBLE_MINUTES = 24;

export interface DateParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
  dayKey: string;
  weekdayLong: string;
  weekdayShort: string;
  monthShort: string;
}

export interface DayHeaderInfo {
  dayKey: string;
  weekdayShort: string;
  weekdayLong: string;
  monthShort: string;
  dayNumber: number;
  year: number;
  dateLabel: string;
  isToday: boolean;
  isPast: boolean;
}

export interface DayEventSlice {
  sliceId: string;
  event: CalEvent;
  dayKey: string;
  sliceStartMs: number;
  sliceEndMs: number;
  sliceStartMin: number;
  sliceEndMin: number;
  startTimeLabel: string;
  endTimeLabel: string;
  timeRangeLabel: string;
  accessibleName: string;
  continuesFromPreviousDay: boolean;
  continuesNextDay: boolean;
}

export interface PositionedDayEvent extends DayEventSlice {
  visibleStartMin: number;
  visibleEndMin: number;
  layoutStartMin: number;
  layoutEndMin: number;
  clampedStart: boolean;
  clampedEnd: boolean;
  clamped: boolean;
  topPct: number;
  heightPct: number;
  lane: number;
  laneCount: number;
  leftPct: number;
  widthPct: number;
}

export interface OutsideWindowEvent extends DayEventSlice {
  position: "before" | "after";
}

export interface DayColumnLayout extends DayHeaderInfo {
  gridEvents: PositionedDayEvent[];
  outsideEvents: OutsideWindowEvent[];
  allEvents: DayEventSlice[];
}

export interface NowMarker {
  dayKey: string;
  dayIndex: number;
  minutesSinceMidnight: number;
  timeLabel: string;
  inVisibleWindow: boolean;
  topPct: number | null;
}

export interface HourTick {
  hour: number;
  label: string;
  topPct: number;
}

export interface SeamGaugeTick {
  minutes: number;
  topPct: number;
  isHour: boolean;
  isHalfHour: boolean;
}

export interface WeekLayout {
  timeZone: string;
  ariaLabel: string;
  days: DayColumnLayout[];
  nowMarker: NowMarker | null;
  hourTicks: HourTick[];
  seamTicks: SeamGaugeTick[];
  outsideWeekCount: number;
}

export interface EventDetailSummary {
  title: string;
  dayLabel: string;
  timeLabel: string;
  placeLabel: string;
  typeLabel: string;
  fullText: string;
}

const formatterCache = new Map<string, Intl.DateTimeFormat>();

function getFormatter(locale: string, options: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${locale}|${JSON.stringify(options)}`;
  let fmt = formatterCache.get(key);
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(locale, options);
    formatterCache.set(key, fmt);
  }
  return fmt;
}

export function getZonedParts(ms: number, timeZone: string): DateParts {
  const fmt = getFormatter("en-GB", {
    timeZone,
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
    weekday: "long",
    hourCycle: "h23",
  });
  const shortFmt = getFormatter("en-GB", {
    timeZone,
    weekday: "short",
    month: "short",
  });

  const parts = fmt.formatToParts(ms);
  const shortParts = shortFmt.formatToParts(ms);

  const read = (list: Intl.DateTimeFormatPart[], type: Intl.DateTimeFormatPartTypes): string =>
    list.find((p) => p.type === type)?.value ?? "";

  const year = Number(read(parts, "year"));
  const month = Number(read(parts, "month"));
  const day = Number(read(parts, "day"));
  const hourRaw = Number(read(parts, "hour"));
  const hour = hourRaw === 24 ? 0 : hourRaw;
  const minute = Number(read(parts, "minute"));
  const second = Number(read(parts, "second"));

  const monthPadded = String(month).padStart(2, "0");
  const dayPadded = String(day).padStart(2, "0");

  return {
    year,
    month,
    day,
    hour,
    minute,
    second,
    dayKey: `${year}-${monthPadded}-${dayPadded}`,
    weekdayLong: read(parts, "weekday"),
    weekdayShort: read(shortParts, "weekday"),
    monthShort: read(shortParts, "month"),
  };
}

function parseYmd(dayKey: string): { year: number; month: number; day: number } {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dayKey.trim());
  if (!match) {
    throw new Error(`Invalid dayKey format: ${dayKey}`);
  }
  return {
    year: Number(match[1]),
    month: Number(match[2]),
    day: Number(match[3]),
  };
}

function zonedMidnightUtcMs(year: number, month: number, day: number, timeZone: string): number {
  const targetUtcWall = Date.UTC(year, month - 1, day, 0, 0, 0);
  let utcMs = targetUtcWall;
  for (let i = 0; i < 2; i += 1) {
    const actual = getZonedParts(utcMs, timeZone);
    const actualUtcWall = Date.UTC(
      actual.year,
      actual.month - 1,
      actual.day,
      actual.hour,
      actual.minute,
      actual.second
    );
    const diff = actualUtcWall - targetUtcWall;
    if (diff === 0) break;
    utcMs -= diff;
  }
  return utcMs;
}

export function getZonedDayBounds(
  dayKey: string,
  timeZone = DISPLAY_TZ
): { startMs: number; endMs: number } {
  const { year, month, day } = parseYmd(dayKey);
  const startMs = zonedMidnightUtcMs(year, month, day, timeZone);
  const nextUtc = new Date(Date.UTC(year, month - 1, day + 1, 0, 0, 0));
  const endMs = zonedMidnightUtcMs(
    nextUtc.getUTCFullYear(),
    nextUtc.getUTCMonth() + 1,
    nextUtc.getUTCDate(),
    timeZone
  );
  return { startMs, endMs };
}

export function normalizeDayKey(rawDay: string, timeZone = DISPLAY_TZ): string {
  const trimmed = rawDay.trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(trimmed)) {
    return trimmed;
  }
  const ms = Date.parse(trimmed);
  if (Number.isNaN(ms)) {
    throw new Error(`Invalid day string: ${rawDay}`);
  }
  return getZonedParts(ms, timeZone).dayKey;
}

export function formatTimeHHMM(ms: number, timeZone = DISPLAY_TZ): string {
  const parts = getZonedParts(ms, timeZone);
  return `${String(parts.hour).padStart(2, "0")}:${String(parts.minute).padStart(2, "0")}`;
}

export function getShortTimeZoneLabel(
  timeZone = DISPLAY_TZ,
  refMs = Date.UTC(2026, 11, 1, 9, 0)
): string {
  if (timeZone === "Asia/Kolkata") return "IST";
  if (timeZone === "UTC") return "UTC";
  try {
    const parts = new Intl.DateTimeFormat("en-US", {
      timeZone,
      timeZoneName: "short",
    }).formatToParts(new Date(refMs));
    const found = parts.find((p) => p.type === "timeZoneName")?.value?.trim();
    return found || timeZone;
  } catch {
    return timeZone;
  }
}

export function getTimeZoneOffsetString(ms: number, timeZone = DISPLAY_TZ): string {
  const p = getZonedParts(ms, timeZone);
  const asUtc = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second);
  const offsetMin = Math.round((asUtc - ms) / 60_000);
  const sign = offsetMin >= 0 ? "+" : "-";
  const abs = Math.abs(offsetMin);
  const hh = String(Math.floor(abs / 60)).padStart(2, "0");
  const mm = String(abs % 60).padStart(2, "0");
  return `${sign}${hh}:${mm}`;
}

export function formatMinutesAsHHMM(totalMinutes: number): string {
  const clamped = Math.max(0, Math.min(24 * 60, Math.round(totalMinutes)));
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, "0")}:${String(m).padStart(2, "0")}`;
}

export function formatDayHeader(
  rawDay: string,
  nowIso: string | null,
  timeZone = DISPLAY_TZ
): DayHeaderInfo {
  const dayKey = normalizeDayKey(rawDay, timeZone);
  const { startMs } = getZonedDayBounds(dayKey, timeZone);
  const parts = getZonedParts(startMs, timeZone);

  let isToday = false;
  let isPast = false;
  if (nowIso) {
    const nowMs = Date.parse(nowIso);
    if (!Number.isNaN(nowMs)) {
      const todayKey = getZonedParts(nowMs, timeZone).dayKey;
      isToday = todayKey === dayKey;
      isPast = dayKey < todayKey;
    }
  }

  return {
    dayKey,
    weekdayShort: parts.weekdayShort,
    weekdayLong: parts.weekdayLong,
    monthShort: parts.monthShort,
    dayNumber: parts.day,
    year: parts.year,
    dateLabel: `${parts.day} ${parts.monthShort}`,
    isToday,
    isPast,
  };
}

export function formatWeekAriaLabel(days: readonly string[], timeZone = DISPLAY_TZ): string {
  if (days.length === 0) return "Visible week";
  const first = formatDayHeader(days[0]!, null, timeZone);
  const last = formatDayHeader(days[days.length - 1]!, null, timeZone);

  if (first.year === last.year && first.monthShort === last.monthShort) {
    return `Week of ${first.dayNumber} to ${last.dayNumber} ${last.monthShort} ${last.year}`;
  }
  if (first.year === last.year) {
    return `Week of ${first.dayNumber} ${first.monthShort} to ${last.dayNumber} ${last.monthShort} ${last.year}`;
  }
  return `Week of ${first.dayNumber} ${first.monthShort} ${first.year} to ${last.dayNumber} ${last.monthShort} ${last.year}`;
}

function describeEventKind(kind: CalEventKind, movable: boolean): string {
  if (kind === "reminder") return "reminder";
  if (kind === "work") return movable ? "movable work block" : "work block";
  return movable ? "movable event" : "fixed event";
}

function buildEventDetailParts(
  event: CalEvent,
  options: {
    sliceStartMs?: number;
    sliceEndMs?: number;
    timeZone?: string;
  } = {}
): { summary: EventDetailSummary; accessibleName: string } {
  const tz = options.timeZone ?? DISPLAY_TZ;
  const parsedStart = Date.parse(event.start);
  const parsedEnd = Date.parse(event.end);
  const startMs = options.sliceStartMs ?? parsedStart;
  const endMs = options.sliceEndMs ?? parsedEnd;

  const startParts = getZonedParts(startMs, tz);
  const dayLabel = `${startParts.weekdayLong} ${startParts.day} ${startParts.monthShort}`;

  const startTime = formatTimeHHMM(startMs, tz);
  const endTime =
    endMs >= getZonedDayBounds(startParts.dayKey, tz).endMs ? "24:00" : formatTimeHHMM(endMs, tz);

  const timeLabel =
    event.kind === "reminder" || startMs === endMs ? startTime : `${startTime} to ${endTime}`;

  const title = event.title.trim();
  const rawLocation = event.location?.trim() || "";
  const typeLabel = describeEventKind(event.kind, event.movable);

  const segments = [title, dayLabel, timeLabel];
  if (rawLocation) {
    segments.push(rawLocation);
  }
  segments.push(typeLabel);

  const placeLabel = rawLocation || "No place listed";

  return {
    summary: {
      title,
      dayLabel,
      timeLabel,
      placeLabel,
      typeLabel,
      fullText: [title, dayLabel, timeLabel, placeLabel, typeLabel].join(" · "),
    },
    accessibleName: segments.join(", "),
  };
}

export function buildEventAccessibleName(
  event: CalEvent,
  options: {
    sliceStartMs?: number;
    sliceEndMs?: number;
    timeZone?: string;
  } = {}
): string {
  return buildEventDetailParts(event, options).accessibleName;
}

export function formatEventDetails(
  slice: DayEventSlice,
  timeZone = DISPLAY_TZ
): EventDetailSummary {
  return buildEventDetailParts(slice.event, {
    sliceStartMs: slice.sliceStartMs,
    sliceEndMs: slice.sliceEndMs,
    timeZone,
  }).summary;
}

export function buildDayEventSlices(
  events: readonly CalEvent[],
  dayKey: string,
  timeZone = DISPLAY_TZ
): DayEventSlice[] {
  const { startMs: dayStartMs, endMs: dayEndMs } = getZonedDayBounds(dayKey, timeZone);
  const slices: DayEventSlice[] = [];

  for (const event of events) {
    const evStartMs = Date.parse(event.start);
    const evEndMs = Date.parse(event.end);
    if (Number.isNaN(evStartMs) || Number.isNaN(evEndMs)) continue;

    const isPoint = event.kind === "reminder" || evEndMs <= evStartMs;
    let sliceStartMs: number;
    let sliceEndMs: number;

    if (isPoint) {
      if (evStartMs < dayStartMs || evStartMs >= dayEndMs) continue;
      sliceStartMs = evStartMs;
      sliceEndMs = evStartMs;
    } else {
      if (evStartMs >= dayEndMs || evEndMs <= dayStartMs) continue;
      sliceStartMs = Math.max(evStartMs, dayStartMs);
      sliceEndMs = Math.min(evEndMs, dayEndMs);
    }

    const sliceStartMin = Math.round((sliceStartMs - dayStartMs) / 60_000);
    const sliceEndMin = Math.round((sliceEndMs - dayStartMs) / 60_000);
    const startTimeLabel = formatMinutesAsHHMM(sliceStartMin);
    const endTimeLabel = formatMinutesAsHHMM(sliceEndMin);
    const continuesFromPreviousDay = evStartMs < dayStartMs;
    const continuesNextDay = !isPoint && evEndMs > dayEndMs;

    slices.push({
      sliceId: `${event.id}__${dayKey}`,
      event,
      dayKey,
      sliceStartMs,
      sliceEndMs,
      sliceStartMin,
      sliceEndMin,
      startTimeLabel,
      endTimeLabel,
      timeRangeLabel: isPoint ? startTimeLabel : `${startTimeLabel}–${endTimeLabel}`,
      accessibleName: buildEventAccessibleName(event, {
        sliceStartMs,
        sliceEndMs,
        timeZone,
      }),
      continuesFromPreviousDay,
      continuesNextDay,
    });
  }

  slices.sort((a, b) => {
    if (a.sliceStartMin !== b.sliceStartMin) return a.sliceStartMin - b.sliceStartMin;
    if (a.sliceEndMin !== b.sliceEndMin) return a.sliceEndMin - b.sliceEndMin;
    return a.event.id.localeCompare(b.event.id);
  });

  return slices;
}

export function assignOverlapLanes(
  items: readonly Omit<PositionedDayEvent, "lane" | "laneCount" | "leftPct" | "widthPct">[]
): PositionedDayEvent[] {
  if (items.length === 0) return [];

  const sorted = [...items].sort((a, b) => {
    if (a.layoutStartMin !== b.layoutStartMin) return a.layoutStartMin - b.layoutStartMin;
    if (a.layoutEndMin !== b.layoutEndMin) return a.layoutEndMin - b.layoutEndMin;
    return a.event.id.localeCompare(b.event.id);
  });

  const clusters: Array<typeof sorted> = [];
  let currentCluster: typeof sorted = [];
  let clusterMaxEnd = -Infinity;

  for (const item of sorted) {
    if (currentCluster.length === 0 || item.layoutStartMin < clusterMaxEnd) {
      currentCluster.push(item);
      clusterMaxEnd = Math.max(clusterMaxEnd, item.layoutEndMin);
    } else {
      clusters.push(currentCluster);
      currentCluster = [item];
      clusterMaxEnd = item.layoutEndMin;
    }
  }
  if (currentCluster.length > 0) {
    clusters.push(currentCluster);
  }

  const laidOut: PositionedDayEvent[] = [];

  for (const cluster of clusters) {
    const laneEnds: number[] = [];
    const assigned: Array<{ item: (typeof cluster)[number]; lane: number }> = [];

    for (const item of cluster) {
      let laneIndex = laneEnds.findIndex((endMin) => endMin <= item.layoutStartMin);
      if (laneIndex === -1) {
        laneIndex = laneEnds.length;
        laneEnds.push(item.layoutEndMin);
      } else {
        laneEnds[laneIndex] = item.layoutEndMin;
      }
      assigned.push({ item, lane: laneIndex });
    }

    const laneCount = Math.max(1, laneEnds.length);
    const widthPct = 100 / laneCount;

    for (const { item, lane } of assigned) {
      laidOut.push({
        ...item,
        lane,
        laneCount,
        leftPct: lane * widthPct,
        widthPct,
      });
    }
  }

  return laidOut;
}

export function partitionAndLayoutDayEvents(slices: readonly DayEventSlice[]): {
  gridEvents: PositionedDayEvent[];
  outsideEvents: OutsideWindowEvent[];
} {
  const rawVisible: Omit<PositionedDayEvent, "lane" | "laneCount" | "leftPct" | "widthPct">[] = [];
  const outsideEvents: OutsideWindowEvent[] = [];

  for (const slice of slices) {
    const isPoint = slice.event.kind === "reminder" || slice.sliceEndMin <= slice.sliceStartMin;

    if (isPoint) {
      if (slice.sliceStartMin < VISIBLE_START_MIN || slice.sliceStartMin >= VISIBLE_END_MIN) {
        outsideEvents.push({
          ...slice,
          position: slice.sliceStartMin < VISIBLE_START_MIN ? "before" : "after",
        });
        continue;
      }
      const layoutStartMin = Math.min(slice.sliceStartMin, VISIBLE_END_MIN - MIN_VISIBLE_MINUTES);
      const layoutEndMin = layoutStartMin + MIN_VISIBLE_MINUTES;
      rawVisible.push({
        ...slice,
        visibleStartMin: slice.sliceStartMin,
        visibleEndMin: slice.sliceStartMin,
        layoutStartMin,
        layoutEndMin,
        clampedStart: false,
        clampedEnd: false,
        clamped: false,
        topPct: ((layoutStartMin - VISIBLE_START_MIN) / VISIBLE_WINDOW_MIN) * 100,
        heightPct: ((layoutEndMin - layoutStartMin) / VISIBLE_WINDOW_MIN) * 100,
      });
      continue;
    }

    if (slice.sliceEndMin <= VISIBLE_START_MIN || slice.sliceStartMin >= VISIBLE_END_MIN) {
      outsideEvents.push({
        ...slice,
        position: slice.sliceEndMin <= VISIBLE_START_MIN ? "before" : "after",
      });
      continue;
    }

    const clampedStart = slice.sliceStartMin < VISIBLE_START_MIN;
    const clampedEnd = slice.sliceEndMin > VISIBLE_END_MIN;
    const visibleStartMin = Math.max(VISIBLE_START_MIN, slice.sliceStartMin);
    const visibleEndMin = Math.min(VISIBLE_END_MIN, slice.sliceEndMin);

    let layoutStartMin = visibleStartMin;
    let layoutEndMin = Math.max(visibleEndMin, visibleStartMin + MIN_VISIBLE_MINUTES);
    if (layoutEndMin > VISIBLE_END_MIN) {
      layoutEndMin = VISIBLE_END_MIN;
      layoutStartMin = Math.max(VISIBLE_START_MIN, layoutEndMin - MIN_VISIBLE_MINUTES);
    }

    rawVisible.push({
      ...slice,
      visibleStartMin,
      visibleEndMin,
      layoutStartMin,
      layoutEndMin,
      clampedStart,
      clampedEnd,
      clamped: clampedStart || clampedEnd,
      topPct: ((layoutStartMin - VISIBLE_START_MIN) / VISIBLE_WINDOW_MIN) * 100,
      heightPct: ((layoutEndMin - layoutStartMin) / VISIBLE_WINDOW_MIN) * 100,
    });
  }

  return {
    gridEvents: assignOverlapLanes(rawVisible),
    outsideEvents,
  };
}

export function getNowMarker(
  nowIso: string | null,
  days: readonly string[],
  timeZone = DISPLAY_TZ
): NowMarker | null {
  if (!nowIso || days.length === 0) return null;
  const nowMs = Date.parse(nowIso);
  if (Number.isNaN(nowMs)) return null;

  const nowParts = getZonedParts(nowMs, timeZone);
  const normalizedDays = days.map((d) => normalizeDayKey(d, timeZone));
  const dayIndex = normalizedDays.indexOf(nowParts.dayKey);
  if (dayIndex === -1) return null;

  const minutesSinceMidnight = nowParts.hour * 60 + nowParts.minute;
  const inVisibleWindow =
    minutesSinceMidnight >= VISIBLE_START_MIN && minutesSinceMidnight <= VISIBLE_END_MIN;

  return {
    dayKey: nowParts.dayKey,
    dayIndex,
    minutesSinceMidnight,
    timeLabel: formatTimeHHMM(nowMs, timeZone),
    inVisibleWindow,
    topPct: inVisibleWindow
      ? ((minutesSinceMidnight - VISIBLE_START_MIN) / VISIBLE_WINDOW_MIN) * 100
      : null,
  };
}

export function buildHourTicks(): HourTick[] {
  const ticks: HourTick[] = [];
  for (let hour = 8; hour <= 20; hour += 1) {
    const minutes = hour * 60;
    ticks.push({
      hour,
      label: `${String(hour).padStart(2, "0")}:00`,
      topPct: ((minutes - VISIBLE_START_MIN) / VISIBLE_WINDOW_MIN) * 100,
    });
  }
  return ticks;
}

export function buildSeamGaugeTicks(): SeamGaugeTick[] {
  const ticks: SeamGaugeTick[] = [];
  for (let minutes = VISIBLE_START_MIN; minutes <= VISIBLE_END_MIN; minutes += 15) {
    ticks.push({
      minutes,
      topPct: ((minutes - VISIBLE_START_MIN) / VISIBLE_WINDOW_MIN) * 100,
      isHour: minutes % 60 === 0,
      isHalfHour: minutes % 60 === 30,
    });
  }
  return ticks;
}

export function buildWeekLayout(
  loom: Pick<LoomResponse, "now" | "days" | "events">,
  timeZone = DISPLAY_TZ
): WeekLayout {
  const days: DayColumnLayout[] = loom.days.map((rawDay) => {
    const header = formatDayHeader(rawDay, loom.now, timeZone);
    const allEvents = buildDayEventSlices(loom.events, header.dayKey, timeZone);
    const { gridEvents, outsideEvents } = partitionAndLayoutDayEvents(allEvents);
    return {
      ...header,
      gridEvents,
      outsideEvents,
      allEvents,
    };
  });

  const includedEventIds = new Set<string>();
  for (const day of days) {
    for (const slice of day.allEvents) {
      includedEventIds.add(slice.event.id);
    }
  }
  const outsideWeekCount = loom.events.filter(
    (ev) =>
      !Number.isNaN(Date.parse(ev.start)) &&
      !Number.isNaN(Date.parse(ev.end)) &&
      !includedEventIds.has(ev.id)
  ).length;

  return {
    timeZone,
    ariaLabel: formatWeekAriaLabel(loom.days, timeZone),
    days,
    nowMarker: getNowMarker(loom.now, loom.days, timeZone),
    hourTicks: buildHourTicks(),
    seamTicks: buildSeamGaugeTicks(),
    outsideWeekCount,
  };
}
