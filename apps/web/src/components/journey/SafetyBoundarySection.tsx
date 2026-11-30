import React from "react";
import { CareLabel } from "@/components/CareLabel";
import { SeamRipperSvg, ThimbleSvg } from "@/components/RisoIllustrations";

export function SafetyBoundarySection() {
  return (
    <section
      aria-label="Safety boundary comparison"
      className="relative z-10 mx-auto max-w-6xl px-6 py-12 md:px-10 md:py-16"
    >
      <div className="sage-linen rounded-2xl border-2 border-ink p-6 shadow-print md:p-10">
        <div
          data-scroll-reveal="text"
          className="flex flex-wrap items-center justify-between gap-4"
        >
          <div>
            <span className="font-mono text-xs font-semibold text-healed">The safety boundary</span>
            <h2 className="mt-1.5 font-serif text-3xl leading-[1.08] tracking-tight text-ink md:text-4xl">
              Ordinary assistants guess straight from text. Lifelint guards every stitch.
            </h2>
          </div>
          <CareLabel tone="healed">QUARANTINED BY ARCHITECTURE</CareLabel>
        </div>

        <div className="mt-8 grid grid-cols-1 gap-6 md:grid-cols-2">
          {/* Left card: Naive assistant failure */}
          <div
            data-scroll-reveal="text"
            className="hover-card-lift rounded-xl border-2 border-ink bg-paper p-6 shadow-print"
          >
            <div className="flex items-center justify-between gap-3">
              <CareLabel tone="snag">UNCHECKED SHORTCUT</CareLabel>
              <SeamRipperSvg className="h-10 w-10 opacity-75" />
            </div>
            <h3 className="mt-4 font-serif text-2xl text-ink">
              One tool-calling reader blends text and action
            </h3>
            <ul className="mt-3 space-y-2.5 text-sm text-ink/85">
              <li className="flex items-start gap-2.5">
                <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-snag" aria-hidden="true" />
                <span>Raw mail text can smuggle hidden instructions or spoofed recipients.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-snag" aria-hidden="true" />
                <span>
                  Calendar edits apply immediately with no shadow check for new conflicts.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-snag" aria-hidden="true" />
                <span>Outgoing emails leave before you notice an error.</span>
              </li>
            </ul>
          </div>

          {/* Right card: Lifelint architecture */}
          <div
            data-scroll-reveal="text"
            className="hover-card-lift rounded-xl border-2 border-ink bg-paper p-6 shadow-print"
          >
            <div className="flex items-center justify-between gap-3">
              <CareLabel tone="apricot">LIFELINT THREE-LAYER WEAVE</CareLabel>
              <ThimbleSvg className="h-10 w-10" />
            </div>
            <h3 className="mt-4 font-serif text-2xl text-ink">
              Separated reading, dry-run planning, and reversible merge
            </h3>
            <ul className="mt-3 space-y-2.5 text-sm text-ink/85">
              <li className="flex items-start gap-2.5">
                <span
                  className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-healed"
                  aria-hidden="true"
                />
                <span>
                  The reader holds zero write tools and drops every fact from flagged messages.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span
                  className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-healed"
                  aria-hidden="true"
                />
                <span>Every patch passes a shadow week check before appearing in your queue.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <span
                  className="mt-1.5 h-2 w-2 shrink-0 rounded-full bg-healed"
                  aria-hidden="true"
                />
                <span>
                  Trusted contacts gate every write, mail waits 20s, and every merge reverses.
                </span>
              </li>
            </ul>
          </div>
        </div>
      </div>
    </section>
  );
}
