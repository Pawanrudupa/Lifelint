"use client";

import React, { useMemo, useRef, useState } from "react";
import type { CalEvent } from "@contracts/types";
import type { SampledPatchPreviewResponse } from "@/lib/types";
import { CareLabel } from "@/components/CareLabel";
import { SnagKnotMark } from "@/components/RisoIllustrations";
import { DISPLAY_TZ, formatTimeHHMM, getZonedParts } from "@/lib/loom-layout";

function formatEventDayAndWindow(ev: CalEvent): string {
  const startMs = Date.parse(ev.start);
  const endMs = Date.parse(ev.end);
  if (Number.isNaN(startMs) || Number.isNaN(endMs)) return `${ev.start}–${ev.end}`;
  const p = getZonedParts(startMs, DISPLAY_TZ);
  return `${p.weekdayShort} ${p.day} ${p.monthShort}, ${formatTimeHHMM(startMs, DISPLAY_TZ)}–${formatTimeHHMM(endMs, DISPLAY_TZ)}`;
}

function groupEventsByDay(days: readonly string[], events: readonly CalEvent[]) {
  const byDay = new Map<string, CalEvent[]>();
  for (const d of days) {
    byDay.set(d, []);
  }
  for (const ev of events) {
    const startMs = Date.parse(ev.start);
    const dayKey = Number.isNaN(startMs)
      ? ev.start.slice(0, 10)
      : getZonedParts(startMs, DISPLAY_TZ).dayKey;
    const list = byDay.get(dayKey);
    if (list) list.push(ev);
  }
  return days.map((dayKey) => {
    const midMs = Date.parse(`${dayKey}T12:00:00+05:30`);
    const parts = getZonedParts(midMs, DISPLAY_TZ);
    const list = (byDay.get(dayKey) ?? []).sort(
      (a, b) => Date.parse(a.start) - Date.parse(b.start)
    );
    return {
      dayKey,
      heading: `${parts.weekdayShort} ${parts.day}`,
      events: list,
    };
  });
}

