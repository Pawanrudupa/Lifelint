"use client";

import React, { useEffect, useState } from "react";
import clsx from "clsx";

export const SKELETON_DELAY_MS = 300;

export interface LoadingSkeletonProps {
  label?: string;
  rows?: number;
  delayMs?: number;
  minHeight?: number | string;
  testId?: string;
  className?: string;
}

export function LoadingSkeleton({
  label = "Loading content",
  rows = 3,
  delayMs = SKELETON_DELAY_MS,
  minHeight = 220,
  testId = "loading-skeleton",
  className,
}: LoadingSkeletonProps) {
  const [showVisual, setShowVisual] = useState(delayMs <= 0);

  useEffect(() => {
    if (delayMs <= 0) {
      setShowVisual(true);
      return;
    }
    setShowVisual(false);
    const timer = setTimeout(() => setShowVisual(true), delayMs);
    return () => clearTimeout(timer);
  }, [delayMs]);

  const rowCount = Math.max(1, Math.min(8, Math.floor(rows)));

  return (
    <div
      role="region"
      aria-busy="true"
      aria-label={label}
      data-testid={testId}
      data-skeleton-visible={showVisual ? "true" : "false"}
      style={{ minHeight: typeof minHeight === "number" ? `${minHeight}px` : minHeight }}
      className={clsx("w-full", className)}
    >
      {showVisual ? (
        <div
          aria-hidden="true"
          className="space-y-3 rounded-xl border-2 border-ink/25 bg-paper p-5 shadow-print"
        >
          <div className="h-5 w-1/3 animate-pulse rounded bg-cotton motion-reduce:animate-none" />
          <div className="h-8 w-2/3 animate-pulse rounded bg-cotton motion-reduce:animate-none" />
          <div className="space-y-2.5 pt-1">
            {Array.from({ length: rowCount }, (_, idx) => (
              <div
                key={idx}
                className={clsx(
                  "animate-pulse rounded-lg border border-ink/15 bg-cotton motion-reduce:animate-none",
                  idx === 0 ? "h-16 w-full" : "h-12 w-full"
                )}
              />
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
