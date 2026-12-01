"use client";

import React from "react";
import cn from "clsx";
import { LintRoller } from "@/components/LintRoller";
import { SCAN_STEPS } from "@/lib/scan-machine";

interface LintRollerSweepProps {
  active: boolean;
  stepIndex: number | null;
  testId?: string;
  compact?: boolean;
  className?: string;
}

const STEP_STOP_X_PCT = [4, 28, 52, 76] as const;

export function LintRollerSweep({
  active,
  stepIndex,
  testId = "lint-roller-sweep",
  compact = false,
  className,
}: LintRollerSweepProps) {
  if (!active || stepIndex === null) {
    return null;
  }

  const clampedIndex = Math.max(0, Math.min(SCAN_STEPS.length - 1, stepIndex));
  const translatePct = STEP_STOP_X_PCT[clampedIndex] ?? 4;
  const rollerProgress = (clampedIndex + 1) / SCAN_STEPS.length;

  return (
    <div
      aria-hidden="true"
      data-testid={testId}
      data-step-index={clampedIndex}
      className={cn(
        "pointer-events-none z-30 overflow-hidden select-none",
        compact ? "relative py-1" : "absolute inset-x-0 top-1.5 py-1",
        className
      )}
    >
      <div
        className="roller-sweep-track w-full"
        style={{ transform: `translateX(${translatePct}%)` }}
      >
        <div className="inline-flex items-center justify-center rounded-full border-2 border-ink bg-paper/95 p-1.5 shadow-print">
          <LintRoller
            className={compact ? "h-10 w-10 shrink-0" : "h-14 w-14 shrink-0"}
            progress={rollerProgress}
          />
        </div>
      </div>
    </div>
  );
}
