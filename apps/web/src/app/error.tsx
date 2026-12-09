"use client";

import React from "react";
import { CareLabel } from "@/components/CareLabel";
import { SeamRipperSvg } from "@/components/RisoIllustrations";
import { DeveloperDetailsDisclosure } from "@/components/app/states/DeveloperDetailsDisclosure";
import { Button } from "@/components/ui/Button";
import { describePlainError } from "@/lib/view-state";

export default function AppError({
  error,
  reset,
}: {
  error: Error & { digest?: string };
  reset: () => void;
}) {
  const details = describePlainError(error);

  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center px-6 py-16">
      <div className="rounded-xl border-2 border-ink bg-paper p-8 shadow-print md:p-10">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <CareLabel tone="snag">SLIPPED STITCH · SAFE RECOVERY</CareLabel>
          <SeamRipperSvg className="h-14 w-14" />
        </div>

        <h1 className="mt-6 font-serif text-4xl leading-[1.08] tracking-tight text-ink md:text-5xl">
          A stitch slipped. Nothing on your calendar or mail changed.
        </h1>

        <p className="mt-4 max-w-[52ch] text-base text-ink/85 md:text-lg">
          You can try reloading this view cleanly or head back to the beginning.
        </p>

        <div className="mt-8 flex flex-wrap gap-3">
          <Button tone="primary" onClick={reset}>
            Try again
          </Button>
          <Button href="/" tone="paper">
            Return home
          </Button>
        </div>

        <DeveloperDetailsDisclosure detail={details.developerDetail} />
      </div>
    </main>
  );
}
