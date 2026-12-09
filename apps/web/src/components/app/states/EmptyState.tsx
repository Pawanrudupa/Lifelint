"use client";

import React from "react";
import Link from "next/link";
import clsx from "clsx";
import { CareLabel } from "@/components/CareLabel";
import { Button } from "@/components/ui/Button";

export interface EmptyStateProps {
  title?: string;
  headingLevel?: "h1" | "h2";
  message: string;
  careLabel?: string;
  actionLabel?: string;
  onAction?: () => void;
  actionDisabled?: boolean;
  href?: string;
  linkLabel?: string;
  headingRef?: React.Ref<HTMLHeadingElement>;
  compact?: boolean;
  testId?: string;
  className?: string;
}

export function EmptyState({
  title,
  headingLevel = "h2",
  message,
  careLabel,
  actionLabel,
  onAction,
  actionDisabled = false,
  href,
  linkLabel,
  headingRef,
  compact = false,
  testId = "empty-state",
  className,
}: EmptyStateProps) {
  return (
    <div
      data-testid={testId}
      className={clsx(
        "rounded-xl border-2 border-ink/30 bg-cotton text-ink",
        compact ? "p-4" : "p-6",
        className
      )}
    >
      {careLabel ? (
        <div className="mb-3">
          <CareLabel tone="apricot">{careLabel}</CareLabel>
        </div>
      ) : null}
      {title ? (
        headingLevel === "h1" ? (
          <h1
            ref={headingRef}
            tabIndex={-1}
            className="font-serif text-3xl leading-tight text-ink outline-none sm:text-4xl"
          >
            {title}
          </h1>
        ) : (
          <h2
            ref={headingRef}
            tabIndex={-1}
            className="font-serif text-xl leading-snug text-ink outline-none sm:text-2xl"
          >
            {title}
          </h2>
        )
      ) : null}
      <p
        className={clsx(
          "max-w-[62ch] text-[15px] leading-relaxed text-ink",
          title ? "mt-2 text-ink/85" : "font-medium"
        )}
      >
        {message}
      </p>
      {(actionLabel && onAction) || (href && linkLabel) ? (
        <div className="mt-4 flex flex-wrap items-center gap-3">
          {actionLabel && onAction ? (
            <Button
              type="button"
              tone="primary"
              size="sm"
              disabled={actionDisabled}
              onClick={onAction}
            >
              {actionLabel}
            </Button>
          ) : null}
          {href && linkLabel ? (
            <Link href={href} className="stitched-link text-[15px] font-semibold">
              {linkLabel}
            </Link>
          ) : null}
        </div>
      ) : null}
    </div>
  );
}
