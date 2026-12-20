"use client";

import React from "react";
import { createPrng } from "@/lib/prng";

type MotifKind = "button" | "spool" | "shears" | "swatch" | "notch";

interface BgShape {
  id: number;
  kind: MotifKind;
  xPct: number;
  yPct: number;
  size: number;
  rotate: number;
  spinSpeed: number;
  driftDir: number;
  warm: boolean;
}

function buildDeterministicShapes(): BgShape[] {
  const rng = createPrng(20261204);
  const kinds: MotifKind[] = ["button", "notch", "spool", "swatch", "shears"];
  const shapes: BgShape[] = [];
  for (let i = 0; i < 16; i++) {
    // Keep motifs along visual margins and gentle vertical cadence
    const onLeft = i % 2 === 0;
    const xPct = onLeft ? Math.round(2 + rng() * 14) : Math.round(84 + rng() * 13);
    const yPct = Math.round(4 + (i / 16) * 90 + (rng() - 0.5) * 4);
    shapes.push({
      id: i,
      kind: kinds[i % kinds.length],
      xPct,
      yPct: Math.max(3, Math.min(95, yPct)),
      size: Math.round(38 + rng() * 38),
      rotate: Math.round((rng() - 0.5) * 44),
      spinSpeed: i % 3 === 0 ? (onLeft ? 45 : -45) : 0,
      driftDir: i % 2 === 0 ? 1 : -1,
      warm: i % 3 !== 0,
    });
  }
  return shapes;
}

const SHAPES = buildDeterministicShapes();

function renderMotif(kind: MotifKind, warm: boolean) {
  const stroke = warm ? "var(--apricot-deep)" : "var(--ink)";
  if (kind === "button") {
    return (
      <g>
        <circle cx="24" cy="24" r="18" stroke={stroke} strokeWidth="1.6" />
        <circle cx="24" cy="24" r="13" stroke={stroke} strokeWidth="1" strokeDasharray="2 3" />
        <circle cx="20" cy="20" r="1.6" fill={stroke} />
        <circle cx="28" cy="20" r="1.6" fill={stroke} />
        <circle cx="20" cy="28" r="1.6" fill={stroke} />
        <circle cx="28" cy="28" r="1.6" fill={stroke} />
      </g>
    );
  }
  if (kind === "spool") {
    return (
      <g>
        <rect x="12" y="10" width="24" height="5" rx="1.5" stroke={stroke} strokeWidth="1.5" />
        <rect x="15" y="15" width="18" height="18" stroke={stroke} strokeWidth="1.5" />
        <path d="M15 20 H33 M15 25 H33 M15 29 H33" stroke={stroke} strokeWidth="1" />
        <rect x="12" y="33" width="24" height="5" rx="1.5" stroke={stroke} strokeWidth="1.5" />
      </g>
    );
  }
  if (kind === "swatch") {
    return (
      <g>
        <rect
          x="8"
          y="8"
          width="32"
          height="32"
          rx="4"
          fill={warm ? "var(--apricot)" : "none"}
          fillOpacity={warm ? "0.24" : "0"}
          stroke={stroke}
          strokeWidth="1.5"
          strokeDasharray="4 3"
        />
        <path d="M14 14 L34 34" stroke={stroke} strokeWidth="1" strokeDasharray="2 2" />
      </g>
    );
  }
  if (kind === "shears") {
    return (
      <g>
        <circle cx="14" cy="34" r="5" stroke={stroke} strokeWidth="1.6" />
        <circle cx="34" cy="34" r="5" stroke={stroke} strokeWidth="1.6" />
        <path
          d="M17 30 L34 10 M31 30 L14 10"
          stroke={stroke}
          strokeWidth="1.6"
          strokeLinecap="round"
        />
      </g>
    );
  }
  return (
    <g>
      <path d="M6 34 L18 10 L30 34 L42 10" stroke={stroke} strokeWidth="1.6" />
      <path d="M6 40 H42" stroke={stroke} strokeWidth="1.1" strokeDasharray="4 4" />
    </g>
  );
}

export function AtelierBackdrop() {
  return (
    <div
      aria-hidden="true"
      className="pointer-events-none fixed inset-0 z-0 overflow-hidden"
      style={{ contain: "strict" }}
    >
      {SHAPES.map((shape) => (
        <svg
          key={shape.id}
          viewBox="0 0 48 48"
          fill="none"
          data-bg-float={String(shape.driftDir)}
          data-bg-spin={String(shape.spinSpeed)}
          className="absolute opacity-[0.11]"
          style={{
            left: `${shape.xPct}%`,
            top: `${shape.yPct}%`,
            width: `${shape.size}px`,
            height: `${shape.size}px`,
            transform: `rotate(${shape.rotate}deg)`,
          }}
        >
          {renderMotif(shape.kind, shape.warm)}
        </svg>
      ))}
    </div>
  );
}
