import React from "react";
import clsx from "clsx";
import { SnagKnotMark } from "@/components/RisoIllustrations";

interface CareLabelProps {
  children: React.ReactNode;
  tone?: "neutral" | "snag" | "healed" | "apricot";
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
          : "";

  return (
    <div
      className={clsx(
        "care-label px-4 py-2.5 pl-5 font-mono text-[11px] uppercase tracking-[0.09em] text-ink",
        accentBar,
        className
      )}
    >
      <div className="flex items-center gap-1.5 border border-dashed border-thread/80 px-2.5 py-1.5">
        {tone === "snag" ? <SnagKnotMark className="h-3.5 w-3.5 shrink-0" /> : null}
        <span>{children}</span>
      </div>
    </div>
  );
}
