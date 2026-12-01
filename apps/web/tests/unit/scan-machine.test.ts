import { describe, expect, it } from "vitest";
import eventsFixture from "@contracts/fixtures/events.json";
import scanFixture from "@contracts/fixtures/scan.json";
import type { ScanEvent, ScanResponse } from "@contracts/types";
import {
  SCAN_ACTIVE_STATUS_LABEL,
  SCAN_STEPS,
  advanceScanMachine,
  buildScanCounts,
  completeScanMachine,
  createIdleScanMachine,
  failScanMachine,
  formatScanSummary,
  markResponseReady,
  startScanMachine,
} from "@/lib/scan-machine";

describe("scan-machine", () => {
  it("exposes plain-language step labels free of internal backend jargon", () => {
    expect(SCAN_ACTIVE_STATUS_LABEL).toBe("Checking your week");
    expect(SCAN_STEPS.map((s) => s.label)).toEqual([
      "Reading your mail and calendar",
      "Finding commitments",
      "Checking your rules",
      "Preparing your snags",
    ]);

    for (const label of [SCAN_ACTIVE_STATUS_LABEL, ...SCAN_STEPS.map((s) => s.label)]) {
      expect(label).not.toMatch(/\b(mcp|extractor|graph|sqlite|invariant)\b/i);
    }
  });

  it("transitions monotonically from idle -> scanning -> done and error", () => {
    const idle = createIdleScanMachine();
    expect(idle.phase).toBe("idle");

    let state = startScanMachine();
    expect(state).toMatchObject({
      phase: "scanning",
      stepIndex: 0,
      highestCompletedStep: -1,
      stepLabel: "Reading your mail and calendar",
      streamFinished: false,
      responseReady: false,
    });

    state = advanceScanMachine(state, "ingest");
    expect(state).toMatchObject({ phase: "scanning", stepIndex: 0, highestCompletedStep: -1 });

    state = advanceScanMachine(state, "extract");
    expect(state).toMatchObject({
      phase: "scanning",
      stepIndex: 1,
      highestCompletedStep: 0,
      stepLabel: "Finding commitments",
    });

    // Out-of-order earlier event must not rewind step progress
    state = advanceScanMachine(state, "ingest");
    expect(state).toMatchObject({ phase: "scanning", stepIndex: 1, highestCompletedStep: 0 });

    state = advanceScanMachine(state, "graph");
    expect(state).toMatchObject({
      phase: "scanning",
      stepIndex: 2,
      highestCompletedStep: 1,
      stepLabel: "Checking your rules",
    });

    state = advanceScanMachine(state, "lint");
    expect(state).toMatchObject({
      phase: "scanning",
      stepIndex: 3,
      highestCompletedStep: 2,
      stepLabel: "Preparing your snags",
    });

    state = advanceScanMachine(state, "done");
    expect(state).toMatchObject({
      phase: "scanning",
      stepIndex: 3,
      highestCompletedStep: 3,
      streamFinished: true,
      responseReady: false,
    });

    state = markResponseReady(state);
    expect(state).toMatchObject({ phase: "scanning", responseReady: true, streamFinished: true });

    const counts = buildScanCounts(scanFixture as ScanResponse, eventsFixture as ScanEvent[]);
    const done = completeScanMachine(counts);
    expect(done).toEqual({
      phase: "done",
      counts: {
        factsCount: 8,
        suspiciousCount: 1,
        snagsCount: 8,
        readMessagesCount: 12,
      },
      compactSummary: "Checked your week: 12 messages read, 8 snags found, 1 message set aside",
      summaryLines: [
        "Read 12 messages",
        "Found 8 commitments",
        "Set aside 1 suspicious message",
        "Found 8 snags",
      ],
      announcement: "Scan finished. Found 8 snags, 1 message set aside.",
    });

    const errored = failScanMachine("Couldn't reach the server. Nothing was changed.");
    expect(errored).toEqual({
      phase: "error",
      message: "Couldn't reach the server. Nothing was changed.",
    });
  });

  it("handles null ScanEvent.count and omits suspicious line when suspiciousCount is 0", () => {
    const nullCountEvents: ScanEvent[] = [
      { type: "ingest", ts: "2026-12-01T09:00:00+05:30", message: "step", count: null },
      { type: "done", ts: "2026-12-01T09:00:00+05:30", message: "done", count: null },
    ];
    const counts = buildScanCounts(
      {
        factsCount: 5,
        suspiciousCount: 0,
        violations: (scanFixture as ScanResponse).violations.slice(0, 2),
      },
      nullCountEvents
    );
    expect(counts).toEqual({
      factsCount: 5,
      suspiciousCount: 0,
      snagsCount: 2,
      readMessagesCount: null,
    });
    expect(formatScanSummary(counts)).toEqual({
      summaryLines: ["Found 5 commitments", "Found 2 snags"],
      announcement: "Scan finished. Found 2 snags.",
    });
  });
});