function CompareWeekGrid({
  days,
  events,
  addedIds,
  score,
  violationCount,
  variant,
}: {
  days: readonly string[];
  events: readonly CalEvent[];
  addedIds: ReadonlySet<string>;
  score: number;
  violationCount: number;
  variant: "before" | "after";
}) {
  const columns = useMemo(() => groupEventsByDay(days, events), [days, events]);
  const isAfter = variant === "after";

  return (
    <div className={`h-full w-full p-4 sm:p-5 ${isAfter ? "bg-apricot-wash" : "bg-paper"}`}>
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ink/20 pb-3">
        <div className="flex items-center gap-2.5">
          <span
            className={`rounded-full border border-ink px-2.5 py-0.5 font-mono text-xs font-semibold uppercase tracking-[0.06em] ${
              isAfter ? "bg-apricot text-ink" : "bg-cotton text-ink"
            }`}
          >
            {isAfter ? "After first fix" : "Before fix"}
          </span>
          <span className="font-mono text-xs font-semibold text-ink">
            Week health {score} / 100
          </span>
        </div>

        {isAfter ? (
          <span className="inline-flex items-center gap-1.5 rounded border border-healed bg-paper px-2.5 py-0.5 font-mono text-xs font-semibold text-healed">
            <span className="h-2 w-2 rounded-full bg-healed" aria-hidden="true" />
            <span>{violationCount} open snags remaining</span>
          </span>
        ) : (
          <span className="inline-flex items-center gap-1.5 rounded border border-snag bg-paper px-2.5 py-0.5 font-mono text-xs font-semibold text-snag">
            <SnagKnotMark className="h-3.5 w-3.5 shrink-0" />
            <span>{violationCount} open snags</span>
          </span>
        )}
      </div>

      {/* Show Mon..Fri (first 5 weekdays) for crisp side-by-side layout at 1440 and clean stacking at 390 */}
      <div className="mt-4 grid grid-cols-1 gap-2.5 sm:grid-cols-2 lg:grid-cols-5">
        {columns.slice(0, 5).map((col) => (
          <div
            key={col.dayKey}
            className="flex min-h-[156px] flex-col rounded-lg border border-ink/40 bg-cotton p-2.5"
          >
            <div className="border-b border-ink/15 pb-1 font-mono text-xs font-semibold text-ink">
              {col.heading}
            </div>
            <div className="mt-2 space-y-1.5">
              {col.events.map((ev) => {
                const isAdded = isAfter && addedIds.has(ev.id);
                const startMs = Date.parse(ev.start);
                const timeText = Number.isNaN(startMs) ? "" : formatTimeHHMM(startMs, DISPLAY_TZ);
                return (
                  <div
                    key={ev.id}
                    className={`rounded border px-2 py-1.5 ${
                      isAdded
                        ? "border-dashed border-apricot-deep bg-apricot-wash shadow-[2px_2px_0_rgb(var(--ink-rgb)/0.14)]"
                        : ev.kind === "work"
                          ? "border-dashed border-apricot-deep bg-paper"
                          : "border-ink/40 bg-paper"
                    }`}
                  >
                    <div className="flex items-center justify-between gap-1 font-mono text-xs text-ink/80">
                      <span>{timeText}</span>
                      {isAdded ? (
                        <span className="rounded border border-ink/50 bg-paper px-1 font-semibold text-ink">
                          Added
                        </span>
                      ) : null}
                    </div>
                    <div className="truncate font-mono text-xs font-semibold text-ink">
                      {ev.title}
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

export function WeekCompareSection({ preview }: { preview: SampledPatchPreviewResponse }) {
  const [percent, setPercent] = useState(60);
  const [dragging, setDragging] = useState(false);
  const trackRef = useRef<HTMLDivElement | null>(null);

  const addedIds = useMemo(() => new Set(preview.diff.addedEventIds), [preview.diff.addedEventIds]);
  const addedEvents = useMemo(
    () => preview.after.events.filter((ev) => addedIds.has(ev.id)),
    [preview.after.events, addedIds]
  );
  const movedIds = useMemo(() => new Set(preview.diff.movedEventIds), [preview.diff.movedEventIds]);
  const movedEvents = useMemo(
    () => preview.after.events.filter((ev) => movedIds.has(ev.id)),
    [preview.after.events, movedIds]
  );

  const clampPct = (next: number) => Math.max(0, Math.min(100, Math.round(next)));

  const updateFromClientX = (clientX: number) => {
    const el = trackRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const ratio = ((clientX - rect.left) / Math.max(1, rect.width)) * 100;
    setPercent(clampPct(ratio));
  };

  const handleSliderKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    switch (e.key) {
      case "ArrowRight":
      case "ArrowUp":
        e.preventDefault();
        setPercent((prev) => clampPct(prev + 5));
        break;
      case "ArrowLeft":
      case "ArrowDown":
        e.preventDefault();
        setPercent((prev) => clampPct(prev - 5));
        break;
      case "PageUp":
        e.preventDefault();
        setPercent((prev) => clampPct(prev + 20));
        break;
      case "PageDown":
        e.preventDefault();
        setPercent((prev) => clampPct(prev - 20));
        break;
      case "Home":
        e.preventDefault();
        setPercent(0);
        break;
      case "End":
        e.preventDefault();
        setPercent(100);
        break;
      default:
        break;
    }
  };

  return (
    <section
      id="compare-week"
      aria-label="Before and after sample week comparison"
      className="relative z-10 mx-auto max-w-6xl scroll-mt-24 px-6 pb-6 pt-3 md:px-10"
    >
      <div className="rounded-2xl border-2 border-ink bg-paper p-5 shadow-print md:p-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <span className="font-mono text-xs font-semibold text-apricot-deep">
              Before and after the first fix
            </span>
            <h2 className="mt-1.5 font-serif text-3xl leading-[1.08] tracking-tight text-ink md:text-4xl">
              Slide between the raw week and one verified change set.
            </h2>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <CareLabel tone="apricot">SAMPLE WEEK</CareLabel>
            <div role="group" aria-label="Compare presets" className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => setPercent(0)}
                aria-pressed={percent === 0}
                className={`inline-flex min-h-[44px] items-center rounded-lg border-2 border-ink px-3.5 py-1.5 font-mono text-xs font-semibold transition-colors motion-reduce:transition-none ${
                  percent === 0
                    ? "bg-apricot text-ink shadow-print"
                    : "bg-cotton text-ink hover:bg-apricot-wash"
                }`}
              >
                Before
              </button>
              <button
                type="button"
                onClick={() => setPercent(100)}
                aria-pressed={percent === 100}
                className={`inline-flex min-h-[44px] items-center rounded-lg border-2 border-ink px-3.5 py-1.5 font-mono text-xs font-semibold transition-colors motion-reduce:transition-none ${
                  percent === 100
                    ? "bg-apricot text-ink shadow-print"
                    : "bg-cotton text-ink hover:bg-apricot-wash"
                }`}
              >
                After
              </button>
            </div>
          </div>
        </div>

        {/* Interactive Before / After Compare Frame (grid overlap keeps exact max height of both layers) */}
        <div
          ref={trackRef}
          data-testid="week-compare-track"
          onPointerDown={(e) => {
            setDragging(true);
            e.currentTarget.setPointerCapture(e.pointerId);
            updateFromClientX(e.clientX);
          }}
          onPointerMove={(e) => {
            if (dragging) updateFromClientX(e.clientX);
          }}
          onPointerUp={() => setDragging(false)}
          onPointerCancel={() => setDragging(false)}
          className="relative mt-5 grid select-none overflow-hidden rounded-xl border-2 border-ink bg-paper touch-none cursor-ew-resize"
        >
          {/* Base Before layer */}
          <div className="col-start-1 row-start-1">
            <CompareWeekGrid
              days={preview.before.days}
              events={preview.before.events}
              addedIds={addedIds}
              score={preview.before.score}
              violationCount={preview.before.violations.length}
              variant="before"
            />
          </div>

          {/* Overlaid After layer clipped cleanly from left edge */}
          <div
            data-testid="week-compare-after-layer"
            aria-hidden="true"
            className="pointer-events-none col-start-1 row-start-1 motion-reduce:transition-none"
            style={{ clipPath: `inset(0 ${100 - percent}% 0 0)` }}
          >
            <CompareWeekGrid
              days={preview.after.days}
              events={preview.after.events}
              addedIds={addedIds}
              score={preview.after.score}
              violationCount={preview.after.violations.length}
              variant="after"
            />
          </div>

          {/* Vertical divider line + keyboard-operable ARIA slider handle */}
          <div
            aria-hidden="true"
            className="pointer-events-none absolute inset-y-0 z-10 w-0.5 bg-ink"
            style={{ left: `${percent}%` }}
          />
          <div
            role="slider"
            tabIndex={0}
            aria-label="Compare sample week before and after the first fix"
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={percent}
            aria-valuetext={`Showing ${percent} percent of the mended week`}
            onKeyDown={handleSliderKeyDown}
            className="absolute top-1/2 z-20 flex h-11 w-11 -translate-x-1/2 -translate-y-1/2 cursor-ew-resize items-center justify-center rounded-full border-2 border-ink bg-apricot font-mono text-xs font-semibold text-ink shadow-print focus:outline-none focus:ring-2 focus:ring-apricot-deep focus:ring-offset-2"
            style={{ left: `${percent}%` }}
          >
            <span aria-hidden="true">&lt;&gt;</span>
          </div>
        </div>

        {/* Accessible text summary below so nothing depends on the visual comparison */}
        <section
          aria-label="Changes in the first sample fix"
          className="mt-5 grid grid-cols-1 gap-4 rounded-xl border-2 border-ink/25 bg-cotton p-4 md:grid-cols-2"
        >
          <div>
            <div className="font-mono text-xs font-semibold uppercase tracking-[0.06em] text-ink">
              Added ({addedEvents.length})
            </div>
            <ul className="mt-2 space-y-1.5 text-[15px] text-ink">
              {addedEvents.map((ev) => (
                <li key={ev.id}>
                  <span className="font-medium">{ev.title}</span> — {formatEventDayAndWindow(ev)}
                </li>
              ))}
            </ul>
          </div>

          <div>
            <div className="font-mono text-xs font-semibold uppercase tracking-[0.06em] text-ink">
              Moved ({movedEvents.length})
            </div>
            <ul className="mt-2 space-y-1.5 text-[15px] text-ink">
              {movedEvents.length > 0 ? (
                movedEvents.map((ev) => (
                  <li key={ev.id}>
                    <span className="font-medium">{ev.title}</span> — {formatEventDayAndWindow(ev)}
                  </li>
                ))
              ) : (
                <li>
                  No existing meetings moved by this fix (sample week health rises from{" "}
                  {preview.before.score} to {preview.after.score}).
                </li>
              )}
            </ul>
          </div>
        </section>
      </div>
    </section>
  );
}
