"use client";

import React from "react";
import Link from "next/link";
import { ButtonSvg, NeedleSvg } from "@/components/RisoIllustrations";
import { StitchedLink } from "@/components/ui/StitchedLink";
import { STORY_CHAPTERS } from "./SewingButtonNav";

interface TopAtelierBarProps {
  activeIndex: number;
  onSelect: (index: number, id: string) => void;
  violationCount: number;
  score: number;
}

export function TopAtelierBar({
  activeIndex,
  onSelect,
  violationCount,
  score,
}: TopAtelierBarProps) {
  const tickerItems = [
    "LIFELINT · YOUR LIFE, LINTED",
    `SAMPLE WEEK · ${violationCount} COMMITMENT SNAGS · SCORE ${score}`,
    "PATCHES TESTED ON A COPY OF YOUR WEEK",
    "SENDS WAIT 20 SECONDS · EVERY MERGE HAS A SEAM RIPPER",
  ];

  return (
    <>
      {/* Top dark announcement ribbon matching wHACKiest header bar */}
      <div className="marquee-wrap w-full overflow-hidden border-b-2 border-ink bg-ink py-1.5 text-paper">
        <div className="marquee-top-track items-center gap-6 px-3 font-mono text-[11px] uppercase tracking-[0.11em] motion-reduce:w-full motion-reduce:flex-wrap motion-reduce:justify-center motion-reduce:gap-x-5 motion-reduce:gap-y-1">
          {[...tickerItems, ...tickerItems].map((item, idx) => {
            const isDuplicate = idx >= tickerItems.length;
            const hideOnMobileReduce = idx > 1;
            return (
              <span
                key={`${idx}-${item}`}
                aria-hidden={isDuplicate}
                className={`items-center gap-2.5 whitespace-nowrap motion-reduce:whitespace-normal motion-reduce:text-center ${
                  isDuplicate
                    ? "inline-flex motion-reduce:hidden"
                    : hideOnMobileReduce
                      ? "inline-flex motion-reduce:hidden md:motion-reduce:inline-flex"
                      : "inline-flex"
                } shrink-0`}
              >
                <span className="text-apricot-wash" aria-hidden="true">
                  ◆
                </span>
                <span>{item}</span>
              </span>
            );
          })}
        </div>
      </div>

      {/* Enlarged floating top pill header */}
      <header className="sticky top-3 z-40 mx-auto max-w-[1220px] px-3 pt-3 sm:px-6">
        <div className="flex items-center justify-between gap-2 rounded-full border-2 border-ink bg-paper/95 px-3.5 py-2 shadow-print backdrop-blur-[3px] sm:px-5 sm:py-2.5">
          <Link
            href="/"
            className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap font-serif text-xl text-ink sm:text-2xl"
          >
            <NeedleSvg className="h-7 w-7 shrink-0 sm:h-8 sm:w-8" />
            <span>Lifelint</span>
          </Link>

          {/* Centered enlarged 7 sewing-button story navigation on lg+ */}
          <nav aria-label="Story chapters" className="hidden items-center gap-1 lg:flex xl:gap-1.5">
            {STORY_CHAPTERS.map((ch, idx) => {
              const active = idx === activeIndex;
              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => onSelect(idx, ch.id)}
                  aria-current={active ? "step" : undefined}
                  aria-label={`Jump to chapter ${idx + 1}: ${ch.label}`}
                  className={`group inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-full border px-2 py-1.5 text-xs transition-all duration-150 hover:-translate-y-0.5 active:translate-y-0 xl:px-3 xl:text-[13px] ${
                    active
                      ? "border-ink bg-apricot/45 font-semibold text-ink shadow-[2px_2px_0_rgb(var(--ink-rgb)/0.18)]"
                      : "border-transparent bg-transparent font-medium text-ink/80 hover:border-ink/35 hover:bg-apricot-wash/80 hover:text-ink"
                  }`}
                >
                  <ButtonSvg className="h-5 w-5 shrink-0 xl:h-6 xl:w-6" active={active} />
                  <span className="capitalize">{ch.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Compact actions on right */}
          <div className="flex shrink-0 items-center gap-3">
            <StitchedLink
              href="#chapter-proof"
              className="hidden text-xs sm:inline-block lg:hidden"
            >
              See the proof
            </StitchedLink>
            <Link
              href="/app"
              className="inline-flex shrink-0 items-center justify-center whitespace-nowrap rounded-full border-2 border-ink bg-ink px-4 py-2 text-xs font-semibold uppercase tracking-[0.07em] text-paper shadow-[2px_2px_0_rgb(var(--ink-rgb)/0.2)] transition-all duration-150 hover:-translate-y-0.5 hover:bg-apricot hover:text-ink active:translate-x-[1.5px] active:translate-y-[1.5px] sm:px-5 sm:py-2.5 sm:text-sm"
            >
              Open the Loom
            </Link>
          </div>
        </div>
      </header>
    </>
  );
}
