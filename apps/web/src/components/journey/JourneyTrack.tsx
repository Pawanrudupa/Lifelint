"use client";

import React, { useEffect, useRef, useState } from "react";
import Link from "next/link";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import Lenis from "lenis";
import type { ChangeSet, LoomResponse } from "@contracts/types";
import type { EvalSummary } from "@/lib/api";
import { CareLabel } from "@/components/CareLabel";
import { Marquee } from "@/components/Marquee";
import { NeedleSvg, PinkingDivider } from "@/components/RisoIllustrations";
import { SpoolMeter } from "@/components/SpoolMeter";
import { ThreadCanvas } from "@/components/ThreadCanvas";
import { Toast } from "@/components/Toast";
import { Button } from "@/components/ui/Button";
import { StitchedLink } from "@/components/ui/StitchedLink";
import { AtelierCraftStrip } from "./AtelierCraftStrip";
import { AtelierFlatlayCard } from "./AtelierFlatlayCard";
import { ChapterShell } from "./ChapterShell";
import { KineticHeadline } from "./KineticHeadline";
import { NeedlePreloader } from "./NeedlePreloader";
import { ProofChart } from "./ProofChart";
import { SewingButtonNav, STORY_CHAPTERS } from "./SewingButtonNav";
import {
  FinishedBowProp,
  InspectionWorkbench,
  PatchWorkbench,
  PatternWorkbench,
  SealWorkbench,
  TangleWorkbench,
} from "./WorkbenchScenes";

gsap.registerPlugin(ScrollTrigger);

const NUMBER_WORDS: Record<number, string> = {
  0: "Zero",
  1: "One",
  2: "Two",
  3: "Three",
  4: "Four",
  5: "Five",
  6: "Six",
  7: "Seven",
  8: "Eight",
  9: "Nine",
  10: "Ten",
};

function countWord(n: number): string {
  return NUMBER_WORDS[n] ?? String(n);
}

function formatCanvasTime(iso: string | null): string {
  if (!iso) return "Open snag";
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return "Open snag";
  return new Intl.DateTimeFormat("en-IN", {
    weekday: "short",
    hour: "2-digit",
    minute: "2-digit",
    hour12: false,
    timeZone: "Asia/Kolkata",
  }).format(d);
}

interface JourneyTrackProps {
  loom: LoomResponse;
  primaryPatch: ChangeSet;
  evalSummary: EvalSummary;
}

