"use client";

import React, { useRef, useState } from "react";
import type { ChangeSet, Violation } from "@contracts/types";
import { handDrawnLine } from "@/lib/prng";
import { CareLabel } from "@/components/CareLabel";
import { Hangtag } from "@/components/Hangtag";
import { Patch } from "@/components/Patch";
import {
  ButtonSvg,
  LintRollerSvg,
  NeedleSvg,
  SeamGaugeProp,
  SeamRipperSvg,
  SpoolSvg,
  ThimbleSvg,
} from "@/components/RisoIllustrations";
import { SnagPin } from "@/components/SnagPin";
import { SpoolMeter } from "@/components/SpoolMeter";

function formatShortDue(iso: string | null): string {
  if (!iso) return "No reply yet";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return new Intl.DateTimeFormat("en-IN", {
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Kolkata",
  }).format(d);
}

export function TangleWorkbench({ violations }: { violations: Violation[] }) {
  const promiseExample =
    violations.find((v) => v.invariant === "PROMISE_HAS_SLOT") ?? violations[0];
  const overlapExample =
    violations.find((v) => v.invariant === "NO_OVERLAP") ?? violations[1];

  const knotLineA = handDrawnLine(40, 140, 390, 155, 11, 8, 2.2);
  const knotLineB = handDrawnLine(55, 195, 380, 110, 29, 8, 2.4);

  return (
    <div className="relative flex min-h-[40vh] flex-col justify-between rounded-lg border-2 border-ink bg-paper p-5 shadow-print md:p-7">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Hangtag
          label={promiseExample ? promiseExample.title.split(" — ")[0] : "Promise thread"}
          detail={formatShortDue(promiseExample?.dueAt ?? null)}
        />
        <div data-parallax="12">
          <ThimbleSvg className="h-10 w-10" />
        </div>
      </div>

      {/* Hero Prop (~40% viewport scene): Tangled skein + red snag loops */}
      <div className="relative my-3 flex items-center justify-center">
        <svg viewBox="0 0 430 250" className="h-52 w-full max-w-[460px] md:h-64" fill="none">
          {/* Top-left paper highlight & riso wash */}
          <ellipse cx="215" cy="130" rx="146" ry="74" fill="var(--indigo-wash)" opacity="0.6" />
          <path d={knotLineA} stroke="var(--thread)" strokeWidth="2.5" />
          <path d={knotLineB} stroke="var(--ink)" strokeWidth="2" />
          {/* Continuous indigo strand tangling into a messy loop */}
          <path
            d="M20 128 C95 128, 125 60, 185 78 C245 96, 150 198, 212 195 C276 192, 232 62, 295 85 C345 103, 305 162, 410 142"
            stroke="var(--indigo)"
            strokeWidth="3.5"
            strokeLinecap="round"
          />
          {/* Red tangled snag loop */}
          <path
            d="M170 116 C188 76, 256 76, 250 128 C244 176, 174 172, 186 128 C194 98, 236 112, 224 142"
            stroke="var(--snag)"
            strokeWidth="3.2"
            strokeLinecap="round"
          />
          <circle cx="214" cy="126" r="7" fill="var(--snag)" stroke="var(--ink)" strokeWidth="2" />
          <path
            d="M214 126 L196 98 M214 126 L240 104 M214 126 L228 156"
            stroke="var(--snag)"
            strokeWidth="2"
            strokeLinecap="round"
          />
          {/* Dropped safety pin prop */}
          <path
            d="M320 212 L378 196 C386 194 388 206 380 208 L322 222 C312 224 310 214 320 212 Z"
            fill="var(--paper)"
            stroke="var(--ink)"
            strokeWidth="2"
          />
        </svg>
      </div>

      <div className="flex flex-wrap items-end justify-between gap-3">
        <div className="flex flex-col gap-1.5">
          <SnagPin
            label={
              overlapExample
                ? `${overlapExample.title} (${formatShortDue(overlapExample.dueAt)})`
                : "Two events overlap"
            }
          />
          <SeamGaugeProp className="h-8 w-44" />
        </div>
        <div data-parallax="12">
          <SpoolSvg className="h-14 w-12" fillRatio={0.43} />
        </div>
      </div>
    </div>
  );
}

