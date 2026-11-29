import React from "react";
import { CareLabel } from "@/components/CareLabel";
import { SeamRipperSvg } from "@/components/RisoIllustrations";
import { Button } from "@/components/ui/Button";

export default function NotFound() {
  return (
    <main className="mx-auto flex min-h-screen max-w-3xl flex-col justify-center px-6 py-16">
      <div className="rounded-xl border-2 border-ink bg-paper p-8 shadow-print md:p-10">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <CareLabel tone="snag">404 · LOOSE THREAD</CareLabel>
          <SeamRipperSvg className="h-14 w-14" />
        </div>

        <h1 className="mt-6 font-serif text-4xl leading-[1.08] tracking-tight text-ink md:text-5xl">
          This seam ends here. Nothing on your week changed.
        </h1>

        <p className="mt-4 max-w-[52ch] text-base text-ink/85 md:text-lg">
          The page you asked for isn&apos;t in this pattern. Return to the main story or open the
          Loom to review your week.
        </p>

        <div className="mt-8 flex flex-wrap gap-3">
          <Button href="/" tone="primary">
            Return to story
          </Button>
          <Button href="/app" tone="paper">
            Open the Loom
          </Button>
        </div>
      </div>
    </main>
  );
}