export function JourneyTrack({ loom, primaryPatch, evalSummary }: JourneyTrackProps) {
  const rootRef = useRef<HTMLDivElement | null>(null);
  const trackWrapperRef = useRef<HTMLDivElement | null>(null);
  const trackInnerRef = useRef<HTMLDivElement | null>(null);
  const topThreadRef = useRef<SVGPathElement | null>(null);
  const horizThreadRef = useRef<SVGPathElement | null>(null);
  const horizNeedleRef = useRef<SVGGElement | null>(null);
  const bottomThreadRef = useRef<SVGPathElement | null>(null);
  const lenisRef = useRef<Lenis | null>(null);
  const trackTriggerRef = useRef<ScrollTrigger | null>(null);
  const toastTimerRef = useRef<number | null>(null);

  const [activeChapter, setActiveChapter] = useState(0);
  const [scrollRatio, setScrollRatio] = useState(0);
  const [rollerProgress, setRollerProgress] = useState(0.18);
  const [rollerUserLocked, setRollerUserLocked] = useState(false);
  const [patchAttached, setPatchAttached] = useState(false);
  const [sealStitched, setSealStitched] = useState(true);
  const [sealUserLocked, setSealUserLocked] = useState(false);
  const [liveToast, setLiveToast] = useState<string | null>(null);

  const rollerLockedRef = useRef(false);
  const sealLockedRef = useRef(false);

  useEffect(() => {
    rollerLockedRef.current = rollerUserLocked;
  }, [rollerUserLocked]);

  useEffect(() => {
    sealLockedRef.current = sealUserLocked;
  }, [sealUserLocked]);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
      }
    };
  }, []);

  const announce = (msg: string) => {
    setLiveToast(msg);
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => setLiveToast(null), 3600);
  };

  const highViolations = loom.violations.filter((v) => v.severity === "high");
  const snagLabels: [string, string] = [
    formatCanvasTime(highViolations[2]?.dueAt ?? highViolations[0]?.dueAt ?? null),
    formatCanvasTime(highViolations[0]?.dueAt ?? null),
  ];

  useEffect(() => {
    const reducedMotion = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const lenis = new Lenis({
      duration: reducedMotion ? 0 : 1.05,
      smoothWheel: !reducedMotion,
    });
    lenisRef.current = lenis;

    lenis.on("scroll", () => {
      ScrollTrigger.update();
      const maxScroll = Math.max(
        1,
        document.documentElement.scrollHeight - window.innerHeight
      );
      setScrollRatio(Math.max(0, Math.min(1, window.scrollY / maxScroll)));
    });

    const tick = (time: number) => {
      lenis.raf(time * 1000);
    };
    gsap.ticker.add(tick);
    gsap.ticker.lagSmoothing(0);

    let cleanupPointerParallax: (() => void) | null = null;

    const ctx = gsap.context(() => {
      // Hero masked typography reveal (skipped immediately under reduced-motion)
      if (!reducedMotion) {
        gsap.fromTo(
          "[data-kinetic-scope='hero'] .kinetic-word",
          { yPercent: 108 },
          {
            yPercent: 0,
            duration: 0.72,
            stagger: 0.032,
            ease: "power3.out",
            clearProps: "transform",
          }
        );
      }

      // Top thread scrub (Hero -> Chapter 1)
      const topPath = topThreadRef.current;
      if (topPath) {
        const len = topPath.getTotalLength();
        if (reducedMotion) {
          gsap.set(topPath, { strokeDasharray: len, strokeDashoffset: 0 });
        } else {
          gsap.set(topPath, { strokeDasharray: len, strokeDashoffset: len });
          gsap.to(topPath, {
            strokeDashoffset: 0,
            ease: "none",
            scrollTrigger: {
              trigger: "#chapter-tangle",
              start: "top 95%",
              end: "bottom 40%",
              scrub: 0.5,
            },
          });
        }
      }

      // Bottom thread scrub (Chapter 6 -> Chapter 7)
      const botPath = bottomThreadRef.current;
      if (botPath) {
        const len = botPath.getTotalLength();
        if (reducedMotion) {
          gsap.set(botPath, { strokeDasharray: len, strokeDashoffset: 0 });
        } else {
          gsap.set(botPath, { strokeDasharray: len, strokeDashoffset: len });
          gsap.to(botPath, {
            strokeDashoffset: 0,
            ease: "none",
            scrollTrigger: {
              trigger: "#chapter-proof",
              start: "top 80%",
              end: "#chapter-begin top 35%",
              scrub: 0.5,
            },
          });
        }
      }

      // Scrubbed paper-lift physics for real atelier photo cutouts (editorial magazine feel)
      if (!reducedMotion) {
        gsap.utils.toArray<HTMLElement>("[data-paper-lift='true']").forEach((card) => {
          const initialTilt = Number(card.dataset.tilt ?? "0");
          gsap.fromTo(
            card,
            { y: 20, scale: 0.95, rotation: initialTilt * 1.45 },
            {
              y: 0,
              scale: 1,
              rotation: initialTilt,
              ease: "power2.out",
              scrollTrigger: {
                trigger: card,
                start: "top 92%",
                end: "top 55%",
                scrub: 0.7,
              },
            }
          );
        });
      }

      // Desktop pinned horizontal track for Chapters 2-5
      const mm = gsap.matchMedia();
      mm.add("(min-width: 1024px) and (prefers-reduced-motion: no-preference)", () => {
        const wrapper = trackWrapperRef.current;
        const track = trackInnerRef.current;
        const horizPath = horizThreadRef.current;
        const needle = horizNeedleRef.current;
        if (!wrapper || !track) return;

        const pathLen = horizPath ? horizPath.getTotalLength() : 0;
        if (horizPath && pathLen > 0) {
          gsap.set(horizPath, { strokeDasharray: pathLen, strokeDashoffset: pathLen });
        }

        const getShift = () => Math.max(0, track.scrollWidth - window.innerWidth);

        const tween = gsap.to(track, {
          x: () => -getShift(),
          ease: "none",
          scrollTrigger: {
            trigger: wrapper,
            pin: true,
            scrub: 0.65,
            anticipatePin: 1,
            invalidateOnRefresh: true,
            end: () => `+=${Math.max(1200, getShift())}`,
            onUpdate: (self) => {
              trackTriggerRef.current = self;
              const p = self.progress;

              // Continuous horizontal thread draw + needle tip motion
              if (horizPath && pathLen > 0) {
                horizPath.style.strokeDashoffset = String(pathLen * (1 - p));
                if (needle) {
                  const dist = p * pathLen;
                  const pt = horizPath.getPointAtLength(dist);
                  const ahead = horizPath.getPointAtLength(Math.min(pathLen, dist + 2));
                  const angle = (Math.atan2(ahead.y - pt.y, ahead.x - pt.x) * 180) / Math.PI;
                  needle.setAttribute(
                    "transform",
                    `translate(${pt.x.toFixed(1)}, ${pt.y.toFixed(1)}) rotate(${angle.toFixed(1)})`
                  );
                }
              }

              const panelIdx = Math.min(3, Math.floor(p * 3.99));
              setActiveChapter(1 + panelIdx);

              if (!rollerLockedRef.current && p <= 0.34) {
                setRollerProgress(Math.min(1, Math.max(0.1, p / 0.28)));
              }

              if (!sealLockedRef.current && p >= 0.7) {
                const local = (p - 0.7) / 0.3;
                setSealStitched(local < 0.52 || local > 0.85);
              }
            },
          },
        });

        trackTriggerRef.current = tween.scrollTrigger ?? null;

        // Subtle prop-only parallax (~12px, never on text)
        gsap.utils.toArray<HTMLElement>("[data-parallax='12']").forEach((el) => {
          gsap.to(el, {
            y: -12,
            ease: "none",
            scrollTrigger: {
              trigger: el,
              start: "top bottom",
              end: "bottom top",
              scrub: true,
            },
          });
        });

        // Pointer-reactive micro-depth on workbench floats via gsap.quickTo
        const floats = gsap.utils.toArray<HTMLElement>("[data-desk-float]").map((el) => ({
          dir: Number(el.dataset.deskFloat ?? "1"),
          xTo: gsap.quickTo(el, "x", { duration: 0.45, ease: "power2.out" }),
          yTo: gsap.quickTo(el, "y", { duration: 0.45, ease: "power2.out" }),
        }));

        const handlePointerMove = (e: PointerEvent) => {
          if (floats.length === 0) return;
          const nx = e.clientX / Math.max(1, window.innerWidth) - 0.5;
          const ny = e.clientY / Math.max(1, window.innerHeight) - 0.5;
          for (const item of floats) {
            item.xTo(nx * 14 * item.dir);
            item.yTo(ny * 10 * item.dir);
          }
        };

        window.addEventListener("pointermove", handlePointerMove, { passive: true });
        cleanupPointerParallax = () => {
          window.removeEventListener("pointermove", handlePointerMove);
        };

        return () => {
          trackTriggerRef.current = null;
          cleanupPointerParallax?.();
          cleanupPointerParallax = null;
        };
      });

      // Vertical active chapter tracking
      STORY_CHAPTERS.forEach((ch, idx) => {
        const el = document.getElementById(ch.id);
        if (!el) return;
        ScrollTrigger.create({
          trigger: el,
          start: "top 55%",
          end: "bottom 45%",
          onEnter: () => setActiveChapter(idx),
          onEnterBack: () => setActiveChapter(idx),
        });
      });

      // Chapter 6 woven bar reveal
      if (!reducedMotion) {
        gsap.from(".proof-bar", {
          scaleX: 0,
          transformOrigin: "left center",
          duration: 0.7,
          stagger: 0.12,
          ease: "power2.out",
          scrollTrigger: {
            trigger: "#chapter-proof",
            start: "top 72%",
            once: true,
          },
        });
      }
    }, rootRef);

    document.fonts?.ready.then(() => {
      ScrollTrigger.refresh();
    });

    return () => {
      cleanupPointerParallax?.();
      ctx.revert();
      gsap.ticker.remove(tick);
      lenis.destroy();
      lenisRef.current = null;
    };
  }, []);

  const jumpToChapter = (index: number, id: string) => {
    const lenis = lenisRef.current;
    const st = trackTriggerRef.current;
    const isDesktop = window.innerWidth >= 1024;

    if (isDesktop && st && index >= 1 && index <= 4) {
      const panelOffset = (index - 1) / 3;
      const targetY = st.start + panelOffset * (st.end - st.start);
      if (lenis) {
        lenis.scrollTo(targetY);
      } else {
        window.scrollTo({ top: targetY, behavior: "smooth" });
      }
      return;
    }

    const target = document.getElementById(id);
    if (!target) return;
    if (lenis) {
      lenis.scrollTo(target);
    } else {
      target.scrollIntoView({ behavior: "smooth" });
    }
  };

  return (
    <div ref={rootRef} className="relative">
      <NeedlePreloader />

      {/* Left-edge slim scroll spool (desktop xl+) */}
      <aside
        aria-hidden="true"
        className="pointer-events-none fixed left-4 top-1/2 z-30 hidden -translate-y-1/2 flex-col items-center gap-1.5 xl:flex"
      >
        <div className="h-2.5 w-6 rounded-sm border-2 border-ink bg-paper" />
        <div className="relative h-36 w-2.5 overflow-hidden border-x-2 border-ink bg-paper">
          <div
            className="w-full bg-apricot"
            style={{
              height: `${Math.max(8, Math.round(scrollRatio * 100))}%`,
              borderBottom: "2px solid var(--apricot-deep)",
            }}
          />
        </div>
        <div className="h-2.5 w-6 rounded-sm border-2 border-ink bg-paper" />
        <span className="font-mono text-[10px] text-ink/75">
          {Math.round(scrollRatio * 100)}%
        </span>
      </aside>

      {/* Top Navigation Header */}
      <header className="relative z-20 mx-auto flex max-w-6xl items-center justify-between gap-3 px-4 py-4 sm:px-6 md:px-10 md:py-5">
        <Link
          href="/"
          className="inline-flex shrink-0 items-center gap-2.5 whitespace-nowrap font-serif text-2xl text-ink"
        >
          <NeedleSvg className="h-7 w-7 shrink-0" />
          <span>Lifelint</span>
        </Link>
        <div className="flex shrink-0 items-center gap-4 sm:gap-5">
          <StitchedLink href="#chapter-proof" className="hidden text-sm sm:inline-block">
            See the proof
          </StitchedLink>
          <Button href="/app" tone="primary" size="sm" className="shrink-0">
            Open the Loom
          </Button>
        </div>
      </header>

      <main id="main-content">
        {/* Chapter 0: Hero */}
        <section className="relative mx-auto max-w-6xl px-6 pb-24 pt-2 md:px-10 md:pb-28 md:pt-6">
          <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-12 lg:gap-10">
            <div className="lg:col-span-6">
              <KineticHeadline
                as="h1"
                scope="hero"
                text="Your promises are threads. Lifelint finds the ones about to snag."
                className="font-serif text-[clamp(2.35rem,4.5vw,4.35rem)] leading-[1.03] tracking-[-0.02em] text-ink"
              />
              <p className="mt-4 max-w-[60ch] text-base leading-[1.6] text-ink/85 md:mt-5 md:text-lg">
                It reads your mail and calendar, checks that your commitments add up, and fixes
                what doesn&apos;t as patches you can review and undo.
              </p>

              <div className="mt-6 flex flex-wrap items-center gap-4">
                <Button href="/app" tone="primary">
                  Open the Loom
                </Button>
                <SpoolMeter score={loom.score} />
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-3">
                <CareLabel tone="turmeric">
                  {loom.violations.length} SNAGS FOUND · SCORE {loom.score}
                </CareLabel>
                <span className="font-mono text-xs text-ink/75">
                  Scroll to follow the thread
                </span>
              </div>
            </div>

            <div className="relative lg:col-span-6">
              <div className="rounded-xl border-2 border-ink bg-paper/85 p-4 shadow-print">
                <ThreadCanvas snagLabels={snagLabels} />
              </div>

              {/* Layered editorial studio photograph swatch tucked neatly on desktop */}
              <div className="pointer-events-none mt-4 hidden lg:block lg:absolute lg:-bottom-6 lg:right-4 lg:mt-0 lg:w-44">
                <AtelierFlatlayCard
                  src="/images/atelier-hero-swatch.jpg"
                  alt="Overhead tailor swatch with apricot spools and vintage brass shears"
                  caption="Meera · 8 open threads"
                  tiltDeg={-2.2}
                  priority
                />
              </div>
            </div>
          </div>
        </section>

        <PinkingDivider seed={7} />

        {/* Chapter 1: The tangle (Vertical top continuous warm persimmon thread) */}
        <ChapterShell
          id="chapter-tangle"
          className="mx-auto max-w-6xl px-6 py-16 md:px-10 md:py-24"
        >
          <svg
            viewBox="0 0 1200 180"
            className="pointer-events-none mx-auto mb-6 hidden h-20 w-full md:block"
            fill="none"
            aria-hidden="true"
          >
            <path
              ref={topThreadRef}
              d="M 140 0 C 140 90, 520 55, 580 115 C 625 160, 740 70, 1080 155"
              stroke="var(--apricot-deep)"
              strokeWidth="3.2"
              strokeLinecap="round"
            />
            <circle cx="580" cy="115" r="7" fill="var(--snag)" stroke="var(--ink)" strokeWidth="2" />
          </svg>

          <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12">
            <div className="lg:col-span-5">
              <div className="font-mono text-xs text-apricot-deep">01 · The tangle</div>
              <KineticHeadline
                text="You said Friday. Your calendar said nothing."
                className="mt-2 font-serif text-4xl leading-[1.06] tracking-[-0.02em] text-ink md:text-5xl"
              />
              <p className="mt-4 max-w-[54ch] text-base text-ink/85 md:text-lg">
                A promised logo pack sits buried in a mail thread while Wednesday afternoon is
                double-booked. Scattered tools never cross-check each other.
              </p>
            </div>
            <div className="lg:col-span-7">
              <TangleWorkbench violations={loom.violations} />
            </div>
          </div>
        </ChapterShell>

        <PinkingDivider seed={23} />

        {/* Chapters 2-5: Desktop pinned horizontal track; Mobile & reduced-motion vertical stack */}
        <div ref={trackWrapperRef} className="relative overflow-hidden bg-cotton">
          <div
            ref={trackInnerRef}
            className="relative flex flex-col lg:w-[400vw] lg:flex-row motion-reduce:lg:w-full motion-reduce:lg:flex-col"
          >
            {/* Continuous warm persimmon thread across all 4 horizontal chapters on desktop */}
            <svg
              viewBox="0 0 4000 640"
              preserveAspectRatio="none"
              className="pointer-events-none absolute inset-0 z-0 hidden h-full w-full lg:block motion-reduce:lg:hidden"
              fill="none"
              aria-hidden="true"
            >
              <path
                ref={horizThreadRef}
                d="M 0 340 C 320 340, 420 260, 620 290 C 860 326, 1040 410, 1340 310 C 1640 210, 1850 390, 2280 345 C 2540 318, 2750 270, 3050 325 C 3340 375, 3620 285, 4000 325"
                stroke="var(--apricot-deep)"
                strokeWidth="4"
                strokeLinecap="round"
                opacity="0.72"
              />
              <g ref={horizNeedleRef} transform="translate(0, 340)">
                <path
                  d="M -28 -3 L 8 0 L -28 3 Z"
                  fill="var(--paper)"
                  stroke="var(--ink)"
                  strokeWidth="1.8"
                />
                <circle cx="-18" cy="0" r="2" fill="var(--apricot-deep)" />
              </g>
            </svg>

            {/* Chapter 2: The inspection */}
            <ChapterShell
              id="chapter-roller"
              className="relative z-10 flex w-full shrink-0 items-center px-6 py-14 lg:min-h-screen lg:w-[100vw] lg:px-16 lg:pb-28 lg:pt-12 motion-reduce:lg:min-h-0 motion-reduce:lg:w-full motion-reduce:lg:py-16"
            >
              <div className="mx-auto grid w-full max-w-6xl grid-cols-1 items-center gap-10 lg:grid-cols-12">
                <div className="lg:col-span-5">
                  <div className="font-mono text-xs text-apricot-deep">02 · The inspection</div>
                  <h2 className="mt-2 font-serif text-4xl leading-[1.06] tracking-[-0.02em] text-ink md:text-5xl">
                    Lint roller on. {countWord(loom.violations.length)} things are about to come
                    loose.
                  </h2>
                  <p className="mt-4 max-w-[52ch] text-base text-ink/85 md:text-lg">
                    One sweep compares every promise, deadline, renewal, and travel gap against your
                    actual calendar.
                  </p>
                </div>
                <div className="lg:col-span-7">
                  <InspectionWorkbench
                    violations={loom.violations}
                    progress={rollerProgress}
                    onProgressChange={(next) => {
                      setRollerUserLocked(true);
                      setRollerProgress(next);
                    }}
                    onAnnounce={announce}
                  />
                </div>
              </div>
            </ChapterShell>

            {/* Chapter 3: The pattern */}
            <ChapterShell
              id="chapter-pattern"
              className="relative z-10 flex w-full shrink-0 items-center px-6 py-14 lg:min-h-screen lg:w-[100vw] lg:px-16 lg:pb-28 lg:pt-12 motion-reduce:lg:min-h-0 motion-reduce:lg:w-full motion-reduce:lg:py-16"
            >
              <div className="mx-auto grid w-full max-w-6xl grid-cols-1 items-center gap-10 lg:grid-cols-12">
                <div className="lg:col-span-5">
                  <div className="font-mono text-xs text-apricot-deep">03 · The pattern</div>
                  <h2 className="mt-2 font-serif text-4xl leading-[1.06] tracking-[-0.02em] text-ink md:text-5xl">
                    Rules that should always hold: every deadline has time set aside. No two
                    obligations overlap.
                  </h2>
                  <p className="mt-4 max-w-[52ch] text-base text-ink/85 md:text-lg">
                    Plain rules form the cutting pattern for your week, so silent drift surfaces
                    before anything breaks.
                  </p>
                </div>
                <div className="lg:col-span-7">
                  <PatternWorkbench />
                </div>
              </div>
            </ChapterShell>

            {/* Chapter 4: The patch */}
            <ChapterShell
              id="chapter-patch"
              className="relative z-10 flex w-full shrink-0 items-center px-6 py-14 lg:min-h-screen lg:w-[100vw] lg:px-16 lg:pb-28 lg:pt-12 motion-reduce:lg:min-h-0 motion-reduce:lg:w-full motion-reduce:lg:py-16"
            >
              <div className="mx-auto grid w-full max-w-6xl grid-cols-1 items-center gap-10 lg:grid-cols-12">
                <div className="lg:col-span-5">
                  <div className="font-mono text-xs text-apricot-deep">04 · The patch</div>
                  <h2 className="mt-2 font-serif text-4xl leading-[1.06] tracking-[-0.02em] text-ink md:text-5xl">
                    Each fix is a patch. We test it on a copy of your week before you see it.
                  </h2>
                  <p className="mt-4 max-w-[52ch] text-base text-ink/85 md:text-lg">
                    Lifelint moves as little of your calendar as possible and verifies zero new snags
                    appear.
                  </p>
                </div>
                <div className="lg:col-span-7">
                  <PatchWorkbench
                    patch={primaryPatch}
                    attached={patchAttached}
                    onAttachChange={setPatchAttached}
                    onAnnounce={announce}
                  />
                </div>
              </div>
            </ChapterShell>

            {/* Chapter 5: The seal */}
            <ChapterShell
              id="chapter-seal"
              className="relative z-10 flex w-full shrink-0 items-center px-6 py-14 lg:min-h-screen lg:w-[100vw] lg:px-16 lg:pb-28 lg:pt-12 motion-reduce:lg:min-h-0 motion-reduce:lg:w-full motion-reduce:lg:py-16"
            >
              <div className="mx-auto grid w-full max-w-6xl grid-cols-1 items-center gap-10 lg:grid-cols-12">
                <div className="lg:col-span-5">
                  <div className="font-mono text-xs text-apricot-deep">05 · The seal</div>
                  <h2 className="mt-2 font-serif text-4xl leading-[1.06] tracking-[-0.02em] text-ink md:text-5xl">
                    Merge when you&apos;re ready. Undo when you&apos;re not. Sends wait 20 seconds.
                  </h2>
                  <p className="mt-4 max-w-[52ch] text-base text-ink/85 md:text-lg">
                    Every calendar change reverses cleanly with the seam ripper, and outgoing email
                    pauses in a settle window.
                  </p>
                </div>
                <div className="lg:col-span-7">
                  <SealWorkbench
                    patch={primaryPatch}
                    stitched={sealStitched}
                    onStitchChange={(next) => {
                      setSealUserLocked(true);
                      setSealStitched(next);
                    }}
                    onAnnounce={announce}
                  />
                </div>
              </div>
            </ChapterShell>
          </div>
        </div>

        <PinkingDivider seed={41} />

        {/* Chapter 6: The proof (Woven light-orange apricot cloth section) */}
        <ChapterShell
          id="chapter-proof"
          className="mx-auto max-w-6xl px-6 pb-36 pt-5 md:px-10 md:pb-40 md:pt-6"
        >
          <ProofChart summary={evalSummary} />
        </ChapterShell>

        <PinkingDivider seed={67} />

        {/* Editorial studio flat-lay triptych showcasing tactile craft photos */}
        <AtelierCraftStrip />

        <PinkingDivider seed={89} />

        {/* Chapter 7: Begin */}
        <ChapterShell id="chapter-begin" className="pb-32 pt-10">
          <Marquee />

          <div className="mx-auto max-w-4xl px-6 pt-14 text-center md:px-10">
            <svg
              viewBox="0 0 240 80"
              className="mx-auto hidden h-16 w-48 md:block"
              fill="none"
              aria-hidden="true"
            >
              <path
                ref={bottomThreadRef}
                d="M 120 0 C 120 35, 80 50, 120 78"
                stroke="var(--apricot-deep)"
                strokeWidth="3.2"
                strokeLinecap="round"
              />
            </svg>

            <FinishedBowProp />

            <div className="mt-4 font-mono text-xs text-apricot-deep">07 · Begin</div>
            <h2 className="mt-2 font-serif text-[clamp(2.5rem,5.4vw,4.6rem)] leading-[1.02] tracking-[-0.02em] text-ink">
              Your week, mended.
            </h2>
            <p className="mx-auto mt-4 max-w-[46ch] text-lg text-ink/85">
              Inspect open snags across your week, review every stitch plan, and merge only what
              feels right.
            </p>

            <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
              <Button href="/app" tone="primary">
                Open the Loom
              </Button>
              <StitchedLink href="#chapter-tangle" className="text-sm">
                Back to the first snag
              </StitchedLink>
            </div>
          </div>
        </ChapterShell>
      </main>

      {/* Polite aria-live toast for interactive workbench changes */}
      <div className="pointer-events-none fixed bottom-4 right-4 z-40 max-w-[calc(100vw-2rem)]">
        <Toast message={liveToast} tone="healed" />
      </div>

      {/* Fixed bottom-left 7 sewing-button navigation (after <main> for clean Tab order) */}
      <SewingButtonNav activeIndex={activeChapter} onSelect={jumpToChapter} />
    </div>
  );
}