export function InspectionWorkbench({
  violations,
  progress,
  onProgressChange,
}: {
  violations: Violation[];
  progress: number;
  onProgressChange: (next: number) => void;
}) {
  const swatchRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);

  const uniqueRules = Array.from(new Set(violations.map((v) => v.invariant))).slice(0, 6);
  const pct = Math.max(0, Math.min(1, progress));
  const caughtCount = Math.round(pct * violations.length);

  const updateFromClientX = (clientX: number) => {
    const el = swatchRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const ratio = (clientX - rect.left) / Math.max(1, rect.width);
    onProgressChange(Math.max(0, Math.min(1, ratio)));
  };

  return (
    <div className="relative flex min-h-[40vh] flex-col justify-between rounded-lg border-2 border-ink bg-paper p-5 shadow-print md:p-7">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <CareLabel tone="snag">
          {caughtCount} OF {violations.length} SNAGS SPOTTED
        </CareLabel>
        <button
          type="button"
          onClick={() => onProgressChange(pct > 0.85 ? 0.15 : 1)}
          className="tactile-btn tactile-btn-paper text-sm"
        >
          {pct > 0.85 ? "Reset roller" : "Run the roller"}
        </button>
      </div>

      {/* Hero Interactive Swatch + Draggable Lint Roller (~40vh scene) */}
      <div
        ref={swatchRef}
        onPointerDown={(e) => {
          setDragging(true);
          e.currentTarget.setPointerCapture(e.pointerId);
          updateFromClientX(e.clientX);
        }}
        onPointerMove={(e) => {
          if (dragging) updateFromClientX(e.clientX);
        }}
        onPointerUp={() => setDragging(false)}
        className="relative my-4 cursor-ew-resize select-none overflow-hidden rounded-md border-2 border-ink bg-cotton p-4 touch-pan-y"
        role="group"
        aria-label="Draggable lint roller inspection swatch"
      >
        <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-3">
          {uniqueRules.map((rule, idx) => {
            const threshold = (idx + 1) / Math.max(1, uniqueRules.length);
            const lit = pct >= threshold - 0.1;
            const match = violations.find((v) => v.invariant === rule);
            return (
              <div
                key={rule}
                className={`rounded border-2 px-3 py-2.5 transition-colors duration-200 ${
                  lit
                    ? "border-snag bg-paper shadow-print"
                    : "border-thread bg-paper/60 opacity-75"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] font-semibold text-ink">
                    {rule.replaceAll("_", " ").toLowerCase()}
                  </span>
                  {lit ? <SnagPin /> : <span className="h-2.5 w-2.5 rounded-full bg-thread" />}
                </div>
                <p className="mt-1 line-clamp-2 text-xs text-ink/80">
                  {match?.title ?? "Commitment thread"}
                </p>
              </div>
            );
          })}
        </div>

        {/* Moving Lint Roller prop */}
        <div
          className="pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 transition-[left] duration-150 ease-out"
          style={{ left: `${10 + pct * 80}%` }}
        >
          <LintRollerSvg className="h-28 w-28 drop-shadow-sm md:h-32 md:w-32" />
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-2">
          <ButtonSvg className="h-8 w-8" active={pct > 0.5} />
          <span className="font-mono text-xs text-ink/80">
            Drag the roller across the swatch or press Run the roller
          </span>
        </div>
        <SeamGaugeProp className="h-8 w-40" />
      </div>
    </div>
  );
}

const PATTERN_PIECES = [
  {
    name: "Piece A · Time for promises",
    rule: "Every promise needs a weekday work block before due.",
  },
  {
    name: "Piece B · Deadline runway",
    rule: "Deadlines finish at least 3 hours before cutoff.",
  },
  {
    name: "Piece C · Clear lanes",
    rule: "No two obligations overlap; travel gets real minutes.",
  },
  {
    name: "Piece D · Honest dates",
    rule: "Email reschedules sync with your calendar.",
  },
];

export function PatternWorkbench() {
  return (
    <div className="relative flex min-h-[40vh] flex-col justify-between rounded-lg border-2 border-ink bg-paper p-5 shadow-print md:p-7">
      <div className="flex items-center justify-between">
        <CareLabel tone="indigo">CUTTING LAYOUT · 4 CORE PATTERNS</CareLabel>
        <div data-parallax="12">
          <ThimbleSvg className="h-10 w-10" />
        </div>
      </div>

      {/* Cut-out dressmaking pattern pieces (~40vh scene) */}
      <div className="relative my-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
        {PATTERN_PIECES.map((piece, idx) => (
          <div
            key={piece.name}
            className="relative rounded-md border-2 border-dashed border-ink bg-cotton p-3.5"
            style={{
              transform: `rotate(${idx % 2 === 0 ? -0.8 : 0.9}deg)`,
            }}
          >
            {/* Pattern notch triangles */}
            <span
              className="absolute -top-1.5 left-6 h-3 w-3 rotate-45 border-r-2 border-b-2 border-ink bg-paper"
              aria-hidden="true"
            />
            <div className="font-mono text-[11px] font-semibold text-indigo">{piece.name}</div>
            <p className="mt-1 text-sm font-medium text-ink">{piece.rule}</p>
          </div>
        ))}
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <SeamGaugeProp className="h-8 w-44" />
        <div className="flex items-center gap-2">
          <ButtonSvg className="h-8 w-8" />
          <ButtonSvg className="h-8 w-8" active />
        </div>
      </div>
    </div>
  );
}

export function PatchWorkbench({
  patch,
  attached,
  onAttachChange,
}: {
  patch: ChangeSet;
  attached: boolean;
  onAttachChange: (next: boolean) => void;
}) {
  const [dragOffset, setDragOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragStart = useRef<{ x: number; y: number } | null>(null);
  const firstAction = patch.actions[0];
  const secondAction = patch.actions[1];

  return (
    <div className="relative flex min-h-[40vh] flex-col justify-between rounded-lg border-2 border-ink bg-paper p-5 shadow-print md:p-7">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <CareLabel tone={attached ? "healed" : "turmeric"}>
          {attached
            ? `TESTED ON A COPY OF YOUR WEEK: FIXES ${patch.verification.resolves.length}, CREATES ${patch.verification.introduces.length} NEW PROBLEMS. SCORE ${patch.verification.scoreBefore} TO ${patch.verification.scoreAfter}.`
            : `PATCH ${patch.id.toUpperCase()} READY · SCORE ${patch.verification.scoreBefore} TO ${patch.verification.scoreAfter}`}
        </CareLabel>
        <button
          type="button"
          onClick={() => onAttachChange(!attached)}
          className={`tactile-btn text-sm ${attached ? "tactile-btn-paper" : "tactile-btn-primary"}`}
        >
          {attached ? "Reset patch" : "Attach patch"}
        </button>
      </div>

      {/* Hero Drag-to-Attach Zone (~40vh scene) */}
      <div className="my-4 grid grid-cols-1 items-center gap-4 md:grid-cols-2">
        {/* Draggable Patch */}
        <div
          onPointerDown={(e) => {
            if (attached) return;
            dragStart.current = { x: e.clientX, y: e.clientY };
            e.currentTarget.setPointerCapture(e.pointerId);
          }}
          onPointerMove={(e) => {
            if (!dragStart.current || attached) return;
            const dx = e.clientX - dragStart.current.x;
            const dy = e.clientY - dragStart.current.y;
            setDragOffset({ x: Math.max(-24, Math.min(140, dx)), y: Math.max(-24, Math.min(24, dy)) });
            if (dx > 55) {
              dragStart.current = null;
              setDragOffset({ x: 0, y: 0 });
              onAttachChange(true);
            }
          }}
          onPointerUp={() => {
            dragStart.current = null;
            setDragOffset({ x: 0, y: 0 });
          }}
          style={{
            transform: attached
              ? "translate(0px, 0px) rotate(0deg)"
              : `translate(${dragOffset.x}px, ${dragOffset.y}px) rotate(-1.2deg)`,
          }}
          className={`transition-transform duration-200 ${
            attached ? "opacity-60" : "cursor-grab active:cursor-grabbing"
          }`}
        >
          <Patch variant="turmeric">
            <div className="font-mono text-[11px] uppercase tracking-wider text-ink/80">
              {attached ? "Attached to seam" : "Drag right onto snag"}
            </div>
            <div className="mt-1 font-serif text-lg text-ink">{patch.title}</div>
            <p className="mt-1 text-xs text-ink/85">{patch.summary}</p>
          </Patch>
        </div>

        {/* Target Snag Slot + Unfurled Stitch Plan */}
        <div
          className={`rounded-lg border-2 p-4 transition-colors duration-300 ${
            attached
              ? "border-healed bg-indigo-wash/60 shadow-print"
              : "border-dashed border-snag bg-cotton"
          }`}
        >
          {!attached ? (
            <div className="flex flex-col items-start gap-2 py-4">
              <SnagPin label="Open snag target" />
              <p className="text-sm text-ink/80">
                Drop the turmeric patch here or press Attach patch to preview the stitch plan.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between font-mono text-xs font-semibold text-healed">
                <span>STITCH PLAN VERIFIED</span>
                <span>
                  {patch.verification.scoreBefore} → {patch.verification.scoreAfter}
                </span>
              </div>
              {firstAction ? (
                <div className="rounded border border-ink/40 bg-paper px-3 py-2 text-xs">
                  <div className="font-semibold text-ink">
                    {String(firstAction.args.title ?? firstAction.tool)}
                  </div>
                  <div className="font-mono text-[11px] text-ink/75">{firstAction.rationale}</div>
                </div>
              ) : null}
              {secondAction ? (
                <div className="rounded border border-ink/40 bg-paper px-3 py-2 text-xs">
                  <div className="font-semibold text-ink">
                    {String(secondAction.args.title ?? secondAction.tool)}
                  </div>
                  <div className="font-mono text-[11px] text-ink/75">{secondAction.rationale}</div>
                </div>
              ) : null}
            </div>
          )}
        </div>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-3">
        <SpoolMeter
          score={attached ? patch.verification.scoreAfter : patch.verification.scoreBefore}
        />
        <NeedleSvg className="h-8 w-8" />
      </div>
    </div>
  );
}

export function SealWorkbench({
  patch,
  stitched,
  onStitchChange,
}: {
  patch: ChangeSet;
  stitched: boolean;
  onStitchChange: (next: boolean) => void;
}) {
  const startScore = patch.verification.scoreBefore;
  const endScore = patch.verification.scoreAfter;

  return (
    <div className="relative flex min-h-[40vh] flex-col justify-between rounded-lg border-2 border-ink bg-paper p-5 shadow-print md:p-7">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SpoolMeter score={stitched ? endScore : startScore} />
        <div className="flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => onStitchChange(true)}
            className="tactile-btn tactile-btn-primary text-sm"
            disabled={stitched}
          >
            Stitch patch
          </button>
          <button
            type="button"
            onClick={() => onStitchChange(false)}
            className="tactile-btn tactile-btn-paper text-sm"
            disabled={!stitched}
          >
            Undo with seam ripper
          </button>
        </div>
      </div>

      {/* Hero Stitch & Seam Ripper Workbench (~40vh scene) */}
      <div className="my-4 rounded-md border-2 border-ink bg-cotton p-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <NeedleSvg className="h-11 w-11" />
            <div>
              <div className="font-mono text-xs font-semibold text-ink">
                {stitched ? "Stitched onto your week" : "Unpicked back to start"}
              </div>
              <div className="text-xs text-ink/75">
                {stitched
                  ? "Every step recorded with an instant undo."
                  : "Seam ripper restored every block to where it began."}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <CareLabel tone="turmeric">SETTLE WINDOW: 20 SECONDS</CareLabel>
            <SeamRipperSvg className="h-14 w-14" />
          </div>
        </div>

        {/* Visual seam track */}
        <svg viewBox="0 0 440 76" className="mt-4 h-16 w-full" fill="none">
          <line x1="16" y1="38" x2="424" y2="38" stroke="var(--thread)" strokeWidth="2" />
          {[70, 165, 265, 365].map((cx, idx) => (
            <g key={cx}>
              <circle cx={cx} cy="38" r="5" fill="var(--paper)" stroke="var(--ink)" strokeWidth="1.8" />
              {stitched ? (
                <>
                  <path
                    d={`M ${cx - 18} 38 Q ${cx} 14 ${cx + 18} 38`}
                    stroke="var(--indigo)"
                    strokeWidth="2.8"
                    strokeLinecap="round"
                  />
                  <circle cx={cx} cy="38" r="3.5" fill="var(--healed)" />
                </>
              ) : (
                <path
                  d={`M ${cx - 10} 30 L ${cx + 10} 46 M ${cx + 10} 30 L ${cx - 10} 46`}
                  stroke="var(--snag)"
                  strokeWidth="1.8"
                  opacity={idx < 2 ? 0.9 : 0.4}
                />
              )}
            </g>
          ))}
        </svg>
      </div>

      <div className="flex items-center justify-between gap-3">
        <Hangtag
          label={stitched ? "Merged. You can undo this." : "Undone. Your week is back as it was."}
          detail="Settle timer holds outgoing sends for 20s"
        />
        <div data-parallax="12">
          <SpoolSvg className="h-12 w-10" fillRatio={stitched ? endScore / 100 : startScore / 100} />
        </div>
      </div>
    </div>
  );
}

export function FinishedBowProp() {
  return (
    <svg viewBox="0 0 260 120" className="mx-auto h-28 w-64" fill="none" aria-hidden="true">
      {/* Riso fill */}
      <path
        d="M130 60 C95 20, 40 35, 65 72 C85 95, 118 72, 130 60 Z M130 60 C165 20, 220 35, 195 72 C175 95, 142 72, 130 60 Z"
        fill="var(--turmeric)"
        opacity="0.45"
        transform="translate(3, 3)"
      />
      {/* Bow loops */}
      <path
        d="M128 58 C92 18, 36 32, 62 70 C82 94, 116 70, 128 58 Z"
        fill="var(--indigo-wash)"
        stroke="var(--indigo)"
        strokeWidth="3"
        strokeLinejoin="round"
      />
      <path
        d="M128 58 C164 18, 220 32, 194 70 C174 94, 140 70, 128 58 Z"
        fill="var(--indigo-wash)"
        stroke="var(--indigo)"
        strokeWidth="3"
        strokeLinejoin="round"
      />
      {/* Bow tails */}
      <path
        d="M126 61 L96 106 M130 61 L160 106"
        stroke="var(--indigo)"
        strokeWidth="3"
        strokeLinecap="round"
      />
      {/* Center healed knot */}
      <circle cx="128" cy="59" r="9" fill="var(--healed)" stroke="var(--ink)" strokeWidth="2.2" />
    </svg>
  );
}
