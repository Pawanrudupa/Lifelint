import React from "react";
import { AtelierFlatlayCard } from "@/components/journey/AtelierFlatlayCard";
import { CareLabel } from "@/components/CareLabel";
import { SpoolSvg, ThimbleSvg } from "@/components/RisoIllustrations";

export function AtelierCraftStrip() {
  return (
    <section
      id="workbench-gallery"
      aria-label="Lifelint tactile workbench gallery"
      className="relative z-10 mx-auto max-w-6xl px-6 pb-9 pt-6 md:px-10"
    >
      <div data-scroll-reveal="text" className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <span className="inline-block rounded-full border border-ink/25 bg-paper px-2.5 py-0.5 font-mono text-xs font-semibold text-apricot-deep">
            On the workbench
          </span>
          <h2 className="mt-1 font-serif text-3xl leading-[1.08] tracking-tight text-ink md:text-4xl">
            Cut to fit your actual week, not an imaginary schedule.
          </h2>
          <p className="mt-2 text-[15px] leading-relaxed text-ink/80">
            Sample week swatches: hover to inspect seams, or select Flip card to view stitch rules.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div data-desk-float="1" className="flex items-center gap-2">
            <ThimbleSvg className="h-10 w-10" />
            <SpoolSvg className="hidden h-10 w-9 sm:block" fillRatio={0.82} />
          </div>
          <CareLabel tone="apricot">SAMPLE WEEK · CRAFTED FOR REAL CALENDARS</CareLabel>
        </div>
      </div>

      <div className="mt-6 grid grid-cols-1 gap-7 md:grid-cols-3">
        <AtelierFlatlayCard
          photo="atelier-hero-swatch"
          slot="card"
          alt="Overhead photo of apricot thread spools, vintage brass shears, and cotton swatch"
          caption="Sample week · 3h logo block"
          badge="STEP 01"
          tiltDeg={-1.8}
          seed={301}
          backTitle="Promise Has Dedicated Work Time"
          backNote="Spotted in a sample email before Friday 17:00 without disturbing fixed meetings."
          backDetails={[
            { label: "Commitment", value: "Sample · 3h logo pack" },
            { label: "Slot placed", value: "Thu 15:00–18:00" },
            { label: "Week check", value: "0 new conflicts" },
          ]}
        />
        <AtelierFlatlayCard
          photo="atelier-pattern-bench"
          slot="card"
          alt="Pattern tracing sheets paired with apricot-headed dressmaker pins, ruler, and amber thread spool"
          caption="Sample week · overlap cleared"
          badge="STEP 02"
          tiltDeg={1.4}
          seed={509}
          backTitle="Minimal Displacement Constraint"
          backNote="Lifelint shifts only movable events along 15-minute weekday gaps with travel buffers."
          backDetails={[
            { label: "Moved", value: "Club sync (sample)" },
            { label: "Unchanged", value: "Client call Rohan" },
            { label: "Grid step", value: "15-minute weekday slots" },
          ]}
        />
        <AtelierFlatlayCard
          photo="atelier-mended-seam"
          slot="card"
          alt="Macro closeup of neat apricot-orange hand stitches and green finishing knot holding a mended fabric swatch"
          caption="Sample seam stitched · instant undo"
          badge="STEP 03"
          tiltDeg={-1.1}
          seed={827}
          backTitle="Step-by-Step Merge & Seam Ripper"
          backNote="Every calendar step runs through one guarded path with instant undo and a 20-second default delay before mail sends."
          backDetails={[
            { label: "Sample fix", value: "Score 43 → 67" },
            { label: "Audit log", value: "Hash-chained audit log" },
            { label: "Undo", value: "Calendar steps reversible" },
          ]}
        />
      </div>
    </section>
  );
}
