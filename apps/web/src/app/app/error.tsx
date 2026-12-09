"use client";

import React from "react";
import Link from "next/link";
import { CareLabel } from "@/components/CareLabel";
import { SeamRipperSvg, SnagKnotMark } from "@/components/RisoIllustrations";
import { DeveloperDetailsDisclosure } from "@/components/app/states/DeveloperDetailsDisclosure";
import { Button } from "@/components/ui/Button";
import { describePlainError } from "@/lib/view-state";

export default function AppSectionError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const details = describePlainError(error);

  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center px-4 py-12 sm:px-6">
      <div
        role="alert"
        data-testid="app-error-boundary"
        className="rounded-xl border-2 border-snag bg-paper p-6 shadow-print sm:p-8"
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="inline-flex items-center gap-2 font-mono text-xs font-semibold text-snag">
            <SnagKnotMark className="h-4 w-4 shrink-0" />
            <span>Something went wrong</span>
          </div>
          <CareLabel tone="snag">SAFE RECOVERY</CareLabel>
        </div>

        <div className="mt-5 flex items-start justify-between gap-4">
          <h1 className="font-serif text-3xl leading-tight text-ink sm:text-4xl">
            Something went wrong on our side. Nothing was changed.
          </h1>
          <SeamRipperSvg className="hidden h-14 w-14 shrink-0 sm:block" />
        </div>

        <p className="mt-3 max-w-[58ch] text-[15px] leading-relaxed text-ink/85">
          Try loading this view again, or head back to your week.
        </p>

        <div className="mt-6 flex flex-wrap items-center gap-3">
          <Button type="button" tone="primary" size="sm" onClick={reset}>
            Retry
          </Button>
          <Link href="/app" className="stitched-link text-[15px] font-semibold">
            Back to the week
          </Link>
        </div>

        <DeveloperDetailsDisclosure detail={details.developerDetail} />
      </div>
    </main>
  );
}
