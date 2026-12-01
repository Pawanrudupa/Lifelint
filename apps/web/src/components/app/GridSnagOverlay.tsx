"use client";

import React from "react";
import cn from "clsx";
import { SnagKnotGraphic } from "@/components/SnagPin";
import type { DayColumnLayout } from "@/lib/loom-layout";
import { formatSnagLabels, type AnchoredEventTarget, type PlacedSnag } from "@/lib/snags";

interface GridSnagOverlayProps {
  day: DayColumnLayout;
  dayIndex: number;
  daySnags: readonly PlacedSnag[];
  totalSnagCount: number;
  selectedViolationId: string | null;
  onSelectViolation: (violationId: string | null) => void;
}

function buildThreadPoints(
  pinX: number,
  pinY: number,
  target: AnchoredEventTarget
): Array<[number, number]> {
  const rightEdge = target.leftPct + target.widthPct;
  // For left-lane overlapping cards (0..50%), thread along the seam between lanes.
  if (target.leftPct === 0 && rightEdge <= 92) {
    return [
      [pinX, pinY],
      [rightEdge, target.topPct],
    ];
  }
  // For right-lane cards adjacent to a left pin (e.g. e05 next to e04 at x=50%), connect to left border.
  if (target.leftPct >= pinX - 4 && target.leftPct > 0) {
    return [
      [pinX, pinY],
      [target.leftPct, target.topPct],
    ];
  }
  // Otherwise route along the outer right margin so threads never cross event title text.
  const edgeX = Math.min(98.5, rightEdge - 1.5);
  return [
    [pinX, pinY],
    [edgeX, pinY],
    [edgeX, target.topPct],
  ];
}

function pointsToSvgPath(points: Array<[number, number]>): string {
  return points
    .map(([x, y], index) => `${index === 0 ? "M" : "L"} ${x.toFixed(2)} ${y.toFixed(2)}`)
    .join(" ");
}

export function GridSnagOverlay({
  day,
  dayIndex,
  daySnags,
  totalSnagCount,
  selectedViolationId,
  onSelectViolation,
}: GridSnagOverlayProps) {
  if (daySnags.length === 0) return null;

  return (
    <div className="pointer-events-none relative h-full w-full">
      {/* Dashed crimson threads linking each pin to its related event edges */}
      <svg
        aria-hidden="true"
        viewBox="0 0 100 100"
        preserveAspectRatio="none"
        className="pointer-events-none absolute inset-0 h-full w-full overflow-visible"
      >
        {daySnags.map((snag) => {
          if (snag.anchor.status !== "anchored" || snag.xPct === null || snag.topPct === null) {
            return null;
          }
          if (snag.anchor.source !== "event") return null;

          const isSelected = selectedViolationId === snag.violation.id;
          const strokeWidth =
            snag.violation.severity === "high" ? 2 : snag.violation.severity === "medium" ? 1.5 : 1;

          return snag.anchor.eventTargets
            .filter((target) => target.dayKey === day.dayKey)
            .map((target, idx) => {
              const pts = buildThreadPoints(snag.xPct!, snag.topPct!, target);
              return (
                <path
                  key={`${snag.violation.id}-${target.eventId}-${idx}`}
                  d={pointsToSvgPath(pts)}
                  fill="none"
                  stroke="var(--snag)"
                  strokeWidth={isSelected ? strokeWidth + 0.75 : strokeWidth}
                  strokeDasharray="4 3"
                  strokeOpacity={isSelected ? 1 : 0.85}
                  vectorEffect="non-scaling-stroke"
                />
              );
            });
        })}
      </svg>

      {/* Interactive SnagPin buttons */}
      {daySnags.map((snag) => {
        if (snag.anchor.status !== "anchored" || snag.xPct === null || snag.topPct === null) {
          return null;
        }
        const isSelected = selectedViolationId === snag.violation.id;
        const labels = formatSnagLabels(snag, totalSnagCount);
        const clampedEdge = snag.anchor.clampedEdge;
        const perchAboveEdge = snag.anchor.source === "event" && !clampedEdge && snag.topPct >= 4;

        const transformValue =
          clampedEdge === "top"
            ? "translate(-50%, 2px)"
            : clampedEdge === "bottom"
              ? "translate(-50%, calc(-100% - 2px))"
              : perchAboveEdge
                ? "translate(-50%, calc(-100% - 2px))"
                : snag.anchor.source === "event"
                  ? "translate(-50%, 4px)"
                  : "translate(-50%, -50%)";

        return (
          <div
            key={snag.violation.id}
            data-snag-slot={snag.violation.id}
            data-clamped-edge={clampedEdge ?? undefined}
            className="group pointer-events-none absolute z-30 hover:z-40 focus-within:z-40"
            style={{
              left: `${snag.xPct}%`,
              top: `${snag.topPct}%`,
              transform: transformValue,
            }}
          >
            <button
              type="button"
              data-snag-pin={snag.violation.id}
              aria-label={labels.pinAriaLabel}
              aria-pressed={isSelected}
              onClick={() => onSelectViolation(snag.violation.id)}
              onKeyDown={(e) => {
                if (e.key === "Escape" && selectedViolationId) {
                  e.preventDefault();
                  onSelectViolation(null);
                }
              }}
              className={cn(
                "snag-appear pointer-events-auto inline-flex cursor-pointer items-center gap-1 rounded-full border-2 border-ink bg-paper px-1.5 py-0.5 shadow-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-apricot-deep focus-visible:ring-offset-1 focus-visible:ring-offset-paper",
                isSelected &&
                  "ring-2 ring-apricot-deep ring-offset-1 ring-offset-paper shadow-print"
              )}
            >
              <SnagKnotGraphic className="h-3.5 w-3.5 shrink-0" />
              <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-snag px-1 font-mono text-xs font-bold leading-none text-paper">
                {snag.number}
              </span>
            </button>

            <div
              aria-hidden="true"
              className={cn(
                "pointer-events-none absolute hidden w-max max-w-[230px] rounded-md border-2 border-ink bg-paper px-2 py-1 font-mono text-xs leading-snug text-ink shadow-print group-hover:block group-has-[:focus-visible]:block",
                dayIndex === 0 ? "left-0" : dayIndex >= 5 ? "right-0" : "left-1/2 -translate-x-1/2",
                snag.topPct >= 14 ? "bottom-full mb-1.5" : "top-full mt-1.5"
              )}
            >
              {labels.pinHoverLabel}
            </div>
          </div>
        );
      })}
    </div>
  );
}
