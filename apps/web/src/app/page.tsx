import React from "react";
import {
  fetchEvalSummary,
  fetchLoom,
  getFixturePrimaryPatch,
  getFixturePrimaryPatchPreview,
} from "@/lib/api";
import { JourneyTrack } from "@/components/journey/JourneyTrack";

export default async function HomePage() {
  const [loom, evalSummary, primaryPreview] = await Promise.all([
    fetchLoom(),
    fetchEvalSummary(),
    getFixturePrimaryPatchPreview(),
  ]);
  const primaryPatch = getFixturePrimaryPatch();

  return (
    <div className="min-h-screen">
      <JourneyTrack
        loom={loom}
        primaryPatch={primaryPatch}
        primaryPreview={primaryPreview}
        evalSummary={evalSummary}
      />
    </div>
  );
}
