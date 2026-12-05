"use client";

import React, { useMemo, useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import type { CalEvent, ChangeSet } from "@contracts/types";
import { SnagKnotMark } from "@/components/RisoIllustrations";
import { Button } from "@/components/ui/Button";
import type { SampledPatchPreviewResponse } from "@/lib/api";
import { buildWeekLayout, DISPLAY_TZ, formatTimeHHMM, getZonedParts } from "@/lib/loom-layout";
import { formatFixNumberList, formatZonedWindow, orderPatchesInPlanOrder } from "@/lib/patch-text";

function formatEventWindow(startIso: string, endIso: string): string {
  const startMs = Date.parse(startIso);
  const endMs = Date.parse(endIso);
  if (Number.isNaN(startMs)) return startIso;
  const startParts = getZonedParts(startMs, DISPLAY_TZ);
  const startTime = formatTimeHHMM(startMs, DISPLAY_TZ);
  if (Number.isNaN(endMs) || endMs === startMs) {
    return `${startParts.weekdayShort} ${startParts.day} ${startParts.monthShort}, ${startTime}`;
  }
  return formatZonedWindow(startMs, endMs, DISPLAY_TZ);
}

interface PatchWeekPreviewProps {
  patch: ChangeSet;
  patches: readonly ChangeSet[];
  preview: SampledPatchPreviewResponse | null;
  isEdited?: boolean;
  loading: boolean;
  error: string | null;
  onRetry: () => void;
}

export function PatchWeekPreview({
  patch,
  patches,
  preview,
  isEdited = false,
  loading,
  error,
  onRetry,
}: PatchWeekPreviewProps) {
  const [viewMode, setViewMode] = useState<"before" | "after">("after");

  const priorPlanFixes = useMemo(() => {
    if (isEdited || !preview || preview.priorProposedPatchIds.length === 0) return [];
    const orderedPlan = orderPatchesInPlanOrder(
      patches.filter(
        (candidate) =>
          candidate.graphVersion === preview.graphVersion && candidate.status === "proposed"
      )
    );
    const byId = new Map<string, { position: number; title: string }>();
    orderedPlan.forEach((candidate, idx) => {
      byId.set(candidate.id, { position: idx + 1, title: candidate.title });
    });

    return preview.priorProposedPatchIds.map((id, fallbackIdx) => {
      const matched = byId.get(id);
      return {
        id,
        position: matched?.position ?? fallbackIdx + 1,
        title: matched?.title ?? `Earlier fix ${fallbackIdx + 1}`,
      };
    });
  }, [isEdited, patches, preview]);

  const priorListText = useMemo(
    () => formatFixNumberList(priorPlanFixes.map((item) => item.position)),
    [priorPlanFixes]
  );

  const changeItems = useMemo(() => {
    if (!preview) return [];
    const beforeById = new Map<string, CalEvent>(preview.before.events.map((ev) => [ev.id, ev]));
    const afterById = new Map<string, CalEvent>(preview.after.events.map((ev) => [ev.id, ev]));

    const items: Array<{
      key: string;
      badge: "Added" | "Moved" | "Removed" | "Draft";
      title: string;
      detail: string;
    }> = [];

    for (const id of preview.diff.addedEventIds) {
      const ev = afterById.get(id);
      if (ev) {
        items.push({
          key: `add-${id}`,
          badge: "Added",
          title: ev.title,
          detail: formatEventWindow(ev.start, ev.end),
        });
      }
    }

    for (const id of preview.diff.movedEventIds) {
      const oldEv = beforeById.get(id);
      const newEv = afterById.get(id);
      if (newEv && oldEv) {
        items.push({
          key: `move-${id}`,
          badge: "Moved",
          title: newEv.title,
          detail: `From ${formatEventWindow(oldEv.start, oldEv.end)} to ${formatEventWindow(newEv.start, newEv.end)}`,
        });
      } else if (newEv) {
        items.push({
          key: `move-${id}`,
          badge: "Moved",
          title: newEv.title,
          detail: formatEventWindow(newEv.start, newEv.end),
        });
      }
    }

    for (const id of preview.diff.removedEventIds) {
      const oldEv = beforeById.get(id);
      if (oldEv) {
        items.push({
          key: `remove-${id}`,
          badge: "Removed",
          title: oldEv.title,
          detail: formatEventWindow(oldEv.start, oldEv.end),
        });
      }
    }

    if (preview.diff.draftCountAdded > 0) {
      const count = preview.diff.draftCountAdded;
      items.push({
        key: "drafts-added",
        badge: "Draft",
        title: `${count} email ${count === 1 ? "draft" : "drafts"} saved (nothing is sent)`,
        detail: "Ready for your review before scheduling any send.",
      });
    }

    return items;
  }, [preview]);

  const isMerged = patch.status === "merged";
  const effectiveViewMode = isMerged ? "after" : viewMode;
  const activeState = preview
    ? effectiveViewMode === "before"
      ? preview.before
      : preview.after
    : null;

  const miniWeekLayout = useMemo(() => {
    if (!preview || !activeState) return null;
    return buildWeekLayout({
      now: preview.now,
      days: activeState.days,
      events: activeState.events,
    });
  }, [activeState, preview]);

  if (patch.status !== "proposed" && !isMerged) {
    const statusMessage =
      patch.status === "superseded"
        ? "This fix was replaced by a new plan. Return to Week Loom or open the latest fix."
        : patch.status === "merging"
          ? "Merging this fix into your week now."
          : patch.status === "reverted"
            ? "This fix was undone with the seam ripper."
            : "This fix could not be merged; nothing was changed.";
    return (
      <section
        aria-labelledby="week-preview-heading"
        data-testid="patch-week-preview"
        className="rounded-xl border-2 border-ink bg-paper p-5 shadow-print"
      >
        <h2
          id="week-preview-heading"
          className="font-serif text-xl leading-snug text-ink sm:text-2xl"
        >
          Week preview
        </h2>
        <p className="mt-2 text-[15px] text-ink/85">{statusMessage}</p>
      </section>
    );
  }

  if (isMerged && (!preview || !activeState || !miniWeekLayout)) {
    return (
      <section
        aria-labelledby="week-preview-heading"
        data-testid="patch-week-preview"
        className="rounded-xl border-2 border-ink bg-paper p-5 shadow-print"
      >
        <h2
          id="week-preview-heading"
          className="font-serif text-xl leading-snug text-ink sm:text-2xl"
        >
          Week preview
        </h2>
        <p data-testid="merged-preview-summary" className="mt-2 text-[15px] font-medium text-ink">
          This fix was merged.
        </p>
        <div className="mt-3">
          <Link
            href="/app"
            data-testid="merged-preview-loom-link"
            className="stitched-link text-[15px] font-semibold"
          >
            View your updated week on Week Loom
          </Link>
        </div>
      </section>
    );
  }

  if (loading && !preview) {
    return (
      <section
        aria-labelledby="week-preview-heading"
        aria-busy="true"
        data-testid="patch-preview-loading"
        className="rounded-xl border-2 border-ink bg-paper p-5 shadow-print"
      >
        <h2
          id="week-preview-heading"
          className="font-serif text-xl leading-snug text-ink sm:text-2xl"
        >
          Week preview
        </h2>
        <p className="mt-2 text-[15px] text-ink/80">
          Testing this change on a copy of your week...
        </p>
        <div className="mt-3 space-y-2" aria-hidden="true">
          <div className="h-8 w-full rounded bg-cotton" />
          <div className="h-28 w-full rounded bg-cotton" />
        </div>
      </section>
    );
  }

  if (error && !preview) {
    return (
      <section
        aria-labelledby="week-preview-heading"
        data-testid="patch-preview-error"
        className="rounded-xl border-2 border-snag bg-paper p-5 shadow-print"
      >
        <div className="inline-flex items-center gap-2 font-mono text-xs font-semibold text-snag">
          <SnagKnotMark className="h-3.5 w-3.5 shrink-0" />
          <span>Preview unavailable</span>
        </div>
        <h2
          id="week-preview-heading"
          className="mt-1 font-serif text-xl leading-snug text-ink sm:text-2xl"
        >
          Week preview
        </h2>
        <p className="mt-2 text-[15px] text-ink/85">{error}</p>
        <div className="mt-3">
          <Button type="button" tone="paper" size="sm" onClick={onRetry}>
            Try again
          </Button>
        </div>
      </section>
    );
  }

  if (!preview || !activeState || !miniWeekLayout) {
    return null;
  }

  const addedSet = new Set(preview.diff.addedEventIds);
  const movedSet = new Set(preview.diff.movedEventIds);
  const removedSet = new Set(preview.diff.removedEventIds);
  const snagCount = activeState.violations.length;

  return (
    <section
      aria-labelledby="week-preview-heading"
      data-testid="patch-week-preview"
      className="rounded-xl border-2 border-ink bg-paper p-5 shadow-print"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2
          id="week-preview-heading"
          className="font-serif text-xl leading-snug text-ink sm:text-2xl"
        >
          Week preview
        </h2>
        {isMerged ? (
          <span className="rounded border border-healed/60 bg-cotton px-2.5 py-0.5 font-mono text-xs font-semibold text-healed">
            After
          </span>
        ) : (
          <div
            role="group"
            aria-label="Preview timing"
            className="inline-flex rounded-lg border-2 border-ink bg-cotton p-0.5"
          >
            <button
              type="button"
              data-testid="preview-toggle-before"
              aria-pressed={effectiveViewMode === "before"}
              onClick={() => setViewMode("before")}
              className={clsx(
                "min-h-[36px] cursor-pointer rounded-md px-3 py-1 font-mono text-xs font-semibold transition-colors",
                effectiveViewMode === "before"
                  ? "bg-apricot text-ink"
                  : "text-ink/80 hover:bg-paper hover:text-ink"
              )}
            >
              Before
            </button>
            <button
              type="button"
              data-testid="preview-toggle-after"
              aria-pressed={effectiveViewMode === "after"}
              onClick={() => setViewMode("after")}
              className={clsx(
                "min-h-[36px] cursor-pointer rounded-md px-3 py-1 font-mono text-xs font-semibold transition-colors",
                effectiveViewMode === "after"
                  ? "bg-apricot text-ink"
                  : "text-ink/80 hover:bg-paper hover:text-ink"
              )}
            >
              After
            </button>
          </div>
        )}
      </div>

      {isMerged ? (
        <p data-testid="merged-preview-summary" className="mt-3 text-[15px] font-semibold text-ink">
          This fix was merged.
        </p>
      ) : (
        <p data-testid="preview-score-headline" className="mt-3 text-[15px] font-semibold text-ink">
          On your current week, this fix alone: score {preview.before.score} to{" "}
          {preview.after.score}.
        </p>
      )}

      {!isMerged && priorPlanFixes.length > 0 && priorListText ? (
        <div
          data-testid="preview-plan-assumption"
          className="mt-2.5 rounded-lg border border-ink/25 bg-cotton px-3 py-2.5 text-ink"
        >
          <p className="text-[15px] leading-snug text-ink">
            In the full plan it comes after {priorListText},{" "}
            {priorPlanFixes.length === 1 ? "which is" : "which are"} merged first. Then the score
            goes {patch.verification.scoreBefore} to {patch.verification.scoreAfter}.
          </p>
          <ul
            aria-label="Earlier fixes in plan"
            className="mt-1.5 space-y-1 border-t border-dashed border-thread pt-1.5"
          >
            {priorPlanFixes.map((item) => (
              <li key={item.id} className="text-[15px] text-ink/85">
                Fix {item.position}: {item.title}
              </li>
            ))}
          </ul>
        </div>
      ) : null}

      <div
        role={isMerged ? undefined : "status"}
        aria-live={isMerged ? undefined : "polite"}
        data-testid="preview-view-status"
        className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-ink/25 bg-cotton px-3 py-2"
      >
        <span className="font-mono text-xs font-semibold text-ink">
          {effectiveViewMode === "before" ? "Before this fix" : "After this fix"}
        </span>
        <span className="font-mono text-xs font-medium text-ink">
          Score {activeState.score} · {snagCount} open {snagCount === 1 ? "snag" : "snags"}
        </span>
      </div>

      <div className="mt-4">
        <h3 className="font-serif text-lg text-ink">What changes</h3>
        {changeItems.length === 0 ? (
          <p data-testid="patch-preview-changes" className="mt-1.5 text-[15px] text-ink/85">
            No calendar or draft changes.
          </p>
        ) : (
          <ul
            aria-label="What changes"
            data-testid="patch-preview-changes"
            className="mt-2 space-y-2"
          >
            {changeItems.map((item) => {
              const badgeTone =
                item.badge === "Added"
                  ? "border-healed/55 bg-paper text-healed"
                  : item.badge === "Moved"
                    ? "border-ink/45 bg-apricot-wash text-ink"
                    : item.badge === "Removed"
                      ? "border-snag bg-paper text-snag"
                      : "border-ink/30 bg-cotton text-ink";
              return (
                <li
                  key={item.key}
                  className="rounded-lg border border-ink/25 bg-cotton p-2.5 text-[15px] text-ink"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span
                      className={clsx(
                        "rounded border px-2 py-0.5 font-mono text-xs font-semibold",
                        badgeTone
                      )}
                    >
                      {item.badge}
                    </span>
                    <span className="font-semibold text-ink">{item.title}</span>
                  </div>
                  <p className="mt-1 text-[15px] text-ink/85">{item.detail}</p>
                </li>
              );
            })}
          </ul>
        )}
      </div>

      <div className="mt-4 border-t border-dashed border-thread pt-4">
        <h3 className="font-serif text-lg text-ink">Projected week</h3>
        <ul aria-label="Projected week" data-testid="preview-mini-week" className="mt-2 space-y-2">
          {miniWeekLayout.days.map((day) => {
            const events = day.allEvents;
            return (
              <li
                key={day.dayKey}
                data-preview-day={day.dayKey}
                className="rounded-lg border border-ink/25 bg-cotton px-3 py-2 text-[15px]"
              >
                <div className="flex flex-wrap items-baseline justify-between gap-2">
                  <span className="font-mono text-xs font-semibold text-ink">
                    {day.weekdayShort} {day.dateLabel}
                  </span>
                  <span className="font-mono text-xs text-ink/75">
                    {events.length === 0
                      ? "Free"
                      : `${events.length} ${events.length === 1 ? "item" : "items"}`}
                  </span>
                </div>

                {events.length > 0 ? (
                  <ul
                    aria-label={`${day.weekdayLong} ${day.dateLabel} events`}
                    className="mt-1.5 space-y-1.5"
                  >
                    {events.map((slice) => {
                      const ev = slice.event;
                      const tag =
                        effectiveViewMode === "after" && addedSet.has(ev.id)
                          ? "Added"
                          : movedSet.has(ev.id)
                            ? effectiveViewMode === "after"
                              ? "Moved"
                              : "Moves"
                            : effectiveViewMode === "before" && removedSet.has(ev.id)
                              ? "Removed"
                              : null;

                      return (
                        <li
                          key={slice.sliceId}
                          data-preview-event={ev.id}
                          className={clsx(
                            "rounded border px-2.5 py-1.5 text-[15px]",
                            tag === "Added"
                              ? "border-2 border-dashed border-ink bg-apricot-wash text-ink"
                              : tag === "Moved"
                                ? "border-2 border-apricot-deep bg-apricot-wash text-ink"
                                : tag === "Moves"
                                  ? "border-dashed border-ink/55 bg-paper text-ink"
                                  : tag === "Removed"
                                    ? "border-snag bg-apricot-wash/60 text-snag"
                                    : "border-ink/20 bg-paper text-ink"
                          )}
                        >
                          <div className="flex flex-wrap items-center justify-between gap-1.5">
                            <span className="font-medium">{ev.title}</span>
                            {tag ? (
                              <span className="rounded border border-ink/35 bg-paper px-1.5 py-0.5 font-mono text-xs font-semibold text-ink">
                                {tag}
                              </span>
                            ) : null}
                          </div>
                          <span className="block font-mono text-xs text-ink/80">
                            {slice.timeRangeLabel}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                ) : null}
              </li>
            );
          })}
        </ul>
      </div>
    </section>
  );
}
