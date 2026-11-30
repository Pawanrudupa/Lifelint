import React from "react";
import { CareLabel } from "@/components/CareLabel";
import { SeamRipperSvg, SnagKnotMark, ThimbleSvg } from "@/components/RisoIllustrations";

export function SafetyBoundarySection() {
  return (
    <section
      id="chapter-safety"
      aria-label="Safety boundary comparison"
      className="relative z-10 mx-auto max-w-6xl scroll-mt-24 px-6 pb-6 pt-9 md:px-10"
    >
      <div className="rounded-2xl border-2 border-ink bg-apricot-wash p-6 shadow-print md:p-10">
        <div
          data-scroll-reveal="text"
          className="flex flex-wrap items-center justify-between gap-4"
        >
          <div>
            <span className="font-mono text-xs font-semibold text-ink">The safety boundary</span>
            <h2 className="mt-1.5 font-serif text-3xl leading-[1.08] tracking-tight text-ink md:text-4xl">
              Ordinary assistants guess straight from text. Lifelint guards every stitch.
            </h2>
          </div>
          <CareLabel tone="apricot">QUARANTINED BY ARCHITECTURE</CareLabel>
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
              One reader shares the same permissions to read and act
            </h3>
            <ul className="mt-3 space-y-2.5 text-[15px] leading-snug text-ink/85">
              <li className="flex items-start gap-2.5">
                <SnagKnotMark className="mt-1 h-3.5 w-3.5 shrink-0" />
                <span>Raw mail text can smuggle hidden instructions or spoofed recipients.</span>
              </li>
              <li className="flex items-start gap-2.5">
                <SnagKnotMark className="mt-1 h-3.5 w-3.5 shrink-0" />
                <span>
                  Calendar edits apply immediately without checking a copy for new conflicts.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <SnagKnotMark className="mt-1 h-3.5 w-3.5 shrink-0" />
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
              Separated reading, copy-checked planning, and reversible merge
            </h3>
            <ul className="mt-3 space-y-2.5 text-[15px] leading-snug text-ink/85">
              <li className="flex items-start gap-2.5">
                <span
                  className="mt-2 h-2 w-2 shrink-0 rounded-full bg-apricot-deep"
                  aria-hidden="true"
                />
                <span>
                  The reader has no send or edit permissions and drops every detail from flagged
                  messages.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span
                  className="mt-2 h-2 w-2 shrink-0 rounded-full bg-apricot-deep"
                  aria-hidden="true"
                />
                <span>
                  Every patch is tested on a copy of your week before entering your queue.
                </span>
              </li>
              <li className="flex items-start gap-2.5">
                <span
                  className="mt-2 h-2 w-2 shrink-0 rounded-full bg-apricot-deep"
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
