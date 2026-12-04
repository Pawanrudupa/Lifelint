import React from "react";
import clsx from "clsx";

interface SpoolMeterProps {
  score: number | null;
  label?: string;
  className?: string;
}

export function SpoolMeter({ score, label = "Week health", className }: SpoolMeterProps) {
  const clamped = score === null ? null : Math.max(0, Math.min(100, Math.round(score)));
  const ariaLabel =
    clamped === null ? `${label}: not scanned yet` : `${label}: ${clamped} out of 100`;
  return (
    <div
      className={clsx("inline-flex items-center gap-3 font-mono text-xs text-ink", className)}
      aria-label={ariaLabel}
    >
      <span>{label}</span>
      <div className="flex items-center">
        <span className="h-6 w-2 rounded-sm border-2 border-ink bg-paper" aria-hidden="true" />
        <div className="relative h-4 w-28 overflow-hidden border-y-2 border-ink bg-paper">
          <div
            className="h-full bg-apricot transition-[width] duration-300 ease-out motion-reduce:transition-none"
            style={{ width: `${clamped ?? 0}%` }}
          />
          <div
            className="pointer-events-none absolute inset-0 opacity-35"
            style={{
              backgroundImage:
                "repeating-linear-gradient(90deg, transparent 0 4px, var(--apricot-deep) 4px 5px)",
            }}
          />
        </div>
        <span className="h-6 w-2 rounded-sm border-2 border-ink bg-paper" aria-hidden="true" />
      </div>
      <span className="font-semibold tabular-nums">{clamped === null ? "—" : clamped}</span>
    </div>
  );
}
