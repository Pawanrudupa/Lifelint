"use client";

import React, { useEffect, useRef, useState } from "react";
import dynamic from "next/dynamic";
import gsap from "gsap";
import { ScrollTrigger } from "gsap/ScrollTrigger";
import Lenis from "lenis";
import type { ChangeSet, LoomResponse } from "@contracts/types";
import type { SampledEvalSummary, SampledPatchPreviewResponse } from "@/lib/types";
import { AtelierBackdrop } from "@/components/AtelierBackdrop";
import { Marquee } from "@/components/Marquee";
import { PinkingDivider } from "@/components/RisoIllustrations";
import { SpoolMeter } from "@/components/SpoolMeter";
import { ThreadCanvas } from "@/components/ThreadCanvas";
import { Toast } from "@/components/Toast";
import { Button } from "@/components/ui/Button";
import { StitchedLink } from "@/components/ui/StitchedLink";
import { computeScrollWashOpacity } from "@/lib/motion-pack";
import { AtelierCraftStrip } from "./AtelierCraftStrip";
import { AtelierFlatlayCard } from "./AtelierFlatlayCard";
import { AtelierLedgerStrip } from "./AtelierLedgerStrip";
import { ChapterShell } from "./ChapterShell";
import { KineticHeadline } from "./KineticHeadline";
import { LandingFooter } from "./LandingFooter";
import { NeedlePreloader } from "./NeedlePreloader";
import { ProofChart } from "./ProofChart";
import { SafetyBoundarySection } from "./SafetyBoundarySection";
import { STORY_CHAPTERS } from "./SewingButtonNav";
import { TopAtelierBar } from "./TopAtelierBar";
import {
  FinishedBowProp,
  InspectionWorkbench,
  PatchWorkbench,
  PatternWorkbench,
  SealWorkbench,
  TangleWorkbench,
} from "./WorkbenchScenes";

gsap.registerPlugin(ScrollTrigger);

const SeeASnagSection = dynamic(() =>
  import("./SeeASnagSection").then((mod) => mod.SeeASnagSection)
);
const WeekCompareSection = dynamic(() =>
  import("./WeekCompareSection").then((mod) => mod.WeekCompareSection)
);
const ProductPreviewSection = dynamic(() =>
  import("./ProductPreviewSection").then((mod) => mod.ProductPreviewSection)
);
const PrivacySection = dynamic(() => import("./PrivacySection").then((mod) => mod.PrivacySection));
const ComparisonTableSection = dynamic(() =>
  import("./ComparisonTableSection").then((mod) => mod.ComparisonTableSection)
);
const FaqAccordionSection = dynamic(() =>
  import("./FaqAccordionSection").then((mod) => mod.FaqAccordionSection)
);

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
  primaryPreview: SampledPatchPreviewResponse;
  evalSummary: SampledEvalSummary;
}

