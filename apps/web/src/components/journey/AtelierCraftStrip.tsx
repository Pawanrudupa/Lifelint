import React from "react";
import { AtelierFlatlayCard } from "@/components/journey/AtelierFlatlayCard";
import { CareLabel } from "@/components/CareLabel";
import { SpoolSvg, ThimbleSvg } from "@/components/RisoIllustrations";

export function AtelierCraftStrip() {
  return (
    <section
      id="workbench-gallery"
      aria-label="Lifelint tactile workbench gallery"
      className="relative z-10 mx-auto max-w-6xl px-6 py-12 md:px-10 md:py-16"
    >
      <div data-scroll-reveal="text" className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <span className="font-mono text-xs font-semibold text-apricot-deep">
            On the workbench
          </span>
          <h2 className="mt-1 font-serif text-3xl leading-[1.08] tracking-tight text-ink md:text-4xl">
            Cut to fit your actual week, not an imaginary schedule.
          </h2>
          <p className="mt-2 text-sm text-ink/80">
            Sample week swatches: hover to inspect seams, or select Flip card to view stitch rules.
          </p>
        </div>
        <div className="flex items-center gap-3">
          <div data-desk-float="1">
            <ThimbleSvg className="h-10 w-10" />
          </div>
          <CareLabel tone="apricot">SAMPLE WEEK · CRAFTED FOR REAL CALENDARS</CareLabel>
        </div>
      </div>

      <div className="mt-8 grid grid-cols-1 gap-7 md:grid-cols-3">
        <AtelierFlatlayCard
          src="/images/atelier-hero-swatch.jpg"
          alt="Overhead studio view of apricot thread spools, vintage brass shears, and cotton swatch"
          caption="Sample week · 3h logo block"
          badge="STEP 01"
          tiltDeg={-1.8}
          seed={301}
          backTitle="Promise Has Dedicated Work Time"
          backNote="Detected from sample mail m02 before Friday 17:00 without disturbing fixed studio meetings."
          backDetails={[
            { label: "Commitment", value: "Sample · 3h logo pack" },
            { label: "Slot placed", value: "Thu 15:00–18:00" },
            { label: "Shadow check", value: "0 new conflicts" },
          ]}
        />
        <AtelierFlatlayCard
          src="/images/atelier-pattern-bench.jpg"
          alt="Pattern tracing sheets paired with apricot-headed dressmaker pins, ruler, and amber thread spool"
          caption="Sample week · overlap cleared"
          badge="STEP 02"
          tiltDeg={1.4}
          seed={509}
          backTitle="Minimal Displacement Constraint"
          backNote="The solver shifts only movable events along 15-minute weekday grid seams with travel buffers."
          backDetails={[
            { label: "Moved", value: "Club sync (sample)" },
            { label: "Unchanged", value: "Client call Rohan" },
            { label: "Grid step", value: "15-minute weekday seams" },
          ]}
        />
        <AtelierFlatlayCard
          src="/images/atelier-mended-seam.jpg"
          alt="Macro closeup of neat apricot-orange hand stitches and green finishing knot holding a fabric patch"
          caption="Sample seam stitched · instant undo"
          badge="STEP 03"
          tiltDeg={-1.1}
          seed={827}
          backTitle="Hash-Audited Merge & Seam Ripper"
          backNote="Every write goes through SagaExecutor with reverse compensation and a 20s mail settle window."
          backDetails={[
            { label: "Sample patch", value: "Score 43 → 67" },
            { label: "Audit chain", value: "Hash-chained audit log" },
            { label: "Undo stack", value: "Instant revert" },
          ]}
        />
      </div>

      <div className="mt-4 hidden justify-end md:flex" aria-hidden="true">
        <div data-desk-float="-1" className="opacity-85">
          <SpoolSvg className="h-11 w-10" fillRatio={0.82} />
        </div>
      </div>
    </section>
  );
}
