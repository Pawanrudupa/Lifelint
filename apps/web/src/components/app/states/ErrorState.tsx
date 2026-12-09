"use client";

import React from "react";
import Link from "next/link";
import clsx from "clsx";
import { SnagKnotMark } from "@/components/RisoIllustrations";
import { DeveloperDetailsDisclosure } from "@/components/app/states/DeveloperDetailsDisclosure";
import { Button } from "@/components/ui/Button";

export interface ErrorStateProps {
  label?: string;
  title?: string;
  message: string;
  developerDetail?: string | null;
  onRetry?: () => void;
  retryLabel?: string;
  retryDisabled?: boolean;
  secondaryHref?: string;
  secondaryLabel?: string;
  announce?: boolean;
  containerRef?: React.Ref<HTMLDivElement>;
  compact?: boolean;
  testId?: string;
  retryTestId?: string;
  className?: string;
}

export function ErrorState({
  label = "Problem",
  title,
  message,
  developerDetail,
  onRetry,
  retryLabel = "Retry",
  retryDisabled = false,
  secondaryHref,
  secondaryLabel,
  announce = true,
  containerRef,
  compact = false,
  testId = "error-state",
  retryTestId = "error-retry-button",
  className,
}: ErrorStateProps) {
  return (
    <div
      ref={containerRef}
      tabIndex={-1}
      role={announce ? "alert" : undefined}
      data-testid={testId}
      className={clsx(
        "rounded-xl border-2 border-snag bg-apricot-wash/65 text-ink outline-none focus-visible:ring-2 focus-visible:ring-ink",
        compact ? "p-4" : "p-5 sm:p-6",
        className
      )}
    >
      <div className="inline-flex items-center gap-2 font-mono text-xs font-semibold text-snag">
        <SnagKnotMark className="h-4 w-4 shrink-0" />
        <span>{label}</span>
      </div>

      {title ? (
        <h2 className="mt-2 font-serif text-xl leading-snug text-ink sm:text-2xl">{title}</h2>
      ) : null}

      <p
        className={clsx(
          "max-w-[62ch] text-[15px] leading-relaxed text-ink",
          title ? "mt-1.5 text-ink/90" : "mt-2 font-medium"
        )}
      >
        {message}
      </p>

      {onRetry || (secondaryHref && secondaryLabel) ? (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {onRetry ? (
            <Button
              type="button"
              tone="primary"
              size="sm"
              data-testid={retryTestId}
              disabled={retryDisabled}
              onClick={onRetry}
            >
              {retryLabel}
            </Button>
          ) : null}
          {secondaryHref && secondaryLabel ? (
            <Link href={secondaryHref} className="stitched-link text-[15px] font-semibold">
              {secondaryLabel}
            </Link>
          ) : null}
        </div>
      ) : null}

      <DeveloperDetailsDisclosure detail={developerDetail} />
    </div>
  );
}
