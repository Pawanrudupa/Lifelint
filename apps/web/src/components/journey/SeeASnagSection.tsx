"use client";

import React, { useId, useMemo, useState } from "react";
import { CareLabel } from "@/components/CareLabel";
import { SnagKnotMark } from "@/components/RisoIllustrations";
import { Button } from "@/components/ui/Button";
import {
  SAMPLE_WEEK_DAYS,
  SNAG_DEMO_EXAMPLES,
  SNAG_DEMO_LABEL,
  SNAG_DEMO_MAX_CHARS,
  analyzeSnagText,
} from "@/lib/snag-demo";

export function SeeASnagSection() {
  const inputId = useId();
  const [text, setText] = useState<string>(SNAG_DEMO_EXAMPLES[0]);
  const [timeSetAside, setTimeSetAside] = useState(false);

  const analysis = useMemo(() => analyzeSnagText(text), [text]);
  const resolved = analysis.found && timeSetAside && analysis.suggestedSlot !== null;

  const handleChangeText = (next: string) => {
    setText(next.slice(0, SNAG_DEMO_MAX_CHARS));
    setTimeSetAside(false);
  };

  const handlePickChip = (example: string) => {
    setText(example);
    setTimeSetAside(false);
  };

  // Coordinates for the mini-week SVG thread (8 columns centered at 40..600 across 640px width).
  const dayCenterX = (index: number) => 40 + index * 80;
  const targetX = analysis.dueDayIndex !== null ? dayCenterX(analysis.dueDayIndex) : dayCenterX(4);
  const slotX =
    analysis.suggestedSlot !== null ? dayCenterX(analysis.suggestedSlot.dayIndex) : targetX - 80;

  return (
    <section
      id="see-a-snag"
      aria-label="See a snag interactive illustration"
      className="relative z-10 mx-auto max-w-6xl scroll-mt-24 px-6 py-6 md:px-10"
    >
      <div className="rounded-2xl border-2 border-ink bg-paper p-5 shadow-print md:p-8">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="max-w-2xl">
            <span className="font-mono text-xs font-semibold text-apricot-deep">
              Try a line of text
            </span>
            <h2 className="mt-1.5 font-serif text-3xl leading-[1.08] tracking-tight text-ink md:text-4xl">
              Type a promise. Watch a snag appear.
            </h2>
          </div>
          <CareLabel tone="apricot">{SNAG_DEMO_LABEL}</CareLabel>
        </div>

        <div className="mt-6 grid grid-cols-1 gap-6 lg:grid-cols-12 lg:items-start">
          {/* Input + 4 example chips */}
          <div className="space-y-4 lg:col-span-5">
            <div>
              <div className="flex items-baseline justify-between gap-2">
                <label htmlFor={inputId} className="text-[15px] font-semibold text-ink">
                  Type a promise
                </label>
                <span className="font-mono text-xs text-ink/75 tabular-nums">
                  {text.length} / {SNAG_DEMO_MAX_CHARS}
                </span>
              </div>
              <input
                id={inputId}
                type="text"
                maxLength={SNAG_DEMO_MAX_CHARS}
                value={text}
                onChange={(e) => handleChangeText(e.target.value)}
                placeholder="I'll send the deck by Friday"
                className="mt-2 min-h-[44px] w-full rounded-lg border-2 border-ink bg-cotton px-3.5 py-2 text-[15px] text-ink placeholder:text-ink/55 focus:bg-paper focus:outline-none focus:ring-2 focus:ring-apricot-deep"
              />
            </div>

            <div>
              <div className="font-mono text-xs font-semibold uppercase tracking-[0.06em] text-ink/80">
                Sample lines
              </div>
              <div role="group" aria-label="Example promises" className="mt-2 flex flex-wrap gap-2">
                {SNAG_DEMO_EXAMPLES.map((example) => {
                  const selected = text.trim() === example;
                  return (
                    <button
                      key={example}
                      type="button"
                      onClick={() => handlePickChip(example)}
                      aria-pressed={selected}
                      className={`inline-flex min-h-[44px] items-center rounded-full border-2 px-3.5 py-1.5 text-left text-[15px] font-medium transition-colors motion-reduce:transition-none ${
                        selected
                          ? "border-ink bg-apricot text-ink shadow-print"
                          : "border-ink/40 bg-cotton text-ink hover:border-ink hover:bg-apricot-wash"
                      }`}
                    >
                      {example}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Mini-week thread + due marker + crimson/healed pin */}
          <div className="rounded-xl border-2 border-ink bg-cotton p-4 sm:p-5 lg:col-span-7">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ink/20 pb-3">
              <span className="font-mono text-xs font-semibold text-ink">
                SAMPLE WEEK · TUE 1 DEC START
              </span>
              {analysis.found && analysis.effortLabel ? (
                <span className="font-mono text-xs font-semibold text-apricot-deep">
                  Estimated effort: {analysis.effortLabel}
                </span>
              ) : (
                <span className="font-mono text-xs text-ink/75">Fixed rule check</span>
              )}
            </div>

            {/* Mini-week column headers + SVG thread */}
            <div className="mt-4">
              <div className="grid grid-cols-8 gap-1 text-center">
                {SAMPLE_WEEK_DAYS.map((day) => {
                  const isDueDay = analysis.found && analysis.dueDayIndex === day.index;
                  const isSlotDay = resolved && analysis.suggestedSlot?.dayIndex === day.index;
                  return (
                    <div
                      key={day.dayKey}
                      className={`rounded border px-1 py-1.5 font-mono text-xs ${
                        isDueDay
                          ? "border-snag bg-paper font-semibold text-ink"
                          : isSlotDay
                            ? "border-healed bg-apricot-wash font-semibold text-ink"
                            : day.isToday
                              ? "border-ink/60 bg-paper text-ink"
                              : "border-ink/20 bg-paper/75 text-ink/80"
                      }`}
                    >
                      <div>{day.shortLabel}</div>
                      <div className="tabular-nums">{day.dayNumber}</div>
                    </div>
                  );
                })}
              </div>

              <svg viewBox="0 0 640 84" className="mt-2 h-20 w-full" fill="none" aria-hidden="true">
                {/* Base rule line */}
                <line x1="20" y1="54" x2="620" y2="54" stroke="var(--thread)" strokeWidth="2" />
                {analysis.found ? (
                  <>
                    {/* Thread from today (Tue 1 Dec, col 1) to due day marker */}
                    <path
                      d={`M ${dayCenterX(1)} 54 Q ${(dayCenterX(1) + targetX) / 2} 14 ${targetX} 54`}
                      stroke={resolved ? "var(--healed)" : "var(--apricot-deep)"}
                      strokeWidth="3"
                      strokeLinecap="round"
                    />
                    {/* Start knot on Tue 1 Dec */}
                    <circle
                      cx={dayCenterX(1)}
                      cy="54"
                      r="5"
                      fill="var(--paper)"
                      stroke="var(--ink)"
                      strokeWidth="2"
                    />
                    {/* Scheduled work block dot when resolved */}
                    {resolved ? (
                      <rect
                        x={slotX - 24}
                        y="40"
                        width="48"
                        height="26"
                        rx="4"
                        fill="var(--apricot-wash)"
                        stroke="var(--apricot-deep)"
                        strokeWidth="2"
                        strokeDasharray="4 2"
                      />
                    ) : null}
                    {/* Due marker pin */}
                    <circle
                      cx={targetX}
                      cy="54"
                      r="6.5"
                      fill={resolved ? "var(--healed)" : "var(--snag)"}
                      stroke="var(--ink)"
                      strokeWidth="2"
                    />
                  </>
                ) : null}
              </svg>
            </div>

            {/* Outcome panel: crimson snag, resolved block, or neutral fallback */}
            <div className="mt-2" aria-live="polite">
              {!analysis.found ? (
                <div className="rounded-lg border-2 border-ink/35 bg-paper px-4 py-3 text-[15px] text-ink">
                  {analysis.snagSentence}
                </div>
              ) : resolved && analysis.suggestedSlot ? (
                <div
                  data-snag-status="resolved"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border-2 border-healed bg-paper px-4 py-3 shadow-print"
                >
                  <div className="space-y-1">
                    <div className="inline-flex items-center gap-2 font-mono text-xs font-semibold text-healed">
                      <span
                        className="h-2.5 w-2.5 rounded-full border border-ink bg-healed"
                        aria-hidden="true"
                      />
                      <span>RESOLVED · SLOT PLACED</span>
                    </div>
                    <p className="text-[15px] font-medium text-ink">
                      {analysis.resolvedSentence} ({analysis.suggestedSlot.blockTitle})
                    </p>
                  </div>
                  <Button tone="paper" size="sm" onClick={() => setTimeSetAside(false)}>
                    Undo block
                  </Button>
                </div>
              ) : (
                <div
                  data-snag-status="snag"
                  className="flex flex-wrap items-center justify-between gap-3 rounded-lg border-2 border-snag bg-paper px-4 py-3 shadow-print"
                >
                  <div className="space-y-1">
                    <div className="inline-flex items-center gap-2 font-mono text-xs font-semibold text-snag">
                      <SnagKnotMark className="h-3.5 w-3.5 shrink-0" />
                      <span>SNAG · MISSING TIME BLOCK</span>
                    </div>
                    <p className="text-[15px] font-medium text-ink">{analysis.snagSentence}</p>
                    {analysis.promisePhrase ? (
                      <div className="font-mono text-xs text-ink/80">
                        Promise: {analysis.promisePhrase}
                      </div>
                    ) : null}
                  </div>
                  <Button tone="primary" size="sm" onClick={() => setTimeSetAside(true)}>
                    Set time aside
                  </Button>
                </div>
              )}
            </div>
          </div>
        </div>
      </div>
    </section>
  );
}
