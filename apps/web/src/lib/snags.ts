import type { Severity, Violation } from "@contracts/types";
import {
  DISPLAY_TZ,
  VISIBLE_END_MIN,
  VISIBLE_START_MIN,
  VISIBLE_WINDOW_MIN,
  formatMinutesAsHHMM,
  getZonedDayBounds,
  getZonedParts,
  type PositionedDayEvent,
  type WeekLayout,
} from "./loom-layout";

export const PIN_PROXIMITY_MINUTES = 45;

const SEVERITY_RANK: Record<Severity, number> = {
  high: 0,
  medium: 1,
  low: 2,
};

export type UnanchoredReason = "no time" | "outside this week";

export interface OrderedSnag {
  /** Stable 1-based ordinal used consistently by both the grid pins and the rail cards. */
  number: number;
  violation: Violation;
  /** True only for violations with status "open"; other statuses stay listed but dimmed in the rail. */
  isActive: boolean;
}

export interface AnchoredEventTarget {
  eventId: string;
  dayKey: string;
  dayIndex: number;
  topPct: number;
  heightPct: number;
  leftPct: number;
  widthPct: number;
  visibleStartMin: number;
}

export type SnagAnchor =
  | {
      status: "anchored";
      source: "event" | "dueAt";
      dayKey: string;
      dayIndex: number;
      minutesSinceMidnight: number;
      topPct: number;
      baseXPct: number;
      primaryEventId: string | null;
      relatedEventIds: string[];
      eventTargets: AnchoredEventTarget[];
      dueLabel: string | null;
      clampedEdge: "top" | "bottom" | null;
    }
  | {
      status: "unanchored";
      reason: UnanchoredReason;
      dayKey: string | null;
      dayIndex: number | null;
      minutesSinceMidnight: number | null;
      relatedEventIds: string[];
      dueLabel: string | null;
    };

export interface PlacedSnag extends OrderedSnag {
  anchor: SnagAnchor;
  /** Collision-adjusted horizontal center (%) within the day column when rendered on the grid. */
  xPct: number | null;
  /** Vertical anchor (%) within the 08:00-20:00 visible window when rendered on the grid. */
  topPct: number | null;
  /** True only when active (status "open") and anchored within the visible week grid. */
  isOnGrid: boolean;
}

export interface SnagPlacementResult {
  snags: PlacedSnag[];
  activeGridSnags: PlacedSnag[];
  byDay: Record<string, PlacedSnag[]>;
  unanchoredActiveCount: number;
  unanchoredReasonsCount: Record<UnanchoredReason, number>;
}

function parseDueMs(dueAt: string | null): number | null {
  if (!dueAt) return null;
  const ms = Date.parse(dueAt);
  return Number.isNaN(ms) ? null : ms;
}

/**
 * Format a violation's due timestamp in the display timezone (`Thu 3 Dec 18:00`),
 * returning null when `dueAt` is missing or invalid.
 */
export function formatDueTimestamp(dueAt: string | null, timeZone = DISPLAY_TZ): string | null {
  const dueMs = parseDueMs(dueAt);
  if (dueMs === null) return null;
  const parts = getZonedParts(dueMs, timeZone);
  const hhmm = formatMinutesAsHHMM(parts.hour * 60 + parts.minute);
  return `${parts.weekdayShort} ${parts.day} ${parts.monthShort} ${hhmm}`;
}

/**
 * Sort violations by urgency (`high`, `medium`, `low`), then `dueAt` ascending
 * (`null` last), then `id`, assigning stable `1..N` numbers across grid and rail.
 */
export function orderSnags(violations: readonly Violation[]): OrderedSnag[] {
  const sorted = [...violations].sort((a, b) => {
    const sevDiff = SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity];
    if (sevDiff !== 0) return sevDiff;

    const aMs = parseDueMs(a.dueAt);
    const bMs = parseDueMs(b.dueAt);
    if (aMs !== null && bMs !== null && aMs !== bMs) {
      return aMs - bMs;
    }
    if (aMs !== null && bMs === null) return -1;
    if (aMs === null && bMs !== null) return 1;

    if (a.id < b.id) return -1;
    if (a.id > b.id) return 1;
    return 0;
  });

  return sorted.map((violation, index) => ({
    number: index + 1,
    violation,
    isActive: violation.status === "open",
  }));
}

function computeOuterEdgeXPct(target: PositionedDayEvent): number {
  const rightEdge = target.leftPct + target.widthPct;
  // For left-side lane cards that do not span to the column divider (e.g. 0..50%),
  // sit directly on their outer right border edge between lanes.
  if (target.leftPct === 0 && rightEdge <= 92) {
    return Math.max(20, Math.min(80, rightEdge));
  }
  // For full-width or right-edge cards, sit inside the right outer corner to avoid card titles.
  return Math.max(20, Math.min(80, rightEdge - 20));
}

