import React from "react";
import clsx from "clsx";

interface CareLabelProps {
  children: React.ReactNode;
  tone?: "neutral" | "snag" | "healed" | "apricot" | "turmeric";
  className?: string;
}

export function CareLabel({ children, tone = "neutral", className }: CareLabelProps) {
  const accentBar =
    tone === "snag"
      ? "border-l-4 border-l-snag"
      : tone === "healed"
        ? "border-l-4 border-l-healed"
        : tone === "apricot"
          ? "border-l-4 border-l-apricot-deep"
          : tone === "turmeric"
            ? "border-l-4 border-l-turmeric"
            : "";

  return (
    <div
      className={clsx(
        "care-label px-4 py-2.5 pl-5 font-mono text-[11px] uppercase tracking-[0.09em] text-ink",
        accentBar,
        className
      )}
    >
      <div className="border border-dashed border-thread/80 px-2.5 py-1.5">{children}</div>
    </div>
  );
}
