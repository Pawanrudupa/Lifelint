import type { ScanEvent, ScanEventType, ScanResponse } from "@contracts/types";

export type ScanPhase = "idle" | "scanning" | "done" | "error";

export interface ScanStepDef {
  id: Exclude<ScanEventType, "done">;
  index: number;
  label: string;
}

export const SCAN_STEPS: readonly ScanStepDef[] = [
  { id: "ingest", index: 0, label: "Reading your mail and calendar" },
  { id: "extract", index: 1, label: "Finding commitments" },
  { id: "graph", index: 2, label: "Checking your rules" },
  { id: "lint", index: 3, label: "Preparing your snags" },
] as const;

export const SCAN_ACTIVE_STATUS_LABEL = "Checking your week";

export interface ScanCounts {
  factsCount: number;
  suspiciousCount: number;
  snagsCount: number;
  readMessagesCount: number | null;
}

export type ScanMachineState =
  | { phase: "idle" }
  | {
      phase: "scanning";
      stepIndex: number;
      highestCompletedStep: number;
      stepLabel: string;
      streamFinished: boolean;
      responseReady: boolean;
    }
  | {
      phase: "done";
      counts: ScanCounts;
      compactSummary: string;
      summaryLines: string[];
      announcement: string;
    }
  | {
      phase: "error";
      message: string;
    };

export function createIdleScanMachine(): ScanMachineState {
  return { phase: "idle" };
}

export function startScanMachine(): ScanMachineState {
  return {
    phase: "scanning",
    stepIndex: 0,
    highestCompletedStep: -1,
    stepLabel: SCAN_STEPS[0]!.label,
    streamFinished: false,
    responseReady: false,
  };
}

export function mapEventToStepIndex(eventType: ScanEventType, currentIndex = 0): number {
  let targetIndex = currentIndex;
  if (eventType === "ingest") targetIndex = 0;
  else if (eventType === "extract") targetIndex = 1;
  else if (eventType === "graph") targetIndex = 2;
  else if (eventType === "lint") targetIndex = 3;
  else if (eventType === "done") targetIndex = SCAN_STEPS.length - 1;
  return Math.max(currentIndex, targetIndex);
}

/**
 * Advance the scan state machine monotonically in response to a timing event.
 * Receiving `done` completes all 4 visual step indicators while keeping phase `"scanning"`
 * until the `POST /api/scan` response is also ready.
 */
export function advanceScanMachine(
  state: ScanMachineState,
  eventType: ScanEventType
): ScanMachineState {
  if (state.phase !== "scanning") return state;

  const nextIndex = mapEventToStepIndex(eventType, state.stepIndex);
  const stepLabel = SCAN_STEPS[nextIndex]?.label ?? state.stepLabel;

  if (eventType === "done") {
    return {
      ...state,
      stepIndex: SCAN_STEPS.length - 1,
      highestCompletedStep: SCAN_STEPS.length - 1,
      stepLabel,
      streamFinished: true,
    };
  }

  return {
    ...state,
    stepIndex: nextIndex,
    highestCompletedStep: Math.max(state.highestCompletedStep, nextIndex - 1),
    stepLabel,
  };
}

export function markResponseReady(state: ScanMachineState): ScanMachineState {
  if (state.phase !== "scanning") return state;
  return {
    ...state,
    responseReady: true,
  };
}

export function extractReadMessagesCount(events: readonly ScanEvent[]): number | null {
  for (let i = events.length - 1; i >= 0; i -= 1) {
    const ev = events[i];
    if (ev?.type === "ingest") {
      if (typeof ev.count === "number" && Number.isFinite(ev.count) && ev.count >= 0) {
        return Math.floor(ev.count);
      }
      return null;
    }
  }
  return null;
}

export function buildScanCounts(
  response: Pick<ScanResponse, "factsCount" | "suspiciousCount" | "violations">,
  events: readonly ScanEvent[] = []
): ScanCounts {
  return {
    factsCount: Math.max(0, response.factsCount),
    suspiciousCount: Math.max(0, response.suspiciousCount),
    snagsCount: response.violations.length,
    readMessagesCount: extractReadMessagesCount(events),
  };
}

export function formatScanSummary(counts: ScanCounts): {
  summaryLines: string[];
  announcement: string;
} {
  const summaryLines: string[] = [];

  if (counts.readMessagesCount !== null) {
    summaryLines.push(
      `Read ${counts.readMessagesCount} ${counts.readMessagesCount === 1 ? "message" : "messages"}`
    );
  }

  summaryLines.push(
    `Found ${counts.factsCount} ${counts.factsCount === 1 ? "commitment" : "commitments"}`
  );

  if (counts.suspiciousCount > 0) {
    summaryLines.push(
      `Set aside ${counts.suspiciousCount} suspicious ${
        counts.suspiciousCount === 1 ? "message" : "messages"
      }`
    );
  }

  summaryLines.push(`Found ${counts.snagsCount} ${counts.snagsCount === 1 ? "snag" : "snags"}`);

  const suspiciousClause =
    counts.suspiciousCount > 0
      ? `, ${counts.suspiciousCount} ${
          counts.suspiciousCount === 1 ? "message" : "messages"
        } set aside`
      : "";
  const announcement = `Scan finished. Found ${counts.snagsCount} ${
    counts.snagsCount === 1 ? "snag" : "snags"
  }${suspiciousClause}.`;

  return { summaryLines, announcement };
}

export function formatCompactScanSummary(counts: ScanCounts): string {
  const parts: string[] = [];

  if (counts.readMessagesCount !== null) {
    parts.push(
      `${counts.readMessagesCount} ${counts.readMessagesCount === 1 ? "message" : "messages"} read`
    );
  }

  parts.push(`${counts.snagsCount} ${counts.snagsCount === 1 ? "snag" : "snags"} found`);

  if (counts.suspiciousCount > 0) {
    parts.push(
      `${counts.suspiciousCount} ${counts.suspiciousCount === 1 ? "message" : "messages"} set aside`
    );
  }

  return `Checked your week: ${parts.join(", ")}`;
}

export function completeScanMachine(
  counts: ScanCounts
): Extract<ScanMachineState, { phase: "done" }> {
  const { summaryLines, announcement } = formatScanSummary(counts);
  return {
    phase: "done",
    counts,
    compactSummary: formatCompactScanSummary(counts),
    summaryLines,
    announcement,
  };
}

export function failScanMachine(message: string): Extract<ScanMachineState, { phase: "error" }> {
  return {
    phase: "error",
    message,
  };
}
