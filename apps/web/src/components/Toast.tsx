"use client";

import React from "react";
import clsx from "clsx";
import { SnagKnotMark } from "@/components/RisoIllustrations";

interface ToastProps {
  message: string | null;
  tone?: "healed" | "apricot" | "snag";
  live?: boolean;
  className?: string;
}

export function Toast({ message, tone = "apricot", live = true, className }: ToastProps) {
  return (
    <div
      role={live ? "status" : undefined}
      aria-live={live ? "polite" : undefined}
      aria-atomic={live ? "true" : undefined}
      aria-hidden={live ? undefined : "true"}
      className={clsx(
        message
          ? "inline-flex items-center gap-2.5 rounded-md border-2 border-ink bg-paper px-3.5 py-2 font-mono text-xs text-ink shadow-print"
          : live
            ? "sr-only"
            : "hidden",
        className
      )}
    >
      {message ? (
        <>
          {tone === "snag" ? (
            <SnagKnotMark className="h-3.5 w-3.5 shrink-0" />
          ) : (
            <span
              aria-hidden="true"
              className={clsx(
                "h-2.5 w-2.5 shrink-0 rounded-full border border-ink",
                tone === "healed" ? "bg-healed" : "bg-apricot"
              )}
            />
          )}
          <span>{message}</span>
        </>
      ) : null}
    </div>
  );
}
