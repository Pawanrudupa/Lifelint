import React from "react";
import { handDrawnLine } from "@/lib/prng";

export function NeedleSvg({ className = "w-8 h-8" }: { className?: string }) {
  return (
    <svg viewBox="0 0 64 64" fill="none" className={className} aria-hidden="true">
      {/* Riso misregistration fill offset (+2, +2) */}
      <path d="M12 54 L52 10 L56 14 L16 58 Z" fill="var(--indigo-wash)" opacity="0.9" />
      {/* Ink needle shaft */}
      <path
        d="M10 52 L51 9 C53 7 56 10 54 12 L13 55 L8 56 Z"
        fill="var(--paper)"
        stroke="var(--ink)"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      {/* Needle eye */}
      <ellipse
        cx="48.5"
        cy="14.5"
        rx="2.1"
        ry="4.2"
        transform="rotate(44 48.5 14.5)"
        fill="var(--cotton)"
        stroke="var(--ink)"
        strokeWidth="1.6"
      />
      {/* Thread tail */}
      <path
        d="M49 15 C57 17, 58 28, 48 33 C39 38, 43 48, 52 51"
        stroke="var(--indigo)"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function SpoolSvg({
  className = "w-14 h-16",
  fillRatio = 0.65,
}: {
  className?: string;
  fillRatio?: number;
}) {
  const clamped = Math.max(0.08, Math.min(1, fillRatio));
  const woundHeight = Math.round(34 * clamped);
  const woundY = 17 + (34 - woundHeight);
  return (
    <svg viewBox="0 0 64 72" fill="none" className={className} aria-hidden="true">
      {/* Riso offset fill */}
      <rect x="16" y="13" width="36" height="48" rx="3" fill="var(--turmeric)" opacity="0.55" />
      {/* Wooden core */}
      <rect
        x="18"
        y="16"
        width="28"
        height="40"
        fill="var(--paper)"
        stroke="var(--ink)"
        strokeWidth="2"
      />
      {/* Wound indigo thread proportional to fillRatio */}
      <rect x="19" y={woundY} width="26" height={woundHeight} fill="var(--indigo)" />
      <path
        d="M19 25 H45 M19 32 H45 M19 39 H45 M19 46 H45"
        stroke="var(--indigo-wash)"
        strokeWidth="1"
        opacity="0.55"
      />
      {/* Top & bottom wooden flanges */}
      <rect
        x="11"
        y="9"
        width="42"
        height="8"
        rx="2"
        fill="var(--paper)"
        stroke="var(--ink)"
        strokeWidth="2"
      />
      <rect
        x="11"
        y="55"
        width="42"
        height="8"
        rx="2"
        fill="var(--paper)"
        stroke="var(--ink)"
        strokeWidth="2"
      />
      {/* Thread tail */}
      <path
        d="M45 48 C54 49, 57 57, 52 64"
        stroke="var(--indigo)"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function LintRollerSvg({ className = "w-28 h-28" }: { className?: string }) {
  return (
    <svg viewBox="0 0 120 120" fill="none" className={className} aria-hidden="true">
      {/* Riso offset fill */}
      <rect x="20" y="18" width="76" height="36" rx="8" fill="var(--turmeric)" />
      {/* Adhesive roller cylinder */}
      <rect
        x="17"
        y="15"
        width="76"
        height="36"
        rx="8"
        fill="var(--paper)"
        stroke="var(--ink)"
        strokeWidth="2"
      />
      {/* Diagonal peel edge & lint specks */}
      <path d="M35 15 L52 51" stroke="var(--ink)" strokeWidth="1.5" strokeDasharray="3 3" />
      <path d="M62 15 L79 51" stroke="var(--thread)" strokeWidth="1.4" />
      <circle cx="31" cy="27" r="2" fill="var(--snag)" />
      <path d="M44 38 L50 35" stroke="var(--ink)" strokeWidth="1.5" strokeLinecap="round" />
      <circle cx="75" cy="29" r="1.8" fill="var(--indigo)" />
      {/* Wire yoke */}
      <path
        d="M93 33 H103 C106 33 108 35 108 38 V55 C108 59 104 61 99 61 H55 V73"
        stroke="var(--ink)"
        strokeWidth="2.4"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      {/* Handle */}
      <rect x="48" y="75" width="18" height="34" rx="6" fill="var(--indigo-wash)" />
      <rect
        x="46"
        y="73"
        width="18"
        height="34"
        rx="6"
        fill="var(--paper)"
        stroke="var(--ink)"
        strokeWidth="2"
      />
      <circle cx="55" cy="99" r="2.2" fill="var(--ink)" />
    </svg>
  );
}

export function SeamRipperSvg({ className = "w-20 h-20" }: { className?: string }) {
  return (
    <svg viewBox="0 0 88 88" fill="none" className={className} aria-hidden="true">
      {/* Riso handle offset */}
      <path d="M22 68 L48 42 L56 50 L30 76 Z" fill="var(--turmeric)" opacity="0.8" />
      {/* Handle */}
      <path
        d="M17 65 L45 37 L53 45 L25 73 C21 77 13 69 17 65 Z"
        fill="var(--paper)"
        stroke="var(--ink)"
        strokeWidth="2"
      />
      {/* Steel fork */}
      <path
        d="M49 41 L64 26 C68 22 68 15 64 13 L60 22 C58 25 55 24 55 20 L48 39"
        stroke="var(--ink)"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
        fill="var(--indigo-wash)"
      />
      {/* Protective safety ball */}
      <circle cx="55" cy="20" r="3" fill="var(--snag)" stroke="var(--ink)" strokeWidth="1.5" />
    </svg>
  );
}

export function ThimbleSvg({ className = "w-12 h-12" }: { className?: string }) {
  return (
    <svg viewBox="0 0 56 56" fill="none" className={className} aria-hidden="true">
      <path d="M18 46 L21 18 C22 12 36 12 37 18 L40 46 Z" fill="var(--indigo-wash)" />
      <path
        d="M15 44 L18 16 C19 10 33 10 34 16 L37 44 Z"
        fill="var(--paper)"
        stroke="var(--ink)"
        strokeWidth="2"
        strokeLinejoin="round"
      />
      <rect
        x="13"
        y="42"
        width="26"
        height="6"
        rx="2"
        fill="var(--turmeric)"
        stroke="var(--ink)"
        strokeWidth="2"
      />
      <circle cx="22" cy="21" r="1.2" fill="var(--ink)" />
      <circle cx="29" cy="21" r="1.2" fill="var(--ink)" />
      <circle cx="25.5" cy="27" r="1.2" fill="var(--ink)" />
      <circle cx="21" cy="33" r="1.2" fill="var(--ink)" />
      <circle cx="30" cy="33" r="1.2" fill="var(--ink)" />
    </svg>
  );
}

export function ButtonSvg({
  className = "w-10 h-10",
  active = false,
}: {
  className?: string;
  active?: boolean;
}) {
  return (
    <svg viewBox="0 0 44 44" fill="none" className={className} aria-hidden="true">
      <circle cx="23.5" cy="23.5" r="16" fill={active ? "var(--turmeric)" : "var(--indigo-wash)"} />
      <circle
        cx="21.5"
        cy="21.5"
        r="16"
        fill="var(--paper)"
        stroke="var(--ink)"
        strokeWidth="2"
      />
      <circle
        cx="21.5"
        cy="21.5"
        r="12"
        stroke="var(--thread)"
        strokeWidth="1.2"
        strokeDasharray="2 2"
      />
      {/* Four button holes */}
      <circle cx="17.5" cy="17.5" r="1.7" fill="var(--ink)" />
      <circle cx="25.5" cy="17.5" r="1.7" fill="var(--ink)" />
      <circle cx="17.5" cy="25.5" r="1.7" fill="var(--ink)" />
      <circle cx="25.5" cy="25.5" r="1.7" fill="var(--ink)" />
      {/* Active cross-stitch X */}
      {active ? (
        <>
          <path
            d="M17.5 17.5 L25.5 25.5 M25.5 17.5 L17.5 25.5"
            stroke="var(--indigo)"
            strokeWidth="2.4"
            strokeLinecap="round"
          />
        </>
      ) : null}
    </svg>
  );
}

export function PinkingDivider({ seed = 17 }: { seed?: number }) {
  const teeth = 48;
  const width = 1200;
  const step = width / teeth;
  const pts: string[] = ["M 0 12"];
  for (let i = 0; i < teeth; i++) {
    const midX = i * step + step * 0.5;
    const endX = (i + 1) * step;
    pts.push(`L ${midX.toFixed(1)} 2 L ${endX.toFixed(1)} 12`);
  }
  const topD = pts.join(" ");
  const stitchD = handDrawnLine(0, 18, width, 18, seed, 24, 0.7);
  return (
    <div className="w-full overflow-hidden py-1" aria-hidden="true">
      <svg
        viewBox="0 0 1200 24"
        preserveAspectRatio="none"
        className="h-5 w-full block"
        fill="none"
      >
        <path d={`${topD} L 1200 24 L 0 24 Z`} fill="var(--paper)" opacity="0.65" />
        <path d={topD} stroke="var(--ink)" strokeWidth="1.8" strokeLinejoin="miter" />
        <path d={stitchD} stroke="var(--thread)" strokeWidth="1.2" strokeDasharray="6 5" />
      </svg>
    </div>
  );
}

export function SeamGaugeProp({ className = "w-44 h-10" }: { className?: string }) {
  const ticks = Array.from({ length: 19 }, (_, idx) => idx);
  return (
    <svg viewBox="0 0 200 44" fill="none" className={className} aria-hidden="true">
      <rect x="4" y="8" width="192" height="30" rx="2" fill="var(--indigo-wash)" />
      <rect
        x="2"
        y="6"
        width="192"
        height="30"
        rx="2"
        fill="var(--paper)"
        stroke="var(--ink)"
        strokeWidth="2"
      />
      {ticks.map((t) => {
        const x = 10 + t * 9.8;
        const tall = t % 4 === 0;
        return (
          <line
            key={t}
            x1={x}
            y1="6"
            x2={x}
            y2={tall ? "19" : "14"}
            stroke="var(--ink)"
            strokeWidth={tall ? "1.6" : "1.1"}
          />
        );
      })}
      <text
        x="10"
        y="30"
        fill="var(--ink)"
        fontSize="8.5"
        fontFamily="var(--font-mono)"
        letterSpacing="0.08em"
      >
        SEAM GAUGE · 15M SLOTS
      </text>
    </svg>
  );
}
