"use client";

import React from "react";
import clsx from "clsx";
import { DeveloperDetailsDisclosure } from "@/components/app/states/DeveloperDetailsDisclosure";
import { Button } from "@/components/ui/Button";
import { PLAIN_STALE_DATA_MESSAGE } from "@/lib/view-state";

export interface StaleBannerProps {
  label?: string;
  message?: string;
  onRetry?: () => void;
  retryLabel?: string;
  retrying?: boolean;
  developerDetail?: string | null;
  compact?: boolean;
  testId?: string;
  retryTestId?: string;
  className?: string;
}

export function StaleBanner({
  label = "Out of date",
  message = PLAIN_STALE_DATA_MESSAGE,
  onRetry,
  retryLabel = "Retry",
  retrying = false,
  developerDetail,
  compact = false,
  testId = "stale-banner",
  retryTestId = "stale-retry-button",
  className,
}: StaleBannerProps) {
  return (
    <div
      role="status"
      aria-live="polite"
      data-testid={testId}
      className={clsx(
        "rounded-xl border-2 border-ink bg-apricot-wash/80 text-ink",
        compact ? "px-3.5 py-2.5" : "px-4 py-3.5",
        className
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <span className="inline-block rounded border border-ink/40 bg-paper px-2 py-0.5 font-mono text-xs font-semibold text-ink">
            {label}
          </span>
          <p className="mt-1.5 text-[15px] font-medium leading-snug text-ink">{message}</p>
        </div>

        {onRetry ? (
          <Button
            type="button"
            tone="paper"
            size="sm"
            data-testid={retryTestId}
            disabled={retrying}
            aria-busy={retrying}
            onClick={onRetry}
          >
            {retryLabel}
          </Button>
        ) : null}
      </div>

      <DeveloperDetailsDisclosure detail={developerDetail} />
    </div>
  );
}
