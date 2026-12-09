"use client";

import React from "react";
import Link from "next/link";
import { CareLabel } from "@/components/CareLabel";
import { SeamRipperSvg } from "@/components/RisoIllustrations";
import { Button } from "@/components/ui/Button";
import { PLAIN_NOT_FOUND_MESSAGE } from "@/lib/view-state";

export default function AppSectionNotFound() {
  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center px-4 py-12 sm:px-6">
      <div
        data-testid="app-not-found-boundary"
        className="rounded-xl border-2 border-ink bg-paper p-6 shadow-print sm:p-8"
      >
        <div className="flex flex-wrap items-center justify-between gap-4">
          <CareLabel tone="apricot">NOT FOUND</CareLabel>
          <SeamRipperSvg className="h-12 w-12" />
        </div>

        <h1 className="mt-5 font-serif text-3xl leading-tight text-ink sm:text-4xl">
          {PLAIN_NOT_FOUND_MESSAGE}
        </h1>

        <p className="mt-3 max-w-[58ch] text-[15px] leading-relaxed text-ink/85">
          Nothing on your calendar or mail changed. You can try again or head back to your week.
        </p>

        <div className="mt-6 flex flex-wrap items-center gap-3">
          <Button
            type="button"
            tone="primary"
            size="sm"
            onClick={() => {
              if (typeof window !== "undefined") {
                window.location.reload();
              }
            }}
          >
            Retry
          </Button>
          <Link href="/app" className="stitched-link text-[15px] font-semibold">
            Back to the week
          </Link>
        </div>
      </div>
    </main>
  );
}
