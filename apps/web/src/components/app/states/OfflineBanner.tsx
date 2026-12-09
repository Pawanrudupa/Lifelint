"use client";

import React from "react";
import clsx from "clsx";
import { SnagKnotMark } from "@/components/RisoIllustrations";
import { DeveloperDetailsDisclosure } from "@/components/app/states/DeveloperDetailsDisclosure";
import { Button } from "@/components/ui/Button";
import { PLAIN_OFFLINE_MESSAGE } from "@/lib/view-state";

export interface OfflineBannerProps {
  message?: string;
  onRetry?: () => void;
  retryLabel?: string;
  retrying?: boolean;
  developerDetail?: string | null;
  announce?: boolean;
  containerRef?: React.Ref<HTMLDivElement>;
  testId?: string;
  retryTestId?: string;
  className?: string;
}

export function OfflineBanner({
  message = PLAIN_OFFLINE_MESSAGE,
  onRetry,
  retryLabel = "Retry",
  retrying = false,
  developerDetail,
  announce = true,
  containerRef,
  testId = "offline-banner",
  retryTestId = "offline-retry-button",
  className,
}: OfflineBannerProps) {
  return (
    <div
      ref={containerRef}
      tabIndex={-1}
      role={announce ? "alert" : undefined}
      data-testid={testId}
      className={clsx(
        "rounded-xl border-2 border-snag bg-apricot-wash/75 px-4 py-3.5 text-ink outline-none focus-visible:ring-2 focus-visible:ring-ink",
        className
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0 flex-1">
          <div className="inline-flex items-center gap-2 font-mono text-xs font-semibold text-snag">
            <SnagKnotMark className="h-4 w-4 shrink-0" />
            <span>Offline</span>
          </div>
          <p className="mt-1.5 text-[15px] font-medium leading-snug text-ink">{message}</p>
        </div>

        {onRetry ? (
          <Button
            type="button"
            tone="primary"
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
