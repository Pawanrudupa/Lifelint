"use client";

import React, { useEffect, useRef, useState } from "react";
import { CareLabel } from "./CareLabel";

const LABELS = [
  "WASH COLD. REVIEW BEFORE MERGING.",
  "THREADS CHECKED AGAINST CALENDAR.",
  "SENDS WAIT 20 SECONDS BY DEFAULT IN THE SETTLE WINDOW.",
  "EVERY MERGE HAS A SEAM RIPPER.",
  "NEVER GUESSES AN UNKNOWN RECIPIENT.",
  "MINIMAL DISPLACEMENT ON YOUR WEEK.",
];

export function Marquee() {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const [inView, setInView] = useState(false);
  const [reducedMotion, setReducedMotion] = useState(false);

  useEffect(() => {
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReducedMotion(mq.matches);
    sync();
    mq.addEventListener("change", sync);
    return () => mq.removeEventListener("change", sync);
  }, []);

  useEffect(() => {
    const el = wrapRef.current;
    if (!el || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        setInView(entries[0]?.isIntersecting ?? false);
      },
      { threshold: 0.01 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  const isRunning = inView && !reducedMotion;

  return (
    <div
      ref={wrapRef}
      data-heavy-active={isRunning ? "true" : "false"}
      className="marquee-wrap w-full overflow-hidden border-y-2 border-ink/20 bg-paper/45 py-5"
    >
      <div
        style={{ animationPlayState: isRunning ? "running" : "paused" }}
        className="marquee-track motion-reduce:w-full motion-reduce:flex-wrap motion-reduce:justify-center motion-reduce:gap-4"
      >
        {[...LABELS, ...LABELS].map((text, idx) => (
          <div key={`${idx}-${text}`} className="mx-3 shrink-0" aria-hidden={idx >= LABELS.length}>
            <CareLabel tone={idx % 2 === 0 ? "apricot" : "neutral"}>{text}</CareLabel>
          </div>
        ))}
      </div>
    </div>
  );
}
