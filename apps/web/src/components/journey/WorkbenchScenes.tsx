"use client";

import React, { useRef, useState } from "react";
import type { ChangeSet, Violation } from "@contracts/types";
import { handDrawnLine } from "@/lib/prng";
import { AtelierPicture } from "./AtelierPicture";
import { CareLabel } from "@/components/CareLabel";
import { Hangtag } from "@/components/Hangtag";
import { LintRoller } from "@/components/LintRoller";
import { Patch } from "@/components/Patch";
import {
  ButtonSvg,
  NeedleSvg,
  SeamGaugeProp,
  SeamRipperSvg,
  SpoolSvg,
  ThimbleSvg,
} from "@/components/RisoIllustrations";
import { SnagPin } from "@/components/SnagPin";
import { SpoolMeter } from "@/components/SpoolMeter";
import { Button } from "@/components/ui/Button";
import { BastingStitchTimeline } from "./BastingStitchTimeline";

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
  const overlapExample = violations.find((v) => v.invariant === "NO_OVERLAP") ?? violations[1];

  const knotLineA = handDrawnLine(40, 125, 390, 140, 11, 8, 2.2);
  const knotLineB = handDrawnLine(55, 175, 380, 95, 29, 8, 2.4);

  return (
    <div className="hover-card-lift relative flex min-h-[40vh] flex-col justify-between rounded-lg border-2 border-ink bg-paper p-5 shadow-print md:p-7">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <Hangtag
          label={promiseExample ? promiseExample.title.split(" — ")[0] : "Promise thread"}
          detail={formatShortDue(promiseExample?.dueAt ?? null)}
        />
        <div data-parallax="12">
          <ThimbleSvg className="h-10 w-10" />
        </div>
      </div>

      {/* Hero Prop: Tangled skein + red snag loops */}
      <div className="relative my-2 flex items-center justify-center">
        <svg viewBox="0 0 430 220" className="h-44 w-full max-w-[460px] md:h-52" fill="none">
          <ellipse cx="215" cy="115" rx="146" ry="68" fill="var(--apricot-wash)" opacity="0.72" />
          <path d={knotLineA} stroke="var(--thread)" strokeWidth="2.5" />
          <path d={knotLineB} stroke="var(--ink)" strokeWidth="2" />
          {/* Continuous persimmon-orange strand tangling into a messy loop */}
          <path
            d="M20 112 C95 112, 125 50, 185 68 C245 86, 150 180, 212 178 C276 175, 232 52, 295 75 C345 92, 305 145, 410 126"
            stroke="var(--apricot-deep)"
            strokeWidth="3.5"
            strokeLinecap="round"
          />
          {/* Red tangled snag loop */}
          <path
            d="M170 104 C188 64, 256 64, 250 114 C244 162, 174 158, 186 114 C194 84, 236 98, 224 128"
            stroke="var(--snag)"
            strokeWidth="3.2"
            strokeLinecap="round"
          />
          <circle cx="214" cy="114" r="7" fill="var(--snag)" stroke="var(--ink)" strokeWidth="2" />
          <path
            d="M214 114 L196 86 M214 114 L240 92 M214 114 L228 144"
            stroke="var(--snag)"
            strokeWidth="2"
            strokeLinecap="round"
          />
          {/* Dropped safety pin prop */}
          <path
            d="M320 186 L378 170 C386 168 388 180 380 182 L322 196 C312 198 310 188 320 186 Z"
            fill="var(--paper)"
            stroke="var(--ink)"
            strokeWidth="2"
          />
        </svg>
      </div>

      {/* Real fixture mail vs calendar stitch cross-check */}
      <BastingStitchTimeline violations={violations} />

      <div className="mt-4 flex flex-wrap items-end justify-between gap-3">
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

const INSPECTION_RULE_ORDER = [
  "NO_OVERLAP",
  "PROMISE_HAS_SLOT",
  "TRAVEL_BUFFER",
  "DATE_DISAGREEMENT",
  "DEADLINE_RUNWAY",
  "RENEWAL_REMINDER",
  "UNANSWERED_REQUEST",
] as const;

function groupViolationsByRule(violations: Violation[]) {
  const buckets = new Map<string, Violation[]>();
  for (const rule of INSPECTION_RULE_ORDER) {
    buckets.set(rule, []);
  }
  for (const v of violations) {
    const list = buckets.get(v.invariant);
    if (list) list.push(v);
    else buckets.set(v.invariant, [v]);
  }

  const ordered: Array<{ violation: Violation; groupIndex: number; groupTotal: number }> = [];
  for (const list of buckets.values()) {
    for (let i = 0; i < list.length; i += 1) {
      ordered.push({ violation: list[i], groupIndex: i + 1, groupTotal: list.length });
    }
  }
  return ordered;
}

export function InspectionWorkbench({
  violations,
  progress,
  onProgressChange,
  onAnnounce,
}: {
  violations: Violation[];
  progress: number;
  onProgressChange: (next: number) => void;
  onAnnounce?: (message: string) => void;
}) {
  const swatchRef = useRef<HTMLDivElement | null>(null);
  const [dragging, setDragging] = useState(false);

  const groupedSnags = React.useMemo(() => groupViolationsByRule(violations), [violations]);
  const totalSnags = groupedSnags.length;
  const pct = Math.max(0, Math.min(1, progress));
  const caughtCount = Math.round(pct * totalSnags);

  const updateFromClientX = (clientX: number) => {
    const el = swatchRef.current;
    if (!el) return;
    const rect = el.getBoundingClientRect();
    const ratio = (clientX - rect.left) / Math.max(1, rect.width);
    const clamped = Math.max(0, Math.min(1, ratio));
    onProgressChange(clamped);
    if (Math.round(clamped * totalSnags) >= totalSnags) {
      onAnnounce?.(`Lint roller spotted all ${totalSnags} snags.`);
    }
  };

  return (
    <div className="hover-card-lift relative flex min-h-[40vh] flex-col justify-between rounded-lg border-2 border-ink bg-paper p-5 shadow-print md:p-7">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <CareLabel tone="snag">
          SAMPLE · {caughtCount} OF {totalSnags} SNAGS SPOTTED
        </CareLabel>
        <Button
          tone="paper"
          size="sm"
          onClick={() => {
            const next = caughtCount >= totalSnags ? 1 / Math.max(1, totalSnags) : 1;
            onProgressChange(next);
            const nextCaught = Math.round(next * totalSnags);
            onAnnounce?.(
              nextCaught >= totalSnags
                ? `Lint roller swept the week: ${totalSnags} of ${totalSnags} snags spotted.`
                : `Lint roller reset to ${nextCaught} of ${totalSnags} snags.`
            );
          }}
        >
          {caughtCount >= totalSnags ? "Reset roller" : "Run the roller"}
        </Button>
      </div>

      {/* Hero Interactive Swatch + Draggable Lint Roller */}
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
        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {groupedSnags.map(({ violation, groupIndex, groupTotal }, idx) => {
            const lit = idx < caughtCount;
            const ruleLabel = violation.invariant.replaceAll("_", " ").toLowerCase();
            return (
              <div
                key={violation.id}
                data-snag-card={violation.id}
                data-snag-rule={violation.invariant}
                data-snag-lit={lit ? "true" : "false"}
                className={`rounded border-2 px-3 py-2.5 transition-colors duration-200 ${
                  lit ? "border-snag bg-paper shadow-print" : "border-ink/35 bg-paper"
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="font-mono text-xs font-semibold text-ink">
                    {ruleLabel}
                    {groupTotal > 1 ? ` · ${groupIndex}/${groupTotal}` : ""}
                  </span>
                  {lit ? (
                    <SnagPin />
                  ) : (
                    <span
                      className="h-2.5 w-2.5 shrink-0 rounded-full border border-ink/50 bg-thread"
                      aria-hidden="true"
                    />
                  )}
                </div>
                <p
                  className={`mt-1 line-clamp-2 text-[15px] leading-snug ${lit ? "text-ink" : "text-ink/70"}`}
                >
                  {violation.title}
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
          <LintRoller className="h-28 w-28 drop-shadow-sm md:h-32 md:w-32" progress={pct} />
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
    <div className="hover-card-lift relative flex min-h-[40vh] flex-col justify-between rounded-lg border-2 border-ink bg-paper p-5 shadow-print md:p-7">
      <div className="flex items-center justify-between gap-3">
        <CareLabel tone="apricot">CUTTING LAYOUT · 4 CORE PATTERNS</CareLabel>
        <div className="flex items-center gap-3">
          <div className="hidden overflow-hidden rounded border-2 border-ink bg-cotton sm:block">
            <AtelierPicture
              photo="atelier-pattern-bench"
              slot="thumb"
              sizes="80px"
              alt="Dressmaking tracing paper, ruler, and apricot sewing pins"
              className="h-12 w-20 object-cover"
            />
          </div>
          <div data-parallax="12">
            <ThimbleSvg className="h-10 w-10" />
          </div>
        </div>
      </div>

      {/* Cut-out dressmaking pattern pieces */}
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
            <div className="font-mono text-xs font-semibold text-apricot-deep">{piece.name}</div>
            <p className="mt-1 text-[15px] font-medium leading-snug text-ink">{piece.rule}</p>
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
  onAnnounce,
}: {
  patch: ChangeSet;
  attached: boolean;
  onAttachChange: (next: boolean) => void;
  onAnnounce?: (message: string) => void;
}) {
  const [dragOffset, setDragOffset] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const dragStart = useRef<{ x: number; y: number } | null>(null);
  const firstAction = patch.actions[0];
  const secondAction = patch.actions[1];

  const triggerAttach = (next: boolean) => {
    onAttachChange(next);
    onAnnounce?.(
      next
        ? `Sample figures. Tested on a copy of your week: fixes ${patch.verification.resolves.length}, creates ${patch.verification.introduces.length} new problems. Score ${patch.verification.scoreBefore} to ${patch.verification.scoreAfter}.`
        : "Fix detached back to snag state."
    );
  };

  return (
    <div className="hover-card-lift relative flex min-h-[40vh] flex-col justify-between rounded-lg border-2 border-ink bg-paper p-5 shadow-print md:p-7">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <CareLabel tone={attached ? "healed" : "apricot"}>
          {attached
            ? `SAMPLE · TESTED ON A COPY OF YOUR WEEK: FIXES ${patch.verification.resolves.length}, CREATES ${patch.verification.introduces.length} NEW PROBLEMS. SCORE ${patch.verification.scoreBefore} TO ${patch.verification.scoreAfter}.`
            : `SAMPLE FIX READY · SCORE ${patch.verification.scoreBefore} TO ${patch.verification.scoreAfter}`}
        </CareLabel>
        <Button
          tone={attached ? "paper" : "primary"}
          size="sm"
          onClick={() => triggerAttach(!attached)}
        >
          {attached ? "Reset fix" : "Attach fix"}
        </Button>
      </div>

      {/* Hero Drag-to-Attach Zone */}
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
            setDragOffset({
              x: Math.max(-24, Math.min(140, dx)),
              y: Math.max(-24, Math.min(24, dy)),
            });
            if (dx > 55) {
              dragStart.current = null;
              setDragOffset({ x: 0, y: 0 });
              triggerAttach(true);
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
            attached ? "" : "cursor-grab active:cursor-grabbing"
          }`}
        >
          <Patch variant={attached ? "wash" : "apricot"}>
            <div className="font-mono text-xs uppercase tracking-wider text-ink/80">
              {attached ? "Attached to seam" : "Drag right onto snag"}
            </div>
            <div className="mt-1 font-serif text-lg text-ink">{patch.title}</div>
            <p className="mt-1 text-[15px] leading-snug text-ink/85">{patch.summary}</p>
          </Patch>
        </div>

        {/* Target Snag Slot + Unfurled Stitch Plan */}
        <div
          className={`rounded-lg border-2 p-4 transition-colors duration-300 ${
            attached
              ? "border-healed bg-apricot-wash/75 shadow-print"
              : "border-dashed border-snag bg-cotton"
          }`}
        >
          {!attached ? (
            <div className="flex flex-col items-start gap-2 py-4">
              <SnagPin label="Open snag target" />
              <p className="text-[15px] leading-snug text-ink/80">
                Drop the fix here or press Attach fix to preview the stitch plan.
              </p>
            </div>
          ) : (
            <div className="space-y-2.5">
              <div className="flex items-center justify-between font-mono text-xs font-semibold text-healed">
                <span>SAMPLE STITCH PLAN VERIFIED</span>
                <span>
                  {patch.verification.scoreBefore} → {patch.verification.scoreAfter}
                </span>
              </div>
              {firstAction ? (
                <div className="rounded border border-ink/40 bg-paper px-3 py-2">
                  <div className="text-[15px] font-semibold text-ink">
                    {String(firstAction.args.title ?? firstAction.tool)}
                  </div>
                  <div className="font-mono text-xs text-ink/75">{firstAction.rationale}</div>
                </div>
              ) : null}
              {secondAction ? (
                <div className="rounded border border-ink/40 bg-paper px-3 py-2">
                  <div className="text-[15px] font-semibold text-ink">
                    {String(secondAction.args.title ?? secondAction.tool)}
                  </div>
                  <div className="font-mono text-xs text-ink/75">{secondAction.rationale}</div>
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
  onAnnounce,
}: {
  patch: ChangeSet;
  stitched: boolean;
  onStitchChange: (next: boolean) => void;
  onAnnounce?: (message: string) => void;
}) {
  const startScore = patch.verification.scoreBefore;
  const endScore = patch.verification.scoreAfter;

  return (
    <div className="hover-card-lift relative flex min-h-[40vh] flex-col justify-between rounded-lg border-2 border-ink bg-paper p-5 shadow-print md:p-7">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <SpoolMeter score={stitched ? endScore : startScore} />
        <div className="flex flex-wrap gap-2">
          <Button
            tone="primary"
            size="sm"
            onClick={() => {
              onStitchChange(true);
              onAnnounce?.("Merged. You can undo this.");
            }}
            disabled={stitched}
          >
            Stitch fix
          </Button>
          <Button
            tone="paper"
            size="sm"
            onClick={() => {
              onStitchChange(false);
              onAnnounce?.("Undone. Your week is back as it was.");
            }}
            disabled={!stitched}
          >
            Undo with seam ripper
          </Button>
        </div>
      </div>

      {/* Hero Stitch & Seam Ripper Workbench */}
      <div className="my-4 rounded-md border-2 border-ink bg-cotton p-4">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-3">
            <NeedleSvg className="h-11 w-11" />
            <div>
              <div className="font-mono text-xs font-semibold text-ink">
                {stitched ? "Stitched onto your week" : "Unpicked back to start"}
              </div>
              <div className="text-[15px] leading-snug text-ink/75">
                {stitched
                  ? "Every step recorded with an instant undo."
                  : "Seam ripper restored every block to where it began."}
              </div>
            </div>
          </div>

          <div className="flex items-center gap-3">
            <CareLabel tone="apricot">SETTLE WINDOW: 20 SECONDS BY DEFAULT</CareLabel>
            <SeamRipperSvg className="h-12 w-12" />
          </div>
        </div>

        {/* Visual seam track */}
        <svg viewBox="0 0 440 76" className="mt-4 h-16 w-full" fill="none">
          <line x1="16" y1="38" x2="424" y2="38" stroke="var(--thread)" strokeWidth="2" />
          {[70, 165, 265, 365].map((cx, idx) => (
            <g key={cx}>
              <circle
                cx={cx}
                cy="38"
                r="5"
                fill="var(--paper)"
                stroke="var(--ink)"
                strokeWidth="1.8"
              />
              {stitched ? (
                <>
                  <path
                    d={`M ${cx - 18} 38 Q ${cx} 14 ${cx + 18} 38`}
                    stroke="var(--apricot-deep)"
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

      <div className="flex flex-wrap items-center justify-between gap-3">
        <Hangtag
          label={stitched ? "Merged. You can undo this." : "Undone. Your week is back as it was."}
          detail="Sample week · settle timer holds outgoing sends for 20s by default"
        />
        <div className="flex items-center gap-3">
          <div className="hidden overflow-hidden rounded border-2 border-ink bg-cotton sm:block">
            <AtelierPicture
              photo="atelier-mended-seam"
              slot="thumb"
              sizes="64px"
              alt="Macro view of apricot stitches securing a cream linen swatch"
              className="h-11 w-16 object-cover"
            />
          </div>
          <div data-parallax="12">
            <SpoolSvg
              className="h-12 w-10"
              fillRatio={stitched ? endScore / 100 : startScore / 100}
            />
          </div>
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
        fill="var(--apricot-wash)"
        opacity="0.72"
        transform="translate(3, 3)"
      />
      {/* Light-orange bow loops */}
      <path
        d="M128 58 C92 18, 36 32, 62 70 C82 94, 116 70, 128 58 Z"
        fill="var(--apricot)"
        stroke="var(--ink)"
        strokeWidth="3"
        strokeLinejoin="round"
      />
      <path
        d="M128 58 C164 18, 220 32, 194 70 C174 94, 140 70, 128 58 Z"
        fill="var(--apricot)"
        stroke="var(--ink)"
        strokeWidth="3"
        strokeLinejoin="round"
      />
      {/* Bow tails */}
      <path
        d="M126 61 L96 106 M130 61 L160 106"
        stroke="var(--apricot-deep)"
        strokeWidth="3"
        strokeLinecap="round"
      />
      {/* Center healed knot */}
      <circle cx="128" cy="59" r="9" fill="var(--healed)" stroke="var(--ink)" strokeWidth="2.2" />
    </svg>
  );
}