export function JourneyTrack({
  loom,
  primaryPatch,
  primaryPreview,
  evalSummary,
}: JourneyTrackProps) {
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
  const scrollWashRef = useRef<HTMLDivElement | null>(null);
  const scrollSpoolFillRef = useRef<HTMLDivElement | null>(null);
  const scrollPctRef = useRef<HTMLSpanElement | null>(null);
  const activeChapterRef = useRef(0);
  const rollerProgressRef = useRef(0.18);
  const sealStitchedRef = useRef(true);

  const [activeChapter, setActiveChapter] = useState(0);
  const [rollerProgress, setRollerProgress] = useState(0.18);
  const [rollerUserLocked, setRollerUserLocked] = useState(false);
  const [patchAttached, setPatchAttached] = useState(false);
  const [sealStitched, setSealStitched] = useState(true);
  const [sealUserLocked, setSealUserLocked] = useState(false);
  const [liveAnnouncement, setLiveAnnouncement] = useState<string | null>(null);
  const [visualToast, setVisualToast] = useState<{ chapter: number; message: string } | null>(null);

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

  useEffect(() => {
    if (visualToast !== null && activeChapter !== visualToast.chapter) {
      setVisualToast(null);
      if (toastTimerRef.current !== null) {
        window.clearTimeout(toastTimerRef.current);
        toastTimerRef.current = null;
      }
    }
  }, [activeChapter, visualToast]);

  useEffect(() => {
    if (visualToast === null) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setVisualToast(null);
        if (toastTimerRef.current !== null) {
          window.clearTimeout(toastTimerRef.current);
          toastTimerRef.current = null;
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [visualToast]);

  const announce = (msg: string, chapter: number) => {
    setLiveAnnouncement(msg);
    setVisualToast({ chapter, message: msg });
    if (toastTimerRef.current !== null) {
      window.clearTimeout(toastTimerRef.current);
    }
    toastTimerRef.current = window.setTimeout(() => {
      setVisualToast(null);
      toastTimerRef.current = null;
    }, 6000);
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

    const commitChapter = (idx: number) => {
      if (activeChapterRef.current !== idx) {
        activeChapterRef.current = idx;
        setActiveChapter(idx);
      }
    };

    let cachedMaxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);

    const updateScrollIndicators = () => {
      const ratio = Math.max(0, Math.min(1, window.scrollY / cachedMaxScroll));
      if (scrollWashRef.current) {
        const quantized = Math.round(ratio * 60) / 60;
        const nextOpacity = String(computeScrollWashOpacity(quantized, reducedMotion));
        if (scrollWashRef.current.style.opacity !== nextOpacity) {
          scrollWashRef.current.style.opacity = nextOpacity;
        }
      }
      if (scrollSpoolFillRef.current) {
        scrollSpoolFillRef.current.style.transform = `scaleY(${Math.max(0.08, ratio).toFixed(3)})`;
      }
      if (scrollPctRef.current) {
        const nextPct = `${Math.round(ratio * 100)}%`;
        if (scrollPctRef.current.textContent !== nextPct) {
          scrollPctRef.current.textContent = nextPct;
        }
      }
    };

    const refreshMaxScroll = () => {
      cachedMaxScroll = Math.max(1, document.documentElement.scrollHeight - window.innerHeight);
      cachedSectionBounds = null;
    };

    const syncActiveSection = () => {
      const st = trackTriggerRef.current;
      const isDesktopPin = window.innerWidth >= 1024 && !reducedMotion && st !== null;
      const y = window.scrollY;
      const atBottom = y >= cachedMaxScroll - 24;

      if (atBottom) {
        commitChapter(STORY_CHAPTERS.length - 1);
        return;
      }

      if (isDesktopPin && st) {
        if (y >= st.start && y <= st.end + 2) {
          const p = (y - st.start) / Math.max(1, st.end - st.start);
          const panelIdx = Math.min(3, Math.floor(Math.max(0, Math.min(1, p)) * 3.99));
          commitChapter(1 + panelIdx);
          return;
        }
        if (y < st.start) {
          commitChapter(0);
          return;
        }
      }

      const targets: Array<{ id: string; idx: number }> = [
        { id: "chapter-hero", idx: 0 },
        { id: "chapter-tangle", idx: 0 },
        ...(isDesktopPin
          ? []
          : [
              { id: "chapter-roller", idx: 1 },
              { id: "chapter-pattern", idx: 2 },
              { id: "chapter-patch", idx: 3 },
              { id: "chapter-seal", idx: 4 },
            ]),
        { id: "chapter-proof", idx: 5 },
        { id: "workbench-gallery", idx: 5 },
        { id: "chapter-safety", idx: 6 },
        { id: "chapter-begin", idx: 7 },
      ];

      const viewTop = 88;
      const viewBottom = window.innerHeight;
      let bestIdx = 0;
      let bestVisible = -1;

      for (const item of targets) {
        const el = document.getElementById(item.id);
        if (!el) continue;
        const rect = el.getBoundingClientRect();
        const visible = Math.max(
          0,
          Math.min(rect.bottom, viewBottom) - Math.max(rect.top, viewTop)
        );
        if (visible > bestVisible) {
          bestVisible = visible;
          bestIdx = item.idx;
        }
      }
      commitChapter(bestIdx);
    };

    let scrollRafId = 0;
    let cachedSectionBounds: Array<{ top: number; bottom: number; idx: number }> | null = null;
    const syncScrollFrame = () => {
      scrollRafId = 0;
      updateScrollIndicators();
      const st = trackTriggerRef.current;
      const isDesktopPin = window.innerWidth >= 1024 && !reducedMotion && st !== null;
      const y = window.scrollY;
      const atBottom = y >= cachedMaxScroll - 24;

      if (atBottom) {
        commitChapter(STORY_CHAPTERS.length - 1);
        return;
      }

      if (isDesktopPin && st) {
        if (y >= st.start && y <= st.end + 2) {
          const p = (y - st.start) / Math.max(1, st.end - st.start);
          const panelIdx = Math.min(3, Math.floor(Math.max(0, Math.min(1, p)) * 3.99));
          commitChapter(1 + panelIdx);
          return;
        }
        if (y < st.start) {
          commitChapter(0);
          return;
        }
      }

      if (!cachedSectionBounds) {
        const ids: Array<{ id: string; idx: number }> = [
          { id: "chapter-hero", idx: 0 },
          { id: "chapter-tangle", idx: 0 },
          ...(isDesktopPin
            ? []
            : [
                { id: "chapter-roller", idx: 1 },
                { id: "chapter-pattern", idx: 2 },
                { id: "chapter-patch", idx: 3 },
                { id: "chapter-seal", idx: 4 },
              ]),
          { id: "chapter-proof", idx: 5 },
          { id: "workbench-gallery", idx: 5 },
          { id: "chapter-safety", idx: 6 },
          { id: "chapter-begin", idx: 7 },
        ];
        cachedSectionBounds = ids
          .map((item) => {
            const el = document.getElementById(item.id);
            if (!el) return null;
            const rect = el.getBoundingClientRect();
            return { top: rect.top + y, bottom: rect.bottom + y, idx: item.idx };
          })
          .filter((x): x is { top: number; bottom: number; idx: number } => x !== null);
      }

      const viewTop = y + 88;
      const viewBottom = y + window.innerHeight;
      let bestIdx = 0;
      let bestVisible = -1;

      for (const item of cachedSectionBounds) {
        const visible = Math.max(
          0,
          Math.min(item.bottom, viewBottom) - Math.max(item.top, viewTop)
        );
        if (visible > bestVisible) {
          bestVisible = visible;
          bestIdx = item.idx;
        }
      }
      commitChapter(bestIdx);
    };

    const scheduleScrollSync = () => {
      if (scrollRafId !== 0) return;
      scrollRafId = window.requestAnimationFrame(syncScrollFrame);
    };

    const handleLenisScroll = () => {
      ScrollTrigger.update();
      scheduleScrollSync();
    };

    updateScrollIndicators();
    lenis.on("scroll", handleLenisScroll);
    window.addEventListener("scroll", scheduleScrollSync, { passive: true });
    window.addEventListener("resize", refreshMaxScroll, { passive: true });

    const tick = (time: number) => {
      lenis.raf(time * 1000);
    };
    gsap.ticker.add(tick);
    gsap.ticker.lagSmoothing(0);

    let cleanupPointerParallax: (() => void) | null = null;

    const ctx = gsap.context(() => {
      /*
       * HEAVY ANIMATION BUDGET (at most 2 heavy animations active at any scroll position):
       * 1. Active in-viewport continuous visual (Hero ThreadCanvas, TopAtelierBar marquee, or Ch 7 Marquee;
       *    all three pause via IntersectionObserver when outside the viewport).
       * 2. Active scroll-scrubbed stage (desktop Ch 2-5 pinned horizontal Loom track OR visible 9-tile shatter scrub).
       * All text reveals below use transform-only slides with opacity fixed at 1 to protect contrast.
       */
      if (!reducedMotion) {
        // Hero masked typography reveal (transform-only inside overflow-hidden clip; opacity stays 1)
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

        // Scroll-triggered subtle rise across vertical bands (opacity stays 1 for WCAG contrast)
        gsap.utils.toArray<HTMLElement>("[data-scroll-reveal='text']").forEach((el) => {
          gsap.fromTo(
            el,
            { y: 16 },
            {
              y: 0,
              duration: 0.55,
              ease: "power3.out",
              clearProps: "transform",
              scrollTrigger: {
                trigger: el,
                start: "top 90%",
                toggleActions: "play none none reverse",
              },
            }
          );
        });

        // Break studio photographs into 9 pieces when scrolling in, snapping seamlessly together
        gsap.utils.toArray<HTMLElement>("[data-shatter-card='true']").forEach((card) => {
          const tiles = card.querySelectorAll<HTMLElement>("[data-shatter-tile='true']");
          if (tiles.length === 0) return;

          gsap.fromTo(
            tiles,
            {
              x: (_i, target) => Number((target as HTMLElement).dataset.dx ?? "0"),
              y: (_i, target) => Number((target as HTMLElement).dataset.dy ?? "0"),
              rotation: (_i, target) => Number((target as HTMLElement).dataset.rot ?? "0"),
              scale: 0.84,
              opacity: 0.72,
            },
            {
              x: 0,
              y: 0,
              rotation: 0,
              scale: 1,
              opacity: 1,
              ease: "power2.out",
              stagger: { each: 0.02, from: "center" },
              scrollTrigger: {
                trigger: card,
                start: "top 96%",
                end: "top 48%",
                scrub: 0.75,
              },
            }
          );
        });

        // Scrubbed paper-lift physics for photo mounts
        gsap.utils.toArray<HTMLElement>("[data-paper-lift='true']").forEach((card) => {
          const initialTilt = Number(card.dataset.tilt ?? "0");
          gsap.fromTo(
            card,
            { y: 22, scale: 0.95, rotation: initialTilt * 1.4 },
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
            onToggle: (self) => {
              wrapper.dataset.heavyActive = self.isActive ? "true" : "false";
            },
            onUpdate: (self) => {
              trackTriggerRef.current = self;
              const p = self.progress;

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

              if (self.isActive) {
                const panelIdx = Math.min(3, Math.floor(p * 3.99));
                commitChapter(1 + panelIdx);
              } else {
                syncActiveSection();
              }

              if (!rollerLockedRef.current && p <= 0.34) {
                const nextProgress = Math.min(1, Math.max(0.1, p / 0.28));
                if (Math.abs(nextProgress - rollerProgressRef.current) >= 0.02) {
                  rollerProgressRef.current = nextProgress;
                  setRollerProgress(nextProgress);
                }
              }

              if (!sealLockedRef.current && p >= 0.7) {
                const local = (p - 0.7) / 0.3;
                const nextSeal = local < 0.52 || local > 0.85;
                if (nextSeal !== sealStitchedRef.current) {
                  sealStitchedRef.current = nextSeal;
                  setSealStitched(nextSeal);
                }
              }
            },
          },
        });

        trackTriggerRef.current = tween.scrollTrigger ?? null;

        // Horizontal-scrolled text rise reveals inside panels 3-5 (opacity stays 1)
        gsap.utils.toArray<HTMLElement>("[data-horiz-text='true']").forEach((el) => {
          gsap.fromTo(
            el,
            { y: 16 },
            {
              y: 0,
              duration: 0.55,
              ease: "power2.out",
              clearProps: "transform",
              scrollTrigger: {
                trigger: el,
                containerAnimation: tween,
                start: "left 85%",
                toggleActions: "play none none reverse",
              },
            }
          );
        });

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

        // Pointer-reactive micro-depth on workbench floats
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
          wrapper.dataset.heavyActive = "false";
          trackTriggerRef.current = null;
          cleanupPointerParallax?.();
          cleanupPointerParallax = null;
        };
      });

      // Chapter 6 woven bar reveal (only when real eval bars exist)
      if (!reducedMotion && document.querySelectorAll(".proof-bar").length > 0) {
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
      refreshMaxScroll();
      syncScrollFrame();
    });

    return () => {
      if (scrollRafId !== 0) {
        window.cancelAnimationFrame(scrollRafId);
      }
      window.removeEventListener("scroll", scheduleScrollSync);
      window.removeEventListener("resize", refreshMaxScroll);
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
    const isReduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const isDesktop = window.innerWidth >= 1024 && !isReduced;

    if (isDesktop && st && index >= 1 && index <= 4) {
      const panelTargets = [0.04, 0.34, 0.64, 0.98];
      const panelOffset = panelTargets[index - 1] ?? 0.04;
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
      lenis.scrollTo(target, { offset: -96 });
    } else {
      target.scrollIntoView({ behavior: "smooth" });
    }
  };

  return (
    <div ref={rootRef} className="relative">
      <div
        ref={scrollWashRef}
        data-scroll-wash="true"
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 bg-apricot-wash will-change-[opacity]"
        style={{ opacity: 0, contain: "strict", transform: "translateZ(0)" }}
      />
      <AtelierBackdrop />
      <NeedlePreloader />

      {/* Left-edge slim scroll spool (desktop xl+) */}
      <aside
        aria-hidden="true"
        className="pointer-events-none fixed left-4 top-1/2 z-30 hidden -translate-y-1/2 flex-col items-center gap-1.5 xl:flex"
      >
        <div className="h-2.5 w-6 rounded-sm border-2 border-ink bg-paper" />
        <div className="relative h-36 w-2.5 overflow-hidden border-x-2 border-ink bg-paper">
          <div
            ref={scrollSpoolFillRef}
            className="h-full w-full origin-top bg-apricot"
            style={{
              transform: "scaleY(0.08)",
              borderBottom: "2px solid var(--apricot-deep)",
            }}
          />
        </div>
        <div className="h-2.5 w-6 rounded-sm border-2 border-ink bg-paper" />
        <span ref={scrollPctRef} className="font-mono text-xs text-ink/75">
          0%
        </span>
      </aside>

      {/* Top Ticker Ribbon + Enlarged Floating Pill Navigation Panel */}
      <TopAtelierBar
        activeIndex={activeChapter}
        onSelect={jumpToChapter}
        violationCount={loom.violations.length}
        score={loom.score}
      />

      <main id="main-content" className="relative z-10">
        {/* Chapter 0: Hero */}
        <section id="chapter-hero" className="relative mx-auto max-w-6xl px-6 pb-12 pt-6 md:px-10">
          <div className="grid grid-cols-1 items-center gap-8 lg:grid-cols-12 lg:gap-10">
            <div className="lg:col-span-7">
              <div className="mb-3 inline-flex flex-wrap items-center gap-2 rounded-full border border-ink bg-paper px-2.5 py-1 shadow-print">
                <span className="rounded-full bg-apricot-wash px-2.5 py-0.5 font-mono text-xs font-semibold uppercase tracking-wider text-ink">
                  SAMPLE WEEK
                </span>
                <span className="pr-2 font-mono text-xs uppercase tracking-wider text-ink/85">
                  {loom.violations.length} SNAGS · HEALTH {loom.score} / 100
                </span>
              </div>

              <KineticHeadline
                as="h1"
                scope="hero"
                text="Your promises are threads. Lifelint finds the ones about to snag."
                className="font-serif text-[clamp(2.25rem,4.45vw,6rem)] leading-[1.02] tracking-[-0.02em] text-ink"
              />
              <p className="mt-3 max-w-[60ch] text-base leading-[1.6] text-ink/85 md:text-lg">
                It reads your mail and calendar, checks that your commitments add up, and fixes what
                doesn&apos;t as reviewable changes you can undo.
              </p>

              <div className="mt-5 flex flex-wrap items-center gap-3.5">
                <Button href="/app" tone="primary" magnetic viewTransition>
                  Open the Loom
                </Button>
                <Button href="#chapter-roller" tone="paper">
                  Run inspection
                </Button>
              </div>

              <div className="mt-4 flex flex-wrap items-center gap-3">
                <SpoolMeter score={loom.score} />
                <span className="rounded border border-ink bg-apricot px-2.5 py-1 font-mono text-xs font-semibold uppercase tracking-[0.08em] text-ink">
                  TESTED ON A COPY FIRST
                </span>
              </div>
            </div>

            <div className="relative lg:col-span-5">
              <div className="hover-card-lift rounded-xl border-2 border-ink bg-paper/90 p-4 shadow-print">
                <ThreadCanvas snagLabels={snagLabels} />
              </div>

              {/* Layered editorial studio photograph swatch tucked neatly on desktop */}
              <div className="pointer-events-none mt-4 hidden lg:block lg:absolute lg:-bottom-6 lg:right-3 lg:mt-0 lg:w-44">
                <AtelierFlatlayCard
                  photo="atelier-hero-swatch"
                  slot="hero"
                  alt="Overhead tailor swatch with apricot spools and vintage brass shears"
                  caption="Sample week · Meera"
                  tiltDeg={-2.2}
                  priority
                  interactive={false}
                />
              </div>
            </div>
          </div>
        </section>

        {/* Sample week ledger strip */}
        <AtelierLedgerStrip loom={loom} />

        <PinkingDivider seed={7} />

        {/* Chapter 1: The tangle (Vertical top continuous warm persimmon thread) */}
        <ChapterShell
          id="chapter-tangle"
          className="mx-auto max-w-6xl scroll-mt-24 px-6 py-6 md:px-10"
        >
          <svg
            viewBox="0 0 1200 140"
            className="pointer-events-none mx-auto mb-3 hidden h-12 w-full md:block"
            fill="none"
            aria-hidden="true"
          >
            <path
              ref={topThreadRef}
              d="M 140 0 C 140 70, 520 40, 580 90 C 625 130, 740 50, 1080 125"
              stroke="var(--apricot-deep)"
              strokeWidth="3.2"
              strokeLinecap="round"
            />
            <circle cx="580" cy="90" r="7" fill="var(--snag)" stroke="var(--ink)" strokeWidth="2" />
          </svg>

          <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12">
            <div data-scroll-reveal="text" className="lg:col-span-5">
              <div className="inline-block rounded-full border border-ink/25 bg-paper px-2.5 py-0.5 font-mono text-xs font-semibold text-apricot-deep">
                01 · The tangle
              </div>
              <h2 className="mt-2 font-serif text-4xl leading-[1.06] tracking-[-0.02em] text-ink md:text-5xl">
                You said Friday. Your calendar said nothing.
              </h2>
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

        <SeeASnagSection />

        <PinkingDivider seed={23} />

        {/* Chapters 2-5: Desktop pinned horizontal track; Mobile & reduced-motion vertical stack */}
        <div ref={trackWrapperRef} className="relative overflow-hidden bg-cotton/75">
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
              className="relative z-10 flex w-full shrink-0 scroll-mt-24 items-center px-6 py-9 lg:min-h-[min(78vh,680px)] lg:w-[100vw] lg:px-16 lg:py-12 motion-reduce:lg:min-h-0 motion-reduce:lg:w-full motion-reduce:lg:py-9"
            >
              <div className="mx-auto grid w-full max-w-6xl grid-cols-1 items-center gap-10 lg:grid-cols-12">
                <div className="lg:col-span-5">
                  <div className="inline-block rounded-full border border-ink/25 bg-paper px-2.5 py-0.5 font-mono text-xs font-semibold text-apricot-deep">
                    02 · The inspection
                  </div>
                  <h2 className="mt-2 font-serif text-4xl leading-[1.06] tracking-[-0.02em] text-ink md:text-5xl">
                    Lint roller on. {countWord(loom.violations.length)} sample snags are about to
                    come loose.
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
                    onAnnounce={(msg) => announce(msg, 1)}
                  />
                  <div
                    data-journey-toast-slot="1"
                    className="mt-3 flex min-h-[42px] items-center justify-end"
                  >
                    <Toast
                      live={false}
                      tone="healed"
                      message={visualToast?.chapter === 1 ? visualToast.message : null}
                    />
                  </div>
                </div>
              </div>
            </ChapterShell>

            {/* Chapter 3: The pattern */}
            <ChapterShell
              id="chapter-pattern"
              className="relative z-10 flex w-full shrink-0 scroll-mt-24 items-center px-6 py-9 lg:min-h-[min(78vh,680px)] lg:w-[100vw] lg:px-16 lg:py-12 motion-reduce:lg:min-h-0 motion-reduce:lg:w-full motion-reduce:lg:py-9"
            >
              <div className="mx-auto grid w-full max-w-6xl grid-cols-1 items-center gap-10 lg:grid-cols-12">
                <div data-horiz-text="true" className="lg:col-span-5">
                  <div className="inline-block rounded-full border border-ink/25 bg-paper px-2.5 py-0.5 font-mono text-xs font-semibold text-apricot-deep">
                    03 · The pattern
                  </div>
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
              className="relative z-10 flex w-full shrink-0 scroll-mt-24 items-center px-6 py-9 lg:min-h-[min(78vh,680px)] lg:w-[100vw] lg:px-16 lg:py-12 motion-reduce:lg:min-h-0 motion-reduce:lg:w-full motion-reduce:lg:py-9"
            >
              <div className="mx-auto grid w-full max-w-6xl grid-cols-1 items-center gap-10 lg:grid-cols-12">
                <div data-horiz-text="true" className="lg:col-span-5">
                  <div className="inline-block rounded-full border border-ink/25 bg-paper px-2.5 py-0.5 font-mono text-xs font-semibold text-apricot-deep">
                    04 · The fix
                  </div>
                  <h2 className="mt-2 font-serif text-4xl leading-[1.06] tracking-[-0.02em] text-ink md:text-5xl">
                    Each change is a verified fix. We test it on a copy of your week before you see
                    it.
                  </h2>
                  <p className="mt-4 max-w-[52ch] text-base text-ink/85 md:text-lg">
                    Lifelint moves as little of your calendar as possible and verifies zero new
                    snags appear.
                  </p>
                </div>
                <div className="lg:col-span-7">
                  <PatchWorkbench
                    patch={primaryPatch}
                    attached={patchAttached}
                    onAttachChange={setPatchAttached}
                    onAnnounce={(msg) => announce(msg, 3)}
                  />
                  <div
                    data-journey-toast-slot="3"
                    className="mt-3 flex min-h-[42px] items-center justify-end"
                  >
                    <Toast
                      live={false}
                      tone="healed"
                      message={visualToast?.chapter === 3 ? visualToast.message : null}
                    />
                  </div>
                </div>
              </div>
            </ChapterShell>

            {/* Chapter 5: The seal */}
            <ChapterShell
              id="chapter-seal"
              className="relative z-10 flex w-full shrink-0 scroll-mt-24 items-center px-6 py-9 lg:min-h-[min(78vh,680px)] lg:w-[100vw] lg:px-16 lg:py-12 motion-reduce:lg:min-h-0 motion-reduce:lg:w-full motion-reduce:lg:py-9"
            >
              <div className="mx-auto grid w-full max-w-6xl grid-cols-1 items-center gap-10 lg:grid-cols-12">
                <div data-horiz-text="true" className="lg:col-span-5">
                  <div className="inline-block rounded-full border border-ink/25 bg-paper px-2.5 py-0.5 font-mono text-xs font-semibold text-apricot-deep">
                    05 · The seal
                  </div>
                  <h2 className="mt-2 font-serif text-4xl leading-[1.06] tracking-[-0.02em] text-ink md:text-5xl">
                    Merge when you&apos;re ready. Undo when you&apos;re not. Sends wait 20 seconds
                    by default.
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
                    onAnnounce={(msg) => announce(msg, 4)}
                  />
                  <div
                    data-journey-toast-slot="4"
                    className="mt-3 flex min-h-[42px] items-center justify-end"
                  >
                    <Toast
                      live={false}
                      tone="healed"
                      message={visualToast?.chapter === 4 ? visualToast.message : null}
                    />
                  </div>
                </div>
              </div>
            </ChapterShell>
          </div>
        </div>

        <PinkingDivider seed={41} />

        {/* Chapter 6: The proof (Woven light-orange apricot cloth section) */}
        <ChapterShell
          id="chapter-proof"
          className="mx-auto max-w-6xl scroll-mt-24 px-6 py-6 md:px-10"
        >
          <ProofChart summary={evalSummary} />
        </ChapterShell>

        <PinkingDivider seed={67} />

        {/* Editorial studio flat-lay triptych with 9-piece shatter scroll & 3D flip */}
        <AtelierCraftStrip />

        <WeekCompareSection preview={primaryPreview} />

        {/* Product preview screenshots in a browser frame with scroll-linked zoom */}
        <ProductPreviewSection />

        {/* Safety boundary comparison panel */}
        <SafetyBoundarySection />

        {/* C3 Trust sections: data flow diagram, comparison table, FAQ */}
        <PrivacySection />

        <ComparisonTableSection />

        <FaqAccordionSection />

        <PinkingDivider seed={89} />

        {/* Chapter 7: Begin */}
        <ChapterShell id="chapter-begin" className="pb-24 pt-6">
          <Marquee />

          <div className="mx-auto max-w-4xl px-6 pt-12 text-center md:px-10">
            <svg
              viewBox="0 0 240 60"
              className="mx-auto mb-2 hidden h-12 w-48 md:block"
              fill="none"
              aria-hidden="true"
            >
              <path
                ref={bottomThreadRef}
                d="M 120 0 C 120 26, 80 38, 120 58"
                stroke="var(--apricot-deep)"
                strokeWidth="3.2"
                strokeLinecap="round"
              />
            </svg>

            <FinishedBowProp />

            <div data-scroll-reveal="text">
              <div className="mt-4 inline-block rounded-full border border-ink/25 bg-paper px-2.5 py-0.5 font-mono text-xs font-semibold text-apricot-deep">
                07 · Begin
              </div>
              <h2 className="mt-2 font-serif text-[clamp(2.5rem,5.4vw,4.6rem)] leading-[1.02] tracking-[-0.02em] text-ink">
                Your week, mended.
              </h2>
              <p className="mx-auto mt-4 max-w-[46ch] text-lg text-ink/85">
                Inspect open snags across your week, review every stitch plan, and merge only what
                feels right.
              </p>
            </div>

            <div className="mt-8 flex flex-wrap items-center justify-center gap-4">
              <Button href="/app" tone="primary" magnetic viewTransition>
                Open the Loom
              </Button>
              <StitchedLink href="#chapter-tangle" className="text-[15px] !text-ink">
                Back to the first snag
              </StitchedLink>
            </div>
          </div>
        </ChapterShell>

        {/* Single polite aria-live announcement path for interactive workbench changes (inside main) */}
        <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
          {liveAnnouncement ?? ""}
        </div>
      </main>

      <LandingFooter />
    </div>
  );
}