function buildGridEventIndex(weekLayout: WeekLayout) {
  const dayIndexByKey = new Map<string, number>();
  const gridByEventId = new Map<string, Array<{ dayIndex: number; slice: PositionedDayEvent }>>();
  const outsideByEventId = new Map<
    string,
    Array<{ dayIndex: number; dayKey: string; sliceStartMin: number }>
  >();

  weekLayout.days.forEach((day, dayIndex) => {
    dayIndexByKey.set(day.dayKey, dayIndex);
    for (const slice of day.gridEvents) {
      const list = gridByEventId.get(slice.event.id) ?? [];
      list.push({ dayIndex, slice });
      gridByEventId.set(slice.event.id, list);
    }
    for (const outside of day.outsideEvents) {
      const list = outsideByEventId.get(outside.event.id) ?? [];
      list.push({
        dayIndex,
        dayKey: day.dayKey,
        sliceStartMin: outside.sliceStartMin,
      });
      outsideByEventId.set(outside.event.id, list);
    }
  });

  return { dayIndexByKey, gridByEventId, outsideByEventId };
}

/**
 * Resolve where a single violation anchors inside `weekLayout`.
 *
 * 1. When `entityIds` contains calendar event IDs present in this week's snapshot,
 *    anchors to the first matching visible event (or clamps to the top/bottom edge if
 *    all matching events fall outside 08:00-20:00) and retains all related event IDs.
 * 2. Otherwise falls back to `violation.dueAt` converted in `timeZone` (`DISPLAY_TZ` by default):
 *    - returns `"no time"` if missing/invalid,
 *    - returns `"outside this week"` if outside `weekLayout.days`,
 *    - otherwise anchors at exact position inside 08:00-20:00 or clamps to top (`0%`) / bottom (`100%`).
 */
export function anchorSnag(
  violation: Violation,
  weekLayout: WeekLayout,
  timeZone = weekLayout.timeZone || DISPLAY_TZ
): SnagAnchor {
  const { dayIndexByKey, gridByEventId, outsideByEventId } = buildGridEventIndex(weekLayout);
  const dueLabel = formatDueTimestamp(violation.dueAt, timeZone);

  const eventTargets: AnchoredEventTarget[] = [];
  const relatedEventIds: string[] = [];
  const outsideMatchedIds: string[] = [];
  let primarySlice: { dayIndex: number; slice: PositionedDayEvent } | null = null;

  for (const entityId of violation.entityIds) {
    const gridHits = gridByEventId.get(entityId);
    if (gridHits && gridHits.length > 0) {
      if (!relatedEventIds.includes(entityId)) {
        relatedEventIds.push(entityId);
      }
      if (!primarySlice) {
        primarySlice = gridHits[0]!;
      }
      for (const hit of gridHits) {
        eventTargets.push({
          eventId: hit.slice.event.id,
          dayKey: hit.slice.dayKey,
          dayIndex: hit.dayIndex,
          topPct: hit.slice.topPct,
          heightPct: hit.slice.heightPct,
          leftPct: hit.slice.leftPct,
          widthPct: hit.slice.widthPct,
          visibleStartMin: hit.slice.visibleStartMin,
        });
      }
      continue;
    }

    const outsideHits = outsideByEventId.get(entityId);
    if (outsideHits && outsideHits.length > 0 && !outsideMatchedIds.includes(entityId)) {
      outsideMatchedIds.push(entityId);
    }
  }

  if (primarySlice) {
    for (const id of outsideMatchedIds) {
      if (!relatedEventIds.includes(id)) {
        relatedEventIds.push(id);
      }
    }
    return {
      status: "anchored",
      source: "event",
      dayKey: primarySlice.slice.dayKey,
      dayIndex: primarySlice.dayIndex,
      minutesSinceMidnight: primarySlice.slice.visibleStartMin,
      topPct: primarySlice.slice.topPct,
      baseXPct: computeOuterEdgeXPct(primarySlice.slice),
      primaryEventId: primarySlice.slice.event.id,
      relatedEventIds,
      eventTargets,
      dueLabel,
      clampedEdge: null,
    };
  }

  if (outsideMatchedIds.length > 0) {
    const firstOutside = outsideByEventId.get(outsideMatchedIds[0]!)![0]!;
    const clampedEdge: "top" | "bottom" =
      firstOutside.sliceStartMin < VISIBLE_START_MIN ? "top" : "bottom";
    return {
      status: "anchored",
      source: "event",
      dayKey: firstOutside.dayKey,
      dayIndex: firstOutside.dayIndex,
      minutesSinceMidnight: firstOutside.sliceStartMin,
      topPct: clampedEdge === "top" ? 0 : 100,
      baseXPct: 50,
      primaryEventId: outsideMatchedIds[0]!,
      relatedEventIds: outsideMatchedIds,
      eventTargets: [],
      dueLabel,
      clampedEdge,
    };
  }

  const dueMs = parseDueMs(violation.dueAt);
  if (dueMs === null) {
    return {
      status: "unanchored",
      reason: "no time",
      dayKey: null,
      dayIndex: null,
      minutesSinceMidnight: null,
      relatedEventIds: [],
      dueLabel: null,
    };
  }

  const parts = getZonedParts(dueMs, timeZone);
  const dueDayKey = parts.dayKey;
  const minutesSinceMidnight = parts.hour * 60 + parts.minute;
  const dayIndex = dayIndexByKey.get(dueDayKey);

  if (dayIndex === undefined) {
    return {
      status: "unanchored",
      reason: "outside this week",
      dayKey: dueDayKey,
      dayIndex: null,
      minutesSinceMidnight,
      relatedEventIds: [],
      dueLabel,
    };
  }

  const clampedEdge: "top" | "bottom" | null =
    minutesSinceMidnight < VISIBLE_START_MIN
      ? "top"
      : minutesSinceMidnight > VISIBLE_END_MIN
        ? "bottom"
        : null;
  const topPct =
    clampedEdge === "top"
      ? 0
      : clampedEdge === "bottom"
        ? 100
        : ((minutesSinceMidnight - VISIBLE_START_MIN) / VISIBLE_WINDOW_MIN) * 100;

  return {
    status: "anchored",
    source: "dueAt",
    dayKey: dueDayKey,
    dayIndex,
    minutesSinceMidnight,
    topPct,
    baseXPct: 50,
    primaryEventId: null,
    relatedEventIds: [],
    eventTargets: [],
    dueLabel,
    clampedEdge,
  };
}

