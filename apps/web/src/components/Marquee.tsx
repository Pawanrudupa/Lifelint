import React from "react";
import { CareLabel } from "./CareLabel";

const LABELS = [
  "WASH COLD. REVIEW BEFORE MERGING.",
  "THREADS CHECKED AGAINST CALENDAR.",
  "SENDS WAIT 20 SECONDS IN THE SETTLE WINDOW.",
  "EVERY MERGE HAS A SEAM RIPPER.",
  "NEVER GUESSES AN UNKNOWN RECIPIENT.",
  "MINIMAL DISPLACEMENT ON YOUR WEEK.",
];

export function Marquee() {
  return (
    <div className="marquee-wrap w-full overflow-hidden border-y-2 border-ink/20 bg-paper/45 py-5">
      <div className="marquee-track motion-reduce:flex-wrap motion-reduce:w-full motion-reduce:justify-center motion-reduce:gap-4">
        {[...LABELS, ...LABELS].map((text, idx) => (
          <div
            key={`${idx}-${text}`}
            className="mx-3 shrink-0"
            aria-hidden={idx >= LABELS.length}
          >
            <CareLabel tone={idx % 3 === 0 ? "apricot" : idx % 3 === 1 ? "turmeric" : "neutral"}>
              {text}
            </CareLabel>
          </div>
        ))}
      </div>
    </div>
  );
}
