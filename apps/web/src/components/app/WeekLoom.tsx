"use client";

import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import cn from "clsx";
import type { CalEventKind, LoomResponse } from "@contracts/types";
import { ButtonSvg } from "@/components/RisoIllustrations";
import { LintRollerSweep } from "@/components/app/LintRollerSweep";
import { Button } from "@/components/ui/Button";
import {
  buildWeekLayout,
  formatEventDetails,
  getShortTimeZoneLabel,
  type DayColumnLayout,
  type DayEventSlice,
  type PositionedDayEvent,
  type WeekLayout,
} from "@/lib/loom-layout";

export interface WeekLoomProps {
  loom: Pick<LoomResponse, "now" | "days" | "events">;
  layout?: WeekLayout;
  timeZone?: string;
  selectedEventId?: string | null;
  highlightedEventIds?: ReadonlySet<string>;
  onSelectEvent?: (eventId: string | null) => void;
  unanchoredSnagCount?: number;
  isScanning?: boolean;
  scanStepIndex?: number | null;
  isSandboxMode?: boolean;
  loadingWeek?: boolean;
  weekAnnouncement?: string | null;
  onPreviousWeek?: () => void;
  onThisWeek?: () => void;
  onNextWeek?: () => void;
  /** Extension point for B5 snag pins anchored to each day column. */
  renderDayOverlay?: (day: DayColumnLayout, dayIndex: number) => React.ReactNode;
  /** Extension point for B5 snag items under each day on stacked screens (<1024px). */
  renderMobileDayFooter?: (day: DayColumnLayout) => React.ReactNode;
}

const GRID_HEIGHT_PX = 864;
const SHORT_CARD_PX = 64;
const NARROW_LANE_PX = 90;
const FALLBACK_DAY_WIDTH_PX = 120;

function getKindBadges(kind: CalEventKind, movable: boolean): string[] {
  if (kind === "reminder") return ["Reminder"];
  if (kind === "work") return movable ? ["Work block", "movable"] : ["Work block"];
  if (movable) return ["movable"];
  return [];
}

function getCardSurfaceClass(kind: CalEventKind, isSelected: boolean): string {
  const focusRing =
    "has-[>button:focus-visible]:ring-2 has-[>button:focus-visible]:ring-apricot-deep has-[>button:focus-visible]:ring-offset-1 has-[>button:focus-visible]:ring-offset-paper";
  const selectionRing = isSelected
    ? "border-2 border-ink ring-2 ring-apricot-deep ring-offset-1 ring-offset-paper shadow-print"
    : "";

  if (kind === "work") {
    return cn(
      "border-2 border-dashed border-apricot-deep bg-apricot-wash text-ink hover:bg-apricot-wash",
      focusRing,
      selectionRing
    );
  }
  if (kind === "reminder") {
    return cn(
      "border-2 border-ink bg-cotton text-ink hover:bg-apricot-wash/50",
      focusRing,
      selectionRing
    );
  }
  return cn(
    "border-2 border-ink bg-paper text-ink hover:bg-apricot-wash/40",
    focusRing,
    selectionRing
  );
}

function getOrderedSlicesForDay(day: DayColumnLayout): DayEventSlice[] {
  const gridOrdered = [...day.gridEvents].sort(
    (a, b) => a.sliceStartMin - b.sliceStartMin || a.sliceId.localeCompare(b.sliceId)
  );
  const outsideOrdered = [...day.outsideEvents].sort(
    (a, b) => a.sliceStartMin - b.sliceStartMin || a.sliceId.localeCompare(b.sliceId)
  );
  return [...gridOrdered, ...outsideOrdered];
}

function findClosestByStartMin(
  candidates: readonly DayEventSlice[],
  targetMin: number
): DayEventSlice {
  let best = candidates[0]!;
  let bestDiff = Math.abs(best.sliceStartMin - targetMin);
  for (let i = 1; i < candidates.length; i += 1) {
    const candidate = candidates[i]!;
    const diff = Math.abs(candidate.sliceStartMin - targetMin);
    if (diff < bestDiff) {
      best = candidate;
      bestDiff = diff;
    }
  }
  return best;
}