function distributeClusterXPositions(count: number): number[] {
  if (count <= 1) return [50];
  const maxSpan = 60;
  const minBound = 20;
  const maxBound = 80;
  const step = Math.min(34, maxSpan / (count - 1));
  const totalSpan = step * (count - 1);
  const start = Math.max(minBound, 50 - totalSpan / 2);

  return Array.from({ length: count }, (_, idx) => {
    const raw = start + idx * step;
    return Math.min(maxBound, Math.max(minBound, raw));
  });
}

/**
 * Order all violations stably (`orderSnags`), anchor them onto `weekLayout`, and
 * horizontally offset active pins on the same day that fall within `PIN_PROXIMITY_MINUTES`.
 */
export function layoutSnags(
  violations: readonly Violation[],
  weekLayout: WeekLayout,
  timeZone = weekLayout.timeZone || DISPLAY_TZ
): SnagPlacementResult {
  const ordered = orderSnags(violations);

  const byDay: Record<string, PlacedSnag[]> = {};
  for (const day of weekLayout.days) {
    byDay[day.dayKey] = [];
  }

  const unanchoredReasonsCount: Record<UnanchoredReason, number> = {
    "no time": 0,
    "outside this week": 0,
  };

  const placed: PlacedSnag[] = ordered.map((item) => {
    const anchor = anchorSnag(item.violation, weekLayout, timeZone);
    const isOnGrid = item.isActive && anchor.status === "anchored";

    if (item.isActive && anchor.status === "unanchored") {
      unanchoredReasonsCount[anchor.reason] += 1;
    }

    return {
      ...item,
      anchor,
      xPct: isOnGrid && anchor.status === "anchored" ? anchor.baseXPct : null,
      topPct: isOnGrid && anchor.status === "anchored" ? anchor.topPct : null,
      isOnGrid,
    };
  });

  // Group active on-grid pins per day and spread pins that fall close in rendered vertical position.
  const activeByDay = new Map<string, PlacedSnag[]>();
  for (const item of placed) {
    if (!item.isOnGrid || item.anchor.status !== "anchored") continue;
    const list = activeByDay.get(item.anchor.dayKey) ?? [];
    list.push(item);
    activeByDay.set(item.anchor.dayKey, list);
  }

  const effectivePinMin = (anchor: SnagAnchor): number => {
    if (anchor.status !== "anchored") return 0;
    if (anchor.clampedEdge === "top") return VISIBLE_START_MIN;
    if (anchor.clampedEdge === "bottom") return VISIBLE_END_MIN;
    return anchor.minutesSinceMidnight;
  };

  for (const [dayKey, items] of activeByDay.entries()) {
    const sortedByTime = [...items].sort((a, b) => {
      const aMin = effectivePinMin(a.anchor);
      const bMin = effectivePinMin(b.anchor);
      return aMin - bMin || a.number - b.number;
    });

    const clusters: PlacedSnag[][] = [];
    for (const item of sortedByTime) {
      const currentCluster = clusters[clusters.length - 1];
      const itemMin = effectivePinMin(item.anchor);

      if (!currentCluster) {
        clusters.push([item]);
        continue;
      }

      const prev = currentCluster[currentCluster.length - 1]!;
      const prevMin = effectivePinMin(prev.anchor);

      if (Math.abs(itemMin - prevMin) <= PIN_PROXIMITY_MINUTES) {
        currentCluster.push(item);
      } else {
        clusters.push([item]);
      }
    }

    for (const cluster of clusters) {
      if (cluster.length === 1) continue;
      const byPreferredX = [...cluster].sort((a, b) => {
        const ax = a.anchor.status === "anchored" ? a.anchor.baseXPct : 50;
        const bx = b.anchor.status === "anchored" ? b.anchor.baseXPct : 50;
        return ax - bx || a.number - b.number;
      });
      const slots = distributeClusterXPositions(byPreferredX.length);
      byPreferredX.forEach((entry, idx) => {
        entry.xPct = slots[idx]!;
      });
    }

    byDay[dayKey] = sortedByTime;
  }

  const activeGridSnags = placed.filter((item) => item.isOnGrid);
  const unanchoredActiveCount = placed.filter(
    (item) => item.isActive && item.anchor.status === "unanchored"
  ).length;

  return {
    snags: placed,
    activeGridSnags,
    byDay,
    unanchoredActiveCount,
    unanchoredReasonsCount,
  };
}

