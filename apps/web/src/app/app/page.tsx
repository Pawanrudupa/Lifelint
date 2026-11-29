import React from "react";
import Link from "next/link";
import { fetchLoom } from "@/lib/api";
import { Button } from "@/components/ui/Button";
import { CareLabel } from "@/components/CareLabel";
import { SpoolMeter } from "@/components/SpoolMeter";

export default async function LoomPlaceholderPage() {
  const loom = await fetchLoom();

  return (
    <main className="mx-auto flex min-h-screen max-w-4xl flex-col justify-center px-6 py-16">
      <div className="rounded-xl border-2 border-ink bg-paper p-8 shadow-print">
        <div className="flex flex-wrap items-center justify-between gap-4">
          <CareLabel tone="apricot">THE LOOM · WORKBENCH PREVIEW</CareLabel>
          <SpoolMeter score={loom.score} />
        </div>
        <h1 className="mt-6 font-serif text-4xl text-ink">The Loom is ready for Milestone 5.</h1>
        <p className="mt-3 max-w-[54ch] text-base text-ink/85">
          {loom.violations.length} snags loaded from the current week snapshot. Full Loom grid,
          patch review, and audit hangtags arrive next.
        </p>
        <div className="mt-6">
          <Button href="/" tone="paper">
            Return to story
          </Button>
        </div>
      </div>
    </main>
  );
}
