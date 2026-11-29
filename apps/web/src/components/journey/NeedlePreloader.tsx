"use client";

import React, { useEffect, useState } from "react";
import { NeedleSvg } from "@/components/RisoIllustrations";

export function NeedlePreloader() {
  const [visible, setVisible] = useState(false);

  useEffect(() => {
    const reduced = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced) return;
    try {
      if (window.sessionStorage.getItem("lifelint_threaded") === "1") return;
      window.sessionStorage.setItem("lifelint_threaded", "1");
    } catch {
      return;
    }

    setVisible(true);
    const timer = window.setTimeout(() => setVisible(false), 950);
    return () => window.clearTimeout(timer);
  }, []);

  if (!visible) return null;

  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-cotton/90 transition-opacity duration-300"
    >
      <div className="flex flex-col items-center gap-3">
        <div className="flex items-center gap-3">
          <svg viewBox="0 0 120 28" className="h-7 w-28" fill="none">
            <path
              d="M6 14 C34 4, 66 24, 114 14"
              stroke="var(--apricot-deep)"
              strokeWidth="2.8"
              strokeLinecap="round"
            />
          </svg>
          <NeedleSvg className="h-10 w-10 animate-pulse" />
        </div>
        <span className="font-mono text-xs text-ink">Threading your week</span>
      </div>
    </div>
  );
}
