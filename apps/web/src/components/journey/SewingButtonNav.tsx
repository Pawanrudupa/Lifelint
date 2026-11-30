"use client";

import React from "react";
import { ButtonSvg } from "@/components/RisoIllustrations";

export interface ChapterItem {
  id: string;
  label: string;
}

export const STORY_CHAPTERS: ChapterItem[] = [
  { id: "chapter-tangle", label: "tangle" },
  { id: "chapter-roller", label: "roller" },
  { id: "chapter-pattern", label: "pattern" },
  { id: "chapter-patch", label: "patch" },
  { id: "chapter-seal", label: "seal" },
  { id: "chapter-proof", label: "proof" },
  { id: "chapter-safety", label: "safety" },
  { id: "chapter-begin", label: "begin" },
];

export function SewingButtonNav({
  activeIndex,
  onSelect,
}: {
  activeIndex: number;
  onSelect: (index: number, id: string) => void;
}) {
  return (
    <nav
      aria-label="Story chapters"
      className="fixed bottom-4 left-4 z-40 hidden items-center gap-1 rounded-lg border-2 border-ink bg-paper/95 px-2 py-1.5 shadow-print lg:flex"
    >
      {STORY_CHAPTERS.map((ch, idx) => {
        const active = idx === activeIndex;
        return (
          <button
            key={ch.id}
            type="button"
            onClick={() => onSelect(idx, ch.id)}
            aria-current={active ? "step" : undefined}
            aria-label={`Jump to chapter ${idx + 1}: ${ch.label}`}
            className={`group flex flex-col items-center gap-0.5 rounded px-1.5 py-1 text-center transition-transform duration-150 hover:-translate-y-0.5 active:translate-y-0.5 ${
              active ? "bg-apricot-wash/75" : ""
            }`}
          >
            <ButtonSvg className="h-7 w-7" active={active} />
            <span
              className={`font-mono text-[10px] leading-none ${
                active ? "font-semibold text-ink" : "text-ink/75 group-hover:text-ink"
              }`}
            >
              {ch.label}
            </span>
          </button>
        );
      })}
    </nav>
  );
}