export function WeekLoom({
  loom,
  layout: providedLayout,
  timeZone,
  selectedEventId = null,
  highlightedEventIds,
  onSelectEvent,
  unanchoredSnagCount = 0,
  isScanning = false,
  scanStepIndex = null,
  isSandboxMode = true,
  loadingWeek = false,
  weekAnnouncement = null,
  onPreviousWeek,
  onThisWeek,
  onNextWeek,
  renderDayOverlay,
  renderMobileDayFooter,
}: WeekLoomProps) {
  const headingBaseId = useId();
  const computedLayout = useMemo(() => buildWeekLayout(loom, timeZone), [loom, timeZone]);
  const layout = providedLayout ?? computedLayout;

  const orderedByDay = useMemo(
    () => layout.days.map((day) => getOrderedSlicesForDay(day)),
    [layout.days]
  );

  const sliceLocationMap = useMemo(() => {
    const map = new Map<string, { dayIndex: number; itemIndex: number; slice: DayEventSlice }>();
    orderedByDay.forEach((slices, dayIndex) => {
      slices.forEach((slice, itemIndex) => {
        map.set(slice.sliceId, { dayIndex, itemIndex, slice });
      });
    });
    return map;
  }, [orderedByDay]);

  const flatSlices = useMemo(() => orderedByDay.flat(), [orderedByDay]);

  const [rovingSliceId, setRovingSliceId] = useState<string | null>(null);
  const [inspectedSliceId, setInspectedSliceId] = useState<string | null>(null);

  const gridColumnsRef = useRef<HTMLDivElement | null>(null);
  const [dayColumnWidthPx, setDayColumnWidthPx] = useState<number>(FALLBACK_DAY_WIDTH_PX);
  const buttonRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const lastNavControlRef = useRef<"prev" | "this" | "next" | null>(null);
  const wasLoadingWeekRef = useRef(false);

  useEffect(() => {
    if (wasLoadingWeekRef.current && !loadingWeek && lastNavControlRef.current) {
      const btnId =
        lastNavControlRef.current === "prev"
          ? "week-prev-btn"
          : lastNavControlRef.current === "this"
            ? "week-this-btn"
            : "week-next-btn";
      lastNavControlRef.current = null;
      document.getElementById(btnId)?.focus({ preventScroll: true });
    }
    wasLoadingWeekRef.current = loadingWeek;
  }, [loadingWeek]);

  function handleWeekNav(control: "prev" | "this" | "next", handler?: () => void) {
    if (loadingWeek || !handler) return;
    lastNavControlRef.current = control;
    handler();
  }

  useEffect(() => {
    const el = gridColumnsRef.current;
    if (!el) return;

    const updateWidth = () => {
      const width = el.getBoundingClientRect().width;
      if (width > 0) {
        setDayColumnWidthPx(width / Math.max(1, layout.days.length));
      }
    };

    updateWidth();
    if (typeof ResizeObserver === "undefined") return;

    const observer = new ResizeObserver(updateWidth);
    observer.observe(el);
    return () => observer.disconnect();
  }, [layout.days.length]);

  const effectiveRovingSliceId = useMemo(() => {
    if (rovingSliceId && sliceLocationMap.has(rovingSliceId)) {
      return rovingSliceId;
    }
    if (selectedEventId) {
      const selectedMatch = flatSlices.find((slice) => slice.event.id === selectedEventId);
      if (selectedMatch) return selectedMatch.sliceId;
    }
    return flatSlices[0]?.sliceId ?? null;
  }, [rovingSliceId, sliceLocationMap, selectedEventId, flatSlices]);

  const activeDetailSlice = useMemo(() => {
    if (inspectedSliceId) {
      const hit = sliceLocationMap.get(inspectedSliceId);
      if (hit) return hit.slice;
    }
    if (selectedEventId) {
      const selectedMatch = flatSlices.find((slice) => slice.event.id === selectedEventId);
      if (selectedMatch) return selectedMatch;
    }
    return null;
  }, [inspectedSliceId, sliceLocationMap, selectedEventId, flatSlices]);

  const activeDetails = useMemo(
    () => (activeDetailSlice ? formatEventDetails(activeDetailSlice, layout.timeZone) : null),
    [activeDetailSlice, layout.timeZone]
  );

  function focusSliceButton(sliceId: string) {
    const desktopBtn = buttonRefs.current[`desktop:${sliceId}`];
    const mobileBtn = buttonRefs.current[`mobile:${sliceId}`];
    const target =
      desktopBtn && desktopBtn.offsetParent !== null
        ? desktopBtn
        : mobileBtn && mobileBtn.offsetParent !== null
          ? mobileBtn
          : (desktopBtn ?? mobileBtn);
    target?.focus();
  }

  function handleSliceActivate(slice: DayEventSlice) {
    setRovingSliceId(slice.sliceId);
    setInspectedSliceId(slice.sliceId);
    onSelectEvent?.(slice.event.id);
  }

  function handleSliceFocus(slice: DayEventSlice) {
    setRovingSliceId(slice.sliceId);
    setInspectedSliceId(slice.sliceId);
  }

  function handleKeyDown(event: React.KeyboardEvent<HTMLButtonElement>, slice: DayEventSlice) {
    const currentLoc = sliceLocationMap.get(slice.sliceId);
    if (!currentLoc) return;

    const { dayIndex, itemIndex } = currentLoc;
    let target: DayEventSlice | undefined;

    if (event.key === "ArrowDown") {
      const sameDay = orderedByDay[dayIndex] ?? [];
      if (itemIndex + 1 < sameDay.length) {
        target = sameDay[itemIndex + 1];
      } else {
        for (let d = dayIndex + 1; d < orderedByDay.length; d += 1) {
          if (orderedByDay[d]!.length > 0) {
            target = orderedByDay[d]![0];
            break;
          }
        }
      }
    } else if (event.key === "ArrowUp") {
      const sameDay = orderedByDay[dayIndex] ?? [];
      if (itemIndex - 1 >= 0) {
        target = sameDay[itemIndex - 1];
      } else {
        for (let d = dayIndex - 1; d >= 0; d -= 1) {
          if (orderedByDay[d]!.length > 0) {
            const prevDay = orderedByDay[d]!;
            target = prevDay[prevDay.length - 1];
            break;
          }
        }
      }
    } else if (event.key === "ArrowRight") {
      for (let d = dayIndex + 1; d < orderedByDay.length; d += 1) {
        if (orderedByDay[d]!.length > 0) {
          target = findClosestByStartMin(orderedByDay[d]!, slice.sliceStartMin);
          break;
        }
      }
    } else if (event.key === "ArrowLeft") {
      for (let d = dayIndex - 1; d >= 0; d -= 1) {
        if (orderedByDay[d]!.length > 0) {
          target = findClosestByStartMin(orderedByDay[d]!, slice.sliceStartMin);
          break;
        }
      }
    } else if (event.key === "Home") {
      target = flatSlices[0];
    } else if (event.key === "End") {
      target = flatSlices[flatSlices.length - 1];
    } else {
      return;
    }

    event.preventDefault();
    if (target) {
      setRovingSliceId(target.sliceId);
      setInspectedSliceId(target.sliceId);
      focusSliceButton(target.sliceId);
    }
  }

  return (
    <section
      aria-label={layout.ariaLabel}
      data-testid="week-loom"
      className="overflow-hidden rounded-xl border-2 border-ink bg-paper shadow-print"
    >
      <div className="border-b-2 border-ink/15 px-4 py-4 sm:px-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-serif text-xl leading-snug text-ink sm:text-2xl">
              {layout.ariaLabel}
            </h2>
            <span className="mt-0.5 block font-mono text-xs text-ink/75">
              Visible hours 08:00–20:00 · {layout.timeZone}
            </span>
            <span aria-live="polite" data-testid="week-live-status" className="sr-only">
              {weekAnnouncement ?? ""}
            </span>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            {onPreviousWeek || onThisWeek || onNextWeek ? (
              <div
                role="group"
                aria-label="Week navigation"
                className="flex flex-wrap items-center gap-2"
              >
                <Button
                  id="week-prev-btn"
                  type="button"
                  tone="paper"
                  size="sm"
                  disabled={loadingWeek || !onPreviousWeek}
                  aria-busy={loadingWeek}
                  onClick={() => handleWeekNav("prev", onPreviousWeek)}
                >
                  Previous week
                </Button>
                <Button
                  id="week-this-btn"
                  type="button"
                  tone="paper"
                  size="sm"
                  disabled={loadingWeek || !onThisWeek}
                  aria-busy={loadingWeek}
                  onClick={() => handleWeekNav("this", onThisWeek)}
                >
                  This week
                </Button>
                <Button
                  id="week-next-btn"
                  type="button"
                  tone="paper"
                  size="sm"
                  disabled={loadingWeek || !onNextWeek}
                  aria-busy={loadingWeek}
                  onClick={() => handleWeekNav("next", onNextWeek)}
                >
                  Next week
                </Button>
              </div>
            ) : null}

            <div
              className="flex flex-wrap items-center gap-3 font-mono text-xs text-ink/80"
              aria-label="Loom legend"
            >
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="inline-block h-3 w-3 rounded-[3px] border-2 border-ink bg-paper"
                />
                <span>Meeting or fixed</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <span
                  aria-hidden="true"
                  className="inline-block h-3 w-3 rounded-[3px] border-2 border-dashed border-apricot-deep bg-apricot-wash"
                />
                <span>Work block</span>
              </span>
              <span className="inline-flex items-center gap-1.5">
                <ButtonSvg className="h-3.5 w-3.5 shrink-0" />
                <span>Reminder</span>
              </span>
            </div>
          </div>
        </div>

        {layout.outsideWeekCount > 0 || unanchoredSnagCount > 0 ? (
          <div className="mt-3 flex flex-wrap items-center gap-2">
            {layout.outsideWeekCount > 0 ? (
              <p
                role="status"
                data-testid="outside-week-note"
                className="inline-flex items-center gap-2 rounded-md border border-ink/30 bg-apricot-wash/70 px-3 py-1 text-[15px] text-ink"
              >
                {layout.outsideWeekCount}{" "}
                {layout.outsideWeekCount === 1 ? "event is" : "events are"} outside this week
              </p>
            ) : null}
            {unanchoredSnagCount > 0 ? (
              <p
                role="status"
                data-testid="unanchored-snags-note"
                className="inline-flex items-center gap-2 rounded-md border border-snag/45 bg-cotton px-3 py-1 text-[15px] text-snag"
              >
                {unanchoredSnagCount} {unanchoredSnagCount === 1 ? "snag is" : "snags are"} not on
                this grid
              </p>
            ) : null}
          </div>
        ) : null}
      </div>

      {loom.events.length === 0 ? (
        <p
          data-testid="empty-week-banner"
          className="border-b-2 border-ink/15 bg-cotton/70 px-4 py-2.5 text-[15px] text-ink sm:px-5"
        >
          {isSandboxMode ? "The sandbox has no events this week." : "No events this week."}
        </p>
      ) : null}

      {/* Desktop 7-column timetable (1024px and wider) */}
      <div className="hidden lg:block" data-testid="week-loom-desktop">
        <div className="flex border-b-2 border-ink/15 bg-cotton/50">
          <div
            aria-hidden="true"
            className="flex w-[52px] shrink-0 items-center justify-center border-r border-ink/15 px-1 py-2 font-mono text-xs text-ink/75"
          >
            {getShortTimeZoneLabel(layout.timeZone)}
          </div>
          <div className="grid min-w-0 flex-1 grid-cols-[repeat(7,minmax(120px,1fr))] divide-x divide-ink/15">
            {layout.days.map((day) => {
              const headerId = `${headingBaseId}-desktop-${day.dayKey}`;
              return (
                <div
                  key={day.dayKey}
                  className={cn(
                    "px-2 py-2.5",
                    day.isToday ? "bg-apricot-wash" : day.isPast ? "bg-cotton/70" : "bg-paper"
                  )}
                >
                  <h3 id={headerId} className="font-sans text-[15px] font-semibold text-ink">
                    <span>{day.weekdayShort} </span>
                    <span className="font-normal text-ink/85">{day.dateLabel}</span>
                  </h3>
                  <div className="mt-1 flex flex-wrap items-center gap-1">
                    {day.isToday ? (
                      <span className="inline-block rounded border border-apricot-deep/60 bg-paper px-1.5 py-0.5 font-mono text-xs font-medium text-ink">
                        today
                      </span>
                    ) : null}
                    {day.isPast ? (
                      <span className="inline-block rounded border border-ink/25 bg-cotton px-1.5 py-0.5 font-mono text-xs text-ink/80">
                        earlier
                      </span>
                    ) : null}
                  </div>
                </div>
              );
            })}
          </div>
        </div>

        <div className="flex py-3">
          {/* Time axis & 15-min seam-gauge ticks */}
          <div
            aria-hidden="true"
            className="relative w-[52px] shrink-0 select-none border-r border-ink/15"
          >
            <div className="relative w-full" style={{ height: `${GRID_HEIGHT_PX}px` }}>
              {layout.seamTicks.map((tick) => (
                <span
                  key={tick.minutes}
                  className={cn(
                    "absolute right-0 block border-t",
                    tick.isHour
                      ? "w-2.5 border-ink/40"
                      : tick.isHalfHour
                        ? "w-2 border-ink/25"
                        : "w-1 border-ink/20"
                  )}
                  style={{ top: `${tick.topPct}%` }}
                />
              ))}
              {layout.hourTicks.map((tick) => (
                <span
                  key={tick.hour}
                  className="absolute right-3 -translate-y-1/2 font-mono text-xs text-ink/80"
                  style={{ top: `${tick.topPct}%` }}
                >
                  {tick.label}
                </span>
              ))}
            </div>
          </div>

          {/* 7 day columns */}
          <div className="relative min-w-0 flex-1">
            <LintRollerSweep
              active={isScanning}
              stepIndex={scanStepIndex}
              testId="lint-roller-sweep"
            />
            <div
              ref={gridColumnsRef}
              className="grid min-w-0 grid-cols-[repeat(7,minmax(120px,1fr))] divide-x divide-ink/15"
            >
              {layout.days.map((day, dayIndex) => {
                const dayHeadingId = `${headingBaseId}-desktop-${day.dayKey}`;
                const nowTopPct =
                  layout.nowMarker !== null &&
                  layout.nowMarker.dayIndex === dayIndex &&
                  layout.nowMarker.inVisibleWindow
                    ? layout.nowMarker.topPct
                    : null;

                return (
                  <section
                    key={day.dayKey}
                    aria-labelledby={dayHeadingId}
                    data-day-col={day.dayKey}
                    className={cn(
                      "relative min-w-0 hover:z-40 focus-within:z-40",
                      day.isToday ? "bg-apricot-wash/25" : day.isPast ? "bg-cotton/35" : "bg-paper"
                    )}
                  >
                    <div className="relative w-full" style={{ height: `${GRID_HEIGHT_PX}px` }}>
                      {/* Vertical warp thread along day centerline */}
                      <div
                        aria-hidden="true"
                        className="pointer-events-none absolute inset-y-0 left-1/2 w-px -translate-x-1/2 border-l border-dashed border-ink/15"
                      />

                      {/* Horizontal hour lines */}
                      {layout.hourTicks.map((tick) => (
                        <div
                          key={tick.hour}
                          aria-hidden="true"
                          className="pointer-events-none absolute inset-x-0 border-t border-ink/15"
                          style={{ top: `${tick.topPct}%` }}
                        />
                      ))}

                      {/* Now marker inside visible week & 08:00-20:00 window */}
                      {nowTopPct !== null ? (
                        <div
                          data-testid="loom-now-marker"
                          className="pointer-events-none absolute inset-x-0 z-20"
                          style={{ top: `${nowTopPct}%` }}
                        >
                          <div className="relative border-t-2 border-apricot-deep">
                            <span
                              aria-hidden="true"
                              className="absolute -left-1 -top-1.5 h-2.5 w-2.5 rounded-full bg-apricot-deep"
                            />
                          </div>
                          <span className="mx-1 mt-0.5 inline-block rounded bg-apricot-deep px-1.5 py-0.5 font-mono text-xs leading-tight text-paper shadow-sm">
                            {isSandboxMode ? "Now (sandbox clock)" : "Now"}
                          </span>
                        </div>
                      ) : null}

                      {/* Scheduled visible-window events */}
                      <ol
                        aria-label={`${day.weekdayLong} ${day.dateLabel} events`}
                        className="relative m-0 h-full w-full list-none p-0"
                      >
                        {day.gridEvents.map((slice: PositionedDayEvent) => {
                          const isSelected = selectedEventId === slice.event.id;
                          const isHighlighted =
                            isSelected || (highlightedEventIds?.has(slice.event.id) ?? false);
                          const isTabTarget = effectiveRovingSliceId === slice.sliceId;
                          const laneWidthPx = (dayColumnWidthPx * slice.widthPct) / 100 - 4;
                          const cardHeightPx = (GRID_HEIGHT_PX * slice.heightPct) / 100;
                          const isNarrowLane = laneWidthPx < NARROW_LANE_PX;
                          const isShortCard = cardHeightPx < SHORT_CARD_PX;
                          const showTitleOnly = isNarrowLane || isShortCard;
                          const kindBadges = getKindBadges(slice.event.kind, slice.event.movable);
                          const clampClass =
                            !showTitleOnly && cardHeightPx < 96 ? "line-clamp-2" : "line-clamp-3";

                          return (
                            <li
                              key={slice.sliceId}
                              data-event-id={slice.event.id}
                              className="absolute z-10 p-0.5 text-[15px]"
                              style={{
                                top: `${slice.topPct}%`,
                                height: `${slice.heightPct}%`,
                                left: `${slice.leftPct}%`,
                                width: `${slice.widthPct}%`,
                              }}
                            >
                              <div
                                data-loom-card
                                data-event-highlighted={isHighlighted ? "true" : "false"}
                                className={cn(
                                  "relative flex h-full w-full flex-col items-start justify-start overflow-hidden rounded-md text-left",
                                  showTitleOnly ? "px-1 py-0.5" : "px-1.5 py-1",
                                  getCardSurfaceClass(slice.event.kind, isHighlighted)
                                )}
                              >
                                <button
                                  ref={(el) => {
                                    buttonRefs.current[`desktop:${slice.sliceId}`] = el;
                                  }}
                                  type="button"
                                  tabIndex={isTabTarget ? 0 : -1}
                                  aria-label={slice.accessibleName}
                                  aria-pressed={isSelected}
                                  onClick={() => handleSliceActivate(slice)}
                                  onFocus={() => handleSliceFocus(slice)}
                                  onKeyDown={(e) => handleKeyDown(e, slice)}
                                  className="flex w-full cursor-pointer items-start gap-1 text-left focus:outline-none after:absolute after:inset-0"
                                >
                                  {slice.event.kind === "reminder" ? (
                                    <ButtonSvg className="mt-0.5 h-3.5 w-3.5 shrink-0" />
                                  ) : null}
                                  <span
                                    data-event-title={slice.event.id}
                                    className={cn(
                                      "break-words text-[13px] font-semibold text-ink",
                                      clampClass,
                                      showTitleOnly ? "leading-[1.2]" : "leading-snug"
                                    )}
                                  >
                                    {slice.event.title}
                                  </span>
                                </button>

                                {showTitleOnly ? (
                                  <time dateTime={slice.event.start} className="sr-only text-xs">
                                    {slice.timeRangeLabel}
                                  </time>
                                ) : (
                                  <>
                                    <time
                                      dateTime={slice.event.start}
                                      className="mt-0.5 font-mono text-xs leading-snug text-ink/80"
                                    >
                                      {slice.timeRangeLabel}
                                    </time>
                                    {cardHeightPx >= 96 && kindBadges.length > 0 ? (
                                      <div className="mt-1 flex flex-wrap gap-1">
                                        {kindBadges.map((badge) => (
                                          <span
                                            key={badge}
                                            className="inline-block rounded border border-ink/25 bg-paper/80 px-1.5 py-0.5 font-mono text-xs leading-tight text-ink"
                                          >
                                            {badge}
                                          </span>
                                        ))}
                                      </div>
                                    ) : null}
                                    {slice.clamped ? (
                                      <span className="mt-0.5 font-mono text-xs text-ink/75">
                                        clamped
                                      </span>
                                    ) : null}
                                  </>
                                )}
                              </div>
                            </li>
                          );
                        })}
                      </ol>

                      {/* B5 snag-pin overlay hook */}
                      {renderDayOverlay ? (
                        <div className="pointer-events-none absolute inset-0 z-30">
                          {renderDayOverlay(day, dayIndex)}
                        </div>
                      ) : null}
                    </div>

                    {/* Outside 08:00-20:00 events for this day */}
                    {day.outsideEvents.length > 0 ? (
                      <div className="border-t border-ink/15 bg-cotton/70 px-1.5 py-2">
                        <span className="block font-mono text-xs text-ink/80">
                          Outside 08:00 to 20:00
                        </span>
                        <ol
                          aria-label={`${day.weekdayLong} ${day.dateLabel} events outside 08:00 to 20:00`}
                          className="mt-1.5 space-y-1.5"
                        >
                          {day.outsideEvents.map((slice) => {
                            const isSelected = selectedEventId === slice.event.id;
                            const isHighlighted =
                              isSelected || (highlightedEventIds?.has(slice.event.id) ?? false);
                            const isTabTarget = effectiveRovingSliceId === slice.sliceId;
                            return (
                              <li key={slice.sliceId} className="text-[15px]">
                                <div
                                  data-loom-card
                                  data-event-highlighted={isHighlighted ? "true" : "false"}
                                  className={cn(
                                    "relative flex w-full flex-col items-start rounded-md px-1.5 py-1 text-left",
                                    getCardSurfaceClass(slice.event.kind, isHighlighted)
                                  )}
                                >
                                  <button
                                    ref={(el) => {
                                      buttonRefs.current[`desktop:${slice.sliceId}`] = el;
                                    }}
                                    type="button"
                                    tabIndex={isTabTarget ? 0 : -1}
                                    aria-label={slice.accessibleName}
                                    aria-pressed={isSelected}
                                    onClick={() => handleSliceActivate(slice)}
                                    onFocus={() => handleSliceFocus(slice)}
                                    onKeyDown={(e) => handleKeyDown(e, slice)}
                                    className="w-full cursor-pointer text-left focus:outline-none after:absolute after:inset-0"
                                  >
                                    <span className="line-clamp-3 break-words text-[13px] font-semibold leading-snug text-ink">
                                      {slice.event.title}
                                    </span>
                                  </button>
                                  <time
                                    dateTime={slice.event.start}
                                    className="font-mono text-xs text-ink/80"
                                  >
                                    {slice.timeRangeLabel}
                                  </time>
                                </div>
                              </li>
                            );
                          })}
                        </ol>
                      </div>
                    ) : null}
                  </section>
                );
              })}
            </div>
          </div>
        </div>
      </div>

      {/* Stacked day list below 1024px */}
      <div className="divide-y divide-ink/15 lg:hidden" data-testid="week-loom-mobile">
        <LintRollerSweep
          active={isScanning}
          stepIndex={scanStepIndex}
          compact
          testId="lint-roller-sweep-mobile"
          className="bg-cotton/40 px-4 py-1.5"
        />
        {layout.days.map((day, dayIndex) => {
          const mobileHeadingId = `${headingBaseId}-mobile-${day.dayKey}`;
          const slices = orderedByDay[dayIndex] ?? [];
          const hasNowToday = layout.nowMarker?.dayIndex === dayIndex;

          return (
            <section
              key={day.dayKey}
              aria-labelledby={mobileHeadingId}
              className={cn("p-4", day.isToday ? "bg-apricot-wash/40" : "bg-paper")}
            >
              <div className="flex flex-wrap items-center justify-between gap-2">
                <h3 id={mobileHeadingId} className="font-sans text-base font-semibold text-ink">
                  {day.weekdayLong} {day.dateLabel}
                </h3>
                <div className="flex flex-wrap items-center gap-1.5">
                  {day.isToday ? (
                    <span className="inline-block rounded border border-apricot-deep/60 bg-paper px-2 py-0.5 font-mono text-xs font-medium text-ink">
                      today
                    </span>
                  ) : null}
                  {day.isPast ? (
                    <span className="inline-block rounded border border-ink/25 bg-cotton px-2 py-0.5 font-mono text-xs text-ink/80">
                      earlier
                    </span>
                  ) : null}
                  {hasNowToday && layout.nowMarker ? (
                    <span className="inline-block rounded bg-apricot-deep px-2 py-0.5 font-mono text-xs text-paper">
                      {isSandboxMode
                        ? `Now (sandbox clock) · ${layout.nowMarker.timeLabel}`
                        : `Now · ${layout.nowMarker.timeLabel}`}
                    </span>
                  ) : null}
                </div>
              </div>

              {slices.length === 0 ? (
                <p className="mt-2 text-[15px] text-ink/75">No scheduled threads on this day.</p>
              ) : (
                <ol
                  aria-label={`${day.weekdayLong} ${day.dateLabel} events`}
                  className="mt-3 space-y-2"
                >
                  {slices.map((slice) => {
                    const isSelected = selectedEventId === slice.event.id;
                    const isHighlighted =
                      isSelected || (highlightedEventIds?.has(slice.event.id) ?? false);
                    const isTabTarget = effectiveRovingSliceId === slice.sliceId;
                    const isOutsideWindow = day.outsideEvents.some(
                      (o) => o.sliceId === slice.sliceId
                    );
                    const kindBadges = getKindBadges(slice.event.kind, slice.event.movable);

                    return (
                      <li key={slice.sliceId} className="text-[15px]">
                        <div
                          data-loom-card
                          data-event-highlighted={isHighlighted ? "true" : "false"}
                          className={cn(
                            "relative flex w-full flex-col items-start rounded-lg px-3 py-2.5 text-left",
                            getCardSurfaceClass(slice.event.kind, isHighlighted)
                          )}
                        >
                          <div className="flex w-full flex-wrap items-baseline justify-between gap-2">
                            <button
                              ref={(el) => {
                                buttonRefs.current[`mobile:${slice.sliceId}`] = el;
                              }}
                              type="button"
                              tabIndex={isTabTarget ? 0 : -1}
                              aria-label={slice.accessibleName}
                              aria-pressed={isSelected}
                              onClick={() => handleSliceActivate(slice)}
                              onFocus={() => handleSliceFocus(slice)}
                              onKeyDown={(e) => handleKeyDown(e, slice)}
                              className="flex flex-1 cursor-pointer items-center gap-1.5 text-left focus:outline-none after:absolute after:inset-0"
                            >
                              {slice.event.kind === "reminder" ? (
                                <ButtonSvg className="h-3.5 w-3.5 shrink-0" />
                              ) : null}
                              <span className="text-[15px] font-semibold text-ink">
                                {slice.event.title}
                              </span>
                            </button>
                            <time
                              dateTime={slice.event.start}
                              className="shrink-0 font-mono text-xs text-ink/80"
                            >
                              {slice.timeRangeLabel}
                            </time>
                          </div>

                          <div className="mt-1 flex flex-wrap items-center gap-2 font-mono text-xs text-ink/80">
                            <span>{slice.event.location?.trim() || "No place listed"}</span>
                            {kindBadges.map((badge) => (
                              <span
                                key={badge}
                                className="rounded border border-ink/25 bg-paper px-1.5 py-0.5 text-xs text-ink"
                              >
                                {badge}
                              </span>
                            ))}
                            {isOutsideWindow ? (
                              <span className="rounded border border-ink/25 bg-cotton px-1.5 py-0.5 text-xs text-ink">
                                Outside 08:00–20:00
                              </span>
                            ) : null}
                          </div>
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}

              {renderMobileDayFooter ? renderMobileDayFooter(day) : null}
            </section>
          );
        })}
      </div>

      {/* Selected / focused event live readout strip */}
      <div
        role="region"
        aria-label="Selected event details"
        aria-live="polite"
        data-testid="selected-event-strip"
        className="border-t-2 border-ink/15 bg-cotton/75 px-4 py-3 sm:px-5"
      >
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <span className="font-mono text-xs font-medium uppercase tracking-[0.06em] text-ink/80">
            Selected event
          </span>
          {activeDetailSlice ? (
            <span className="font-mono text-xs text-ink/80">
              {selectedEventId === activeDetailSlice.event.id
                ? "Selected"
                : "Focused · Press Enter or Space to select"}
            </span>
          ) : null}
        </div>
        {activeDetails ? (
          <p className="mt-1 text-[15px] text-ink">
            <strong className="font-semibold">{activeDetails.title}</strong>
            {" · "}
            <span>{activeDetails.dayLabel}</span>
            {" · "}
            <span>{activeDetails.timeLabel}</span>
            {" · "}
            <span>{activeDetails.placeLabel}</span>
            {" · "}
            <span>{activeDetails.typeLabel}</span>
          </p>
        ) : (
          <p className="mt-1 text-[15px] text-ink/80">
            Select or focus an event to inspect its day, time range, place, and type.
          </p>
        )}
      </div>
    </section>
  );
}
