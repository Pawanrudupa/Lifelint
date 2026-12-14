"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import { ButtonSvg, NeedleSvg } from "@/components/RisoIllustrations";
import { Button } from "@/components/ui/Button";
import { StitchedLink } from "@/components/ui/StitchedLink";
import { computeMarqueePlaybackRate } from "@/lib/motion-pack";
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
    "FIXES TESTED ON A COPY OF YOUR WEEK",
    "SENDS WAIT 20 SECONDS BY DEFAULT · EVERY MERGE HAS A SEAM RIPPER",
  ];

  const regionRef = useRef<HTMLDivElement | null>(null);
  const trackRef = useRef<HTMLDivElement | null>(null);
  const [tickerPaused, setTickerPaused] = useState(false);
  const [inView, setInView] = useState(true);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReducedMotion(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    const el = regionRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        setInView(entries[0]?.isIntersecting ?? true);
      },
      { threshold: 0.01 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const track = trackRef.current;
    if (!track) return;

    let lastY = window.scrollY;
    let lastT = performance.now();
    let lastAppliedRate = -1;
    let decayTimer: number | null = null;
    let cachedAnims = track.getAnimations();

    const applyRate = (velocityPxPerSec: number) => {
      const rate = computeMarqueePlaybackRate(velocityPxPerSec, {
        paused: tickerPaused || !inView,
        reducedMotion,
      });
      if (Math.abs(rate - lastAppliedRate) < 0.08) {
        return;
      }
      lastAppliedRate = rate;
      if (cachedAnims.length === 0) {
        cachedAnims = track.getAnimations();
      }
      for (const anim of cachedAnims) {
        if (rate === 0) {
          anim.pause();
        } else {
          if (anim.playState === "paused") {
            anim.play();
          }
          anim.playbackRate = rate;
        }
      }
    };

    applyRate(0);

    if (tickerPaused || reducedMotion || !inView) {
      return;
    }

    let rateRafId = 0;

    const onScroll = () => {
      if (rateRafId !== 0) return;
      rateRafId = window.requestAnimationFrame(() => {
        rateRafId = 0;
        const now = performance.now();
        const dt = now - lastT;
        if (dt < 80) return;
        const dy = window.scrollY - lastY;
        const velocity = (dy / Math.max(16, dt)) * 1000;
        lastY = window.scrollY;
        lastT = now;
        applyRate(velocity);

        if (decayTimer !== null) {
          window.clearTimeout(decayTimer);
        }
        decayTimer = window.setTimeout(() => {
          applyRate(0);
        }, 180);
      });
    };

    window.addEventListener("scroll", onScroll, { passive: true });
    return () => {
      window.removeEventListener("scroll", onScroll);
      if (rateRafId !== 0) {
        window.cancelAnimationFrame(rateRafId);
      }
      if (decayTimer !== null) {
        window.clearTimeout(decayTimer);
      }
    };
  }, [tickerPaused, inView, reducedMotion]);

  const isRunning = !tickerPaused && inView && !reducedMotion;

  return (
    <>
      {/* Top announcement ribbon: decorative track hidden from AT, paired with a focus-visible Pause/Play button in a labelled region */}
      <div
        ref={regionRef}
        role="region"
        aria-label="Announcement ticker"
        data-heavy-active={isRunning ? "true" : "false"}
        className="relative flex w-full items-center border-b-2 border-ink bg-ink py-1.5 text-paper"
      >
        <button
          type="button"
          onClick={() => setTickerPaused((prev) => !prev)}
          aria-pressed={tickerPaused}
          aria-label={tickerPaused ? "Play scrolling ticker" : "Pause scrolling ticker"}
          className={clsx(
            "min-h-[28px] rounded border-2 border-apricot bg-paper px-2.5 py-1 font-mono text-xs font-semibold leading-none text-ink shadow-print focus-visible:outline-none",
            tickerPaused
              ? "ml-2 shrink-0"
              : "sr-only focus:not-sr-only focus:static focus:ml-2 focus:shrink-0"
          )}
        >
          {tickerPaused ? "Play ticker" : "Pause ticker"}
        </button>

        <div aria-hidden="true" className="marquee-wrap flex-1 overflow-hidden">
          <div
            ref={trackRef}
            style={{ animationPlayState: isRunning ? "running" : "paused" }}
            className="marquee-top-track items-center gap-6 px-3 font-mono text-xs uppercase tracking-[0.11em] motion-reduce:w-full motion-reduce:flex-wrap motion-reduce:justify-center motion-reduce:gap-x-5 motion-reduce:gap-y-1"
          >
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
      </div>

      {/* Enlarged floating top pill header */}
      <header className="sticky top-3 z-40 mx-auto max-w-[1220px] px-3 pt-3 sm:px-6">
        <div className="flex items-center justify-between gap-2 rounded-full border-2 border-ink bg-paper px-3.5 py-2 shadow-print sm:px-5 sm:py-2.5">
          <Link
            href="/"
            className="inline-flex shrink-0 items-center gap-2 whitespace-nowrap font-serif text-xl text-ink sm:text-2xl"
          >
            <NeedleSvg className="h-7 w-7 shrink-0 sm:h-8 sm:w-8" />
            <span>Lifelint</span>
          </Link>

          {/* Centered 8 sewing-button story navigation on lg+ */}
          <nav aria-label="Story chapters" className="hidden items-center gap-0.5 lg:flex xl:gap-1">
            {STORY_CHAPTERS.map((ch, idx) => {
              const active = idx === activeIndex;
              return (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => onSelect(idx, ch.id)}
                  aria-current={active ? "step" : undefined}
                  aria-label={`Jump to chapter ${idx + 1}: ${ch.label}`}
                  className={`group inline-flex shrink-0 items-center gap-1 whitespace-nowrap rounded-full border px-1.5 py-1.5 text-xs transition-all duration-150 hover:-translate-y-0.5 active:translate-y-0 xl:gap-1.5 xl:px-2.5 xl:text-[13px] ${
                    active
                      ? "border-ink bg-apricot/45 font-semibold text-ink shadow-[2px_2px_0_rgb(var(--ink-rgb)/0.18)]"
                      : "border-transparent bg-transparent font-medium text-ink/80 hover:border-ink/35 hover:bg-apricot-wash/80 hover:text-ink"
                  }`}
                >
                  <ButtonSvg className="h-4 w-4 shrink-0 xl:h-5 xl:w-5" active={active} />
                  <span className="capitalize">{ch.label}</span>
                </button>
              );
            })}
          </nav>

          {/* Compact actions on right */}
          <div className="flex shrink-0 items-center gap-3">
            <StitchedLink
              href="#chapter-proof"
              className="hidden text-[15px] sm:inline-block lg:hidden"
            >
              See the proof
            </StitchedLink>
            <Button
              href="/app"
              tone="primary"
              size="sm"
              viewTransition
              className="!px-3.5 !py-2 sm:!px-4"
            >
              Open the Loom
            </Button>
          </div>
        </div>
      </header>
    </>
  );
}
