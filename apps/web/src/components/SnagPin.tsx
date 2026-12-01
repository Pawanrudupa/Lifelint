import React from "react";
import clsx from "clsx";

interface SnagPinProps {
  label?: string;
  className?: string;
}

export function SnagKnotGraphic({ className = "h-6 w-6 shrink-0" }: { className?: string }) {
  return (
    <svg viewBox="0 0 28 28" className={className} fill="none" aria-hidden="true">
      <path
        d="M14 14 L5 7 M14 14 L23 8 M14 14 L19 23"
        stroke="var(--snag)"
        strokeWidth="1.8"
        strokeLinecap="round"
      />
      <circle cx="14" cy="14" r="4.5" fill="var(--snag)" stroke="var(--ink)" strokeWidth="1.8" />
    </svg>
  );
}

export function SnagPin({ label, className }: SnagPinProps) {
  return (
    <span className={clsx("snag-appear inline-flex items-center gap-2", className)}>
      <SnagKnotGraphic />
      {label ? <span className="font-mono text-xs font-semibold text-snag">{label}</span> : null}
    </span>
  );
}
