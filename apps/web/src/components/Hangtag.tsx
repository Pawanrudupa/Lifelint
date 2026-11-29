import React from "react";
import clsx from "clsx";

interface HangtagProps {
  label: string;
  detail?: string;
  className?: string;
}

export function Hangtag({ label, detail, className }: HangtagProps) {
  return (
    <div
      className={clsx(
        "relative inline-flex items-center gap-3 border-2 border-ink bg-paper px-4 py-2.5 shadow-print",
        className
      )}
    >
      <span
        className="inline-block h-3.5 w-3.5 rounded-full border-2 border-ink bg-cotton"
        aria-hidden="true"
      />
      <div className="leading-tight">
        <div className="font-mono text-xs font-semibold text-ink">{label}</div>
        {detail ? <div className="font-mono text-[11px] text-ink/75">{detail}</div> : null}
      </div>
    </div>
  );
}