export const EVIDENCE_QUOTE_MAX_LENGTH = 160;

export interface SnagEvidenceDisplay {
  attribution: string;
  quote: string | null;
}

/**
 * Extract the first evidence item for display in the Snag rail, attributing email/extracted
 * claims explicitly as untrusted text and capping any quote at 160 characters.
 */
export function formatSnagEvidence(violation: Violation): SnagEvidenceDisplay | null {
  if (violation.evidence.length === 0) return null;
  const quoted = violation.evidence.find(
    (e) => typeof e.quote === "string" && e.quote.trim().length > 0
  );
  const chosen = quoted ?? violation.evidence[0]!;
  const rawQuote = typeof chosen.quote === "string" ? chosen.quote.trim() : "";

  let quote: string | null = null;
  if (rawQuote.length > 0) {
    quote =
      rawQuote.length > EVIDENCE_QUOTE_MAX_LENGTH
        ? `${rawQuote.slice(0, EVIDENCE_QUOTE_MAX_LENGTH - 1).trimEnd()}…`
        : rawQuote;
  }

  const attribution =
    chosen.sourceType === "event"
      ? "From your calendar."
      : "From an email. Untrusted text, shown as a quote.";

  return { attribution, quote };
}

/**
 * Build consistent accessible, tooltip, and aria-live announcements for a snag pin/card.
 */
export function formatSnagLabels(
  snag: PlacedSnag,
  totalCount: number,
  timeZone = DISPLAY_TZ
): {
  titleWithNumber: string;
  pinAriaLabel: string;
  pinHoverLabel: string;
  railAriaLabel: string;
  liveAnnouncement: string;
} {
  const { number, violation, anchor } = snag;
  const dueText = anchor.dueLabel ?? "no due date";
  const sevText = `${violation.severity} severity`;
  const titleWithNumber = `${number}. ${violation.title}`;
  const realTime =
    anchor.status === "anchored" ? formatMinutesAsHHMM(anchor.minutesSinceMidnight) : null;
  const clampedDueSummary =
    anchor.status === "anchored" && anchor.clampedEdge && realTime
      ? anchor.dueLabel
        ? `${realTime} (${anchor.dueLabel.replace(/\s+\d{2}:\d{2}$/, "")})`
        : realTime
      : dueText;
  const pinAriaLabel = `${titleWithNumber}, ${sevText}, due ${clampedDueSummary}`;
  const pinHoverLabel = `${titleWithNumber}, due ${clampedDueSummary} (${violation.severity})`;

  const locationSummary =
    anchor.status === "anchored"
      ? `On grid ${getZonedParts(getZonedDayBounds(anchor.dayKey, timeZone).startMs, timeZone).weekdayShort} ${formatMinutesAsHHMM(anchor.minutesSinceMidnight)}`
      : `Not on this week's grid: ${anchor.reason}`;

  const railAriaLabel = `${titleWithNumber}, ${sevText}, due ${dueText}, ${locationSummary}`;
  const liveAnnouncement = `Snag ${number} of ${totalCount}: ${violation.title} (${violation.severity}, due ${dueText}). ${locationSummary}.`;

  return {
    titleWithNumber,
    pinAriaLabel,
    pinHoverLabel,
    railAriaLabel,
    liveAnnouncement,
  };
}
