import React from "react";
import { AtelierFlatlayCard } from "@/components/journey/AtelierFlatlayCard";
import { CareLabel } from "@/components/CareLabel";
import { SpoolSvg, ThimbleSvg } from "@/components/RisoIllustrations";

export function AtelierCraftStrip() {
  return (
    <section
      aria-label="Lifelint tactile workbench gallery"
      className="relative mx-auto max-w-6xl px-6 py-12 md:px-10 md:py-16"
    >
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <span className="font-mono text-xs text-apricot-deep">On the workbench</span>
          <h2 className="mt-1 font-serif text-3xl leading-[1.08] tracking-tight text-ink md:text-4xl">
            Cut to fit your actual week, not an imaginary schedule.
          </h2>
        </div>
        <div className="flex items-center gap-3">
          <div data-desk-float="1">
            <ThimbleSvg className="h-10 w-10" />
          </div>
          <CareLabel tone="apricot">CRAFTED FOR REAL CALENDARS</CareLabel>
        </div>
      </div>

      <div className="mt-8 grid grid-cols-1 gap-6 md:grid-cols-3 md:gap-7">
        <AtelierFlatlayCard
          src="/images/atelier-hero-swatch.jpg"
          alt="Overhead studio view of apricot thread spools, vintage brass shears, and cotton swatch"
          caption="Logo pack for Rohan · 3h thread spun"
          badge="STEP 01"
          tiltDeg={-1.8}
        />
        <AtelierFlatlayCard
          src="/images/atelier-pattern-bench.jpg"
          alt="Pattern tracing sheets paired with apricot-headed dressmaker pins, ruler, and amber thread spool"
          caption="Wednesday overlap cleared in 15m slots"
          badge="STEP 02"
          tiltDeg={1.4}
        />
        <AtelierFlatlayCard
          src="/images/atelier-mended-seam.jpg"
          alt="Macro closeup of neat apricot-orange hand stitches and green finishing knot holding a fabric patch"
          caption="Verified seam stitched · instant undo"
          badge="STEP 03"
          tiltDeg={-1.1}
        />
      </div>

      {/* Subtle floating craft spool accent below cards (never overlapping text) */}
      <div className="mt-4 hidden justify-end md:flex" aria-hidden="true">
        <div data-desk-float="-1" className="opacity-85">
          <SpoolSvg className="h-11 w-10" fillRatio={0.82} />
        </div>
      </div>
    </section>
  );
}
