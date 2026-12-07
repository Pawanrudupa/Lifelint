export const WAITING_SERVER_DELAY_MS = 1000;
export const HEALED_SETTLE_MS = 420;
export const MAX_PRE_SERVER_GLIDE_MS = 800;
export const MAX_STEP_INTERVAL_MS = 350;

export type MergeVisualPhase = "idle" | "stitching" | "holding" | "healed" | "merged";
export type UndoVisualPhase = "idle" | "unpicking" | "holding" | "unpicked" | "reverted";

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
 * Compute remaining healed-thread progress during seam-ripper undo (1 -> 0) for `scaleY` unwinding.
 */
export function getUndoThreadProgress(
  stepCount: number,
  activeStepIndex: number | null,
  phase: UndoVisualPhase
): number {
  if (stepCount <= 0) return 0;
  if (phase === "reverted" || phase === "unpicked") return 0;
  if (phase === "idle") return 1;
  if ((phase === "unpicking" || phase === "holding") && activeStepIndex !== null) {
    const clamped = Math.max(0, Math.min(stepCount - 1, activeStepIndex));
    return clamped / stepCount;
  }
  return 1;
}

/**
 * Remove leading policy prefixes such as `Needs approval:` and trailing periods
 * so blocked-merge copy reads in one clean sentence without repeated prefixes.
 */
export function stripApprovalPolicyPrefix(reason: string): string {
  return reason
    .replace(/^(?:needs\s+(?:your\s+)?approval|needs\s+your\s+ok|approval\s+required)\s*:\s*/i, "")
    .replace(/\.+$/, "")
    .trim();
}

/**
 * Format a blocked-merge approval message: `"Needs your OK: <reason>. Tick the box on step N."`
 */
export function formatNeedsApprovalMessage(stepNumber: number, policyReason: string): string {
  const cleaned =
    stripApprovalPolicyPrefix(policyReason) || "Confirmation required before stitching";
  return `Needs your OK: ${cleaned}. Tick the box on step ${stepNumber}.`;
}

/**
 * Normalize merge rejection copy before showing it in the UI: strips internal action ids
 * like `(p_003_a_1)` and formats 400 approval rejections without repeated prefixes.
 */
export function formatMergeErrorForDisplay(message: string): string {
  const stepMatch = /^Approval required for step\s+(\d+)(?:\s*\([^)]+\))?\s*:\s*(.+)$/i.exec(
    message.trim()
  );
  if (stepMatch) {
    const stepNum = Number.parseInt(stepMatch[1]!, 10);
    return formatNeedsApprovalMessage(stepNum, stepMatch[2]!);
  }
  if (/^Approval required\b/i.test(message.trim())) {
    const cleaned = stripApprovalPolicyPrefix(
      message.trim().replace(/^Approval required\s*(?:before stitching this step\.?)?\s*/i, "")
    );
    if (cleaned) {
      return `Needs your OK: ${cleaned}.`;
    }
    return "Needs your OK: Confirm the required step before stitching.";
  }
  return message
    .replace(/\s*\([a-z]+_\d+_a_\d+\)/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
}
