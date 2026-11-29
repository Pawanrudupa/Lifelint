import React from "react";
import { fetchEvalSummary, fetchLoom, getFixturePrimaryPatch } from "@/lib/api";
import { JourneyTrack } from "@/components/journey/JourneyTrack";

export default async function HomePage() {
  const [loom, evalSummary] = await Promise.all([fetchLoom(), fetchEvalSummary()]);
  const primaryPatch = getFixturePrimaryPatch();

  return (
    <div className="min-h-screen">
      <JourneyTrack loom={loom} primaryPatch={primaryPatch} evalSummary={evalSummary} />
    </div>
  );
}
