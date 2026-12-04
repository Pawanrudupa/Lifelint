export const WAITING_SERVER_DELAY_MS = 1000;
export const HEALED_SETTLE_MS = 420;
export const MAX_PRE_SERVER_GLIDE_MS = 800;
export const MAX_STEP_INTERVAL_MS = 350;

export type MergeVisualPhase = "idle" | "stitching" | "holding" | "healed" | "merged";

/**
 * Duration (ms) between needle advances so the needle always reaches the final step
 * before the 1-second "Waiting for the server..." threshold.
 */
export function getMergeStepIntervalMs(stepCount: number): number {
  if (stepCount <= 1) return 0;
  return Math.min(MAX_STEP_INTERVAL_MS, Math.floor(MAX_PRE_SERVER_GLIDE_MS / (stepCount - 1)));
}

/**
 * Compute normalized stitch progress along the vertical thread (0..1) for `scaleY` animation.
 */
export function getMergeThreadProgress(
  stepCount: number,
  activeStepIndex: number | null,
  phase: MergeVisualPhase
): number {
  if (stepCount <= 0) return 0;
  if (phase === "merged" || phase === "healed") return 1;
  if ((phase === "stitching" || phase === "holding") && activeStepIndex !== null) {
    const clamped = Math.max(0, Math.min(stepCount - 1, activeStepIndex));
    return (clamped + 1) / stepCount;
  }
  return 0;
}

/**
 * Strip internal action identifiers like `(p_003_a_1)` from merge rejection copy
 * before showing it in the UI while preserving the plain server sentence.
 */
export function formatMergeErrorForDisplay(message: string): string {
  return message
    .replace(/\s*\([a-z]+_\d+_a_\d+\)/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}
