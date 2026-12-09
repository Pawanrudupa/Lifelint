import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import auditFixture from "@contracts/fixtures/audit.json";
import loomFixture from "@contracts/fixtures/loom.json";
import patchEditMoveFixture from "@contracts/fixtures/patch-edit-move.json";
import patchEditWorkblockFixture from "@contracts/fixtures/patch-edit-workblock.json";
import patchMergeApproval400Fixture from "@contracts/fixtures/patch-merge-approval-400.json";
import patchMergeRejected409Fixture from "@contracts/fixtures/patch-merge-rejected-409.json";
import patchMergeFixture from "@contracts/fixtures/patch-merge.json";
import patchesReplanFixture from "@contracts/fixtures/patches-replan.json";
import patchesFixture from "@contracts/fixtures/patches.json";
import peopleFixture from "@contracts/fixtures/people.json";
import scanFixture from "@contracts/fixtures/scan.json";
import settleFixture from "@contracts/fixtures/settle.json";
import violationsFixture from "@contracts/fixtures/violations.json";
import type { ChangeSet, ScanEvent, Violation } from "@contracts/types";
import { AppPatchView, SupersededPatchNotice } from "@/components/app/AppPatchView";
import { FixesReadySection } from "@/components/app/FixesReadySection";
import {
  ApiError,
  FixtureClient,
  HttpClient,
  type Sampled,
  type SampledLoomResponse,
  type SampledScanResponse,
} from "@/lib/api";
import { getSupersededRedirectTarget, patchForViolation } from "@/lib/patch-text";
import { SCAN_ACTIVE_STATUS_LABEL } from "@/lib/scan-machine";
import { SETTLE_ALREADY_SENT_MESSAGE, findMergedDraftIds } from "@/lib/settle";
import { TOAST_AUTO_DISMISS_MS, createLoomStore } from "@/store/loomStore";

function createDeferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (reason?: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

describe("loomStore", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it("starts unscanned before first scan, populates score on scan, and clears on reset", async () => {
    const client = new FixtureClient({ latencyMs: 0 });
    const store = createLoomStore({ client });
    await store.getState().loadWorkspace();

    expect(store.getState().hasScanned).toBe(false);
    expect(store.getState().score).toBeNull();
    expect(store.getState().violations).toEqual([]);
    expect(store.getState().patches).toEqual([]);

    await store.getState().runScan({
      sseOptions: { useFixtures: true, fixtureStepMs: 1 },
    });
    expect(store.getState().hasScanned).toBe(true);
    expect(store.getState().score).toMatchObject({
      score: 43,
      open: { high: 3, medium: 2, low: 3 },
    });
    expect(store.getState().patches).toEqual([]);
    expect(store.getState().planAnnouncement).toBe("");

    const planned = await store.getState().planFixes();
    expect(planned).toHaveLength(5);
    expect(store.getState().patches).toHaveLength(5);
    expect(store.getState().planAnnouncement).toBe("Planned 5 fixes ready to review.");

    store.getState().selectEvent("e02");
    store.getState().selectPatch("p_003");
    store.getState().toggleActionApproval("p_003", "a_005", true);
    expect(store.getState().selectedEventId).toBe("e02");
    expect(store.getState().selectedPatchId).toBe("p_003");
    expect(store.getState().approvedActionIdsByPatchId["p_003"]).toEqual(["a_005"]);

    await store.getState().resetWorkspace();
    expect(store.getState().hasScanned).toBe(false);
    expect(store.getState().score).toBeNull();
    expect(store.getState().selectedEventId).toBeNull();
    expect(store.getState().selectedPatchId).toBeNull();
    expect(store.getState().violations).toEqual([]);
    expect(store.getState().patches).toEqual([]);
    expect(store.getState().planAnnouncement).toBe("");
    expect(store.getState().approvedActionIdsByPatchId).toEqual({});
    expect(store.getState().planningPatches).toBe(false);
    expect(store.getState().patchNotFoundId).toBeNull();
    expect(store.getState().patchError).toBeNull();
  });

  it("does not report merge or revert success until the server responds", async () => {
    const client = new FixtureClient({ latencyMs: 0, initialScanned: true });
    const store = createLoomStore({ client });
    await store.getState().loadWorkspace();

    expect(store.getState().score?.score).toBe(43);
    expect(store.getState().patches.find((p) => p.id === "p_001")?.status).toBe("proposed");

    const deferredMerge = createDeferred<Awaited<ReturnType<typeof client.mergePatch>>>();
    const origMerge = client.mergePatch.bind(client);
    vi.spyOn(client, "mergePatch").mockImplementationOnce(() => deferredMerge.promise);

    const mergePromise = store.getState().mergePatch("p_001", { approvedActionIds: [] });

    expect(store.getState().mergingPatchId).toBe("p_001");
    expect(store.getState().toast).toBeNull();
    expect(store.getState().patches.find((p) => p.id === "p_001")?.status).toBe("proposed");
    expect(store.getState().score?.score).toBe(43);

    const realMerge = await origMerge("p_001", { approvedActionIds: [] });
    deferredMerge.resolve(realMerge);
    const mergedOk = await mergePromise;

    expect(mergedOk).toBe(true);
    expect(store.getState().mergingPatchId).toBeNull();
    expect(store.getState().patches.find((p) => p.id === "p_001")?.status).toBe("merged");
    expect(store.getState().score?.score).toBe(67);
    expect(store.getState().toast).toBeNull();
    expect(store.getState().lastMergeOutcome?.message).toBe(
      "Merged. Your week now has 2 fewer snags. Score 43 to 67."
    );

    const deferredRevert = createDeferred<Awaited<ReturnType<typeof client.revertPatch>>>();
    const origRevert = client.revertPatch.bind(client);
    vi.spyOn(client, "revertPatch").mockImplementationOnce(() => deferredRevert.promise);

    const revertPromise = store.getState().revertPatch("p_001");

    expect(store.getState().revertingPatchId).toBe("p_001");
    expect(store.getState().patches.find((p) => p.id === "p_001")?.status).toBe("merged");
    expect(store.getState().toast).toBeNull();

    const realRevert = await origRevert("p_001");
    deferredRevert.resolve(realRevert);
    const revertedOk = await revertPromise;

    expect(revertedOk).toBe(true);
    expect(store.getState().revertingPatchId).toBeNull();
    expect(store.getState().patches.find((p) => p.id === "p_001")?.status).toBe("reverted");
    expect(store.getState().score?.score).toBe(43);
    expect(store.getState().toast).toMatchObject({
      tone: "apricot",
      message: "Changes undone with the seam ripper.",
    });
  });

  it("leaves patch unmerged and keeps rejection inline without duplicate toast when merge fails", async () => {
    const client = new FixtureClient({ latencyMs: 0, initialScanned: true });
    const store = createLoomStore({ client });
    await store.getState().loadWorkspace();

    vi.spyOn(client, "mergePatch").mockRejectedValueOnce(
      new ApiError(409, "STALE_PATCH", "This plan is out of date. Review it again.")
    );

    const ok = await store.getState().mergePatch("p_001");
    expect(ok).toBe(false);
    expect(store.getState().mergingPatchId).toBeNull();
    expect(store.getState().patches.find((p) => p.id === "p_001")?.status).toBe("proposed");
    expect(store.getState().mergeStatus).toBe("rejected");
    expect(store.getState().mergeError).toBe("This plan is out of date. Review it again.");
    expect(store.getState().toast).toBeNull();
  });

  it("tracks scan progress labels from SSE, audit sample flag, actor filter, and safety check", async () => {
    vi.stubEnv("NEXT_PUBLIC_DEV_TOOLS", "1");
    const client = new FixtureClient({ latencyMs: 0 });
    const store = createLoomStore({ client });

    const scanOk = await store.getState().runScan({
      sseOptions: { useFixtures: true, fixtureStepMs: 1 },
    });

    expect(scanOk).toBe(true);
    expect(store.getState().scanStatus).toBe("done");
    expect(store.getState().scanEvents.map((e) => e.type)).toEqual([
      "ingest",
      "extract",
      "graph",
      "lint",
      "done",
    ]);
    expect(store.getState().scanProgressLabel).toBe(
      "Scan finished. Found 8 snags, 1 message set aside."
    );
    expect(store.getState().scanSummary).toEqual({
      factsCount: 8,
      suspiciousCount: 1,
      snagsCount: 8,
      readMessagesCount: 12,
    });
    expect(store.getState().auditIsSample).toBe(true);
    expect(store.getState().auditEntries.every((e) => e.isSample)).toBe(true);

    await store.getState().loadAudit("extractor");
    expect(store.getState().auditActorFilter).toBe("extractor");
    expect(store.getState().auditEntries.every((e) => e.actor === "extractor")).toBe(true);

    const safetyOk = await store.getState().runSafetyCheck();
    expect(safetyOk).toBe(true);
    expect(store.getState().safetyCheckResult?.decision).toBe("deny");
    expect(store.getState().toast?.tone).toBe("healed");

    await store.getState().loadAudit("policy");
    expect(store.getState().auditEntries.some((e) => e.event === "policy.deny")).toBe(true);
  });

  it("handles live HttpClient non-optimistic merge/revert, error preservation, and stream cancellation", async () => {
    const mergeDeferred = createDeferred<Response>();
    const revertDeferred = createDeferred<Response>();
    let currentScore = 43;
    let patchStatus: "proposed" | "merged" | "reverted" = "proposed";

    const mockFetch: typeof fetch = async (input, init) => {
      const url = new URL(String(input));
      const method = (init?.method ?? "GET").toUpperCase();
      if (url.pathname === "/api/loom") {
        return new Response(
          JSON.stringify({ ...loomFixture, violations: violationsFixture, score: currentScore }),
          { status: 200 }
        );
      }
      if (url.pathname === "/api/score") {
        return new Response(
          JSON.stringify({ score: currentScore, open: { high: 3, medium: 2, low: 3 } }),
          { status: 200 }
        );
      }
      if (url.pathname === "/api/patches") {
        const list = patchesFixture.map((p) =>
          p.id === "p_001" ? { ...p, status: patchStatus } : p
        );
        return new Response(JSON.stringify(list), { status: 200 });
      }
      if (url.pathname === "/api/audit") {
        return new Response(JSON.stringify(auditFixture), { status: 200 });
      }
      if (url.pathname === "/api/patches/p_001/settle") {
        return new Response(JSON.stringify(settleFixture), { status: 200 });
      }
      if (method === "POST" && url.pathname === "/api/patches/p_001/merge") {
        return mergeDeferred.promise;
      }
      if (method === "POST" && url.pathname === "/api/patches/p_001/revert") {
        return revertDeferred.promise;
      }
      if (method === "POST" && url.pathname === "/api/scan") {
        return new Response(JSON.stringify(scanFixture), { status: 200 });
      }
      if (method === "POST" && url.pathname === "/api/patches/plan") {
        return new Response(JSON.stringify(patchesFixture), { status: 200 });
      }
      if (method === "POST" && url.pathname === "/api/patches/replan") {
        return new Response(JSON.stringify(patchesReplanFixture), { status: 200 });
      }
      return new Response(JSON.stringify({ error: { code: "HTTP_404", message: "Not found" } }), {
        status: 404,
      });
    };

    const client = new HttpClient({ baseUrl: "http://localhost:8000", fetchFn: mockFetch });
    let sseSubscribed = false;
    const unsubSpy = vi.fn();
    const store = createLoomStore({
      client,
      subscribeSse: () => {
        sseSubscribed = true;
        return unsubSpy;
      },
    });

    await store.getState().loadWorkspace();
    expect(store.getState().auditIsSample).toBe(false);
    expect(store.getState().chainValid).toBe(true);
    expect(store.getState().selectedEventId).toBeNull();
    store.getState().selectEvent("e02");
    expect(store.getState().selectedEventId).toBe("e02");

    const pendingMerge = store.getState().mergePatch("p_001");
    expect(store.getState().mergingPatchId).toBe("p_001");
    expect(store.getState().toast).toBeNull();
    expect(store.getState().patches[0]?.status).toBe("proposed");

    patchStatus = "merged";
    currentScore = 67;
    mergeDeferred.resolve(new Response(JSON.stringify(patchMergeFixture), { status: 200 }));
    await pendingMerge;
    expect(store.getState().patches[0]?.status).toBe("merged");
    expect(store.getState().toast).toBeNull();
    expect(store.getState().mergeStatus).toBe("merged");

    const pendingRevert = store.getState().revertPatch("p_001");
    expect(store.getState().revertingPatchId).toBe("p_001");
    expect(store.getState().patches[0]?.status).toBe("merged");
    revertDeferred.resolve(
      new Response(JSON.stringify({ error: { code: "HTTP_409", message: "Locked" } }), {
        status: 409,
      })
    );
    const revertOk = await pendingRevert;
    expect(revertOk).toBe(false);
    expect(store.getState().patches[0]?.status).toBe("merged");
    expect(store.getState().toast).toMatchObject({
      tone: "snag",
      message: "This fix can no longer be undone.",
    });

    const scanPromise = store.getState().runScan();
    await vi.waitFor(() => expect(sseSubscribed).toBe(true));
    store.getState().cancelScanStream();
    const scanCompleted = await scanPromise;
    expect(unsubSpy).toHaveBeenCalledTimes(1);
    expect(scanCompleted).toBe(false);
    expect(store.getState().scanStatus).toBe("idle");
  });

  it("enforces scan state machine order, double-click guard, response gating, null counts, unsubscribe, and error rollback", async () => {
    const resolvedScan: SampledScanResponse = {
      ...(await new FixtureClient({ latencyMs: 0 }).runScan()),
      isSample: true,
    };

    vi.useFakeTimers();

    type SseHandlers = {
      onEvent: (ev: ScanEvent) => void;
      onError: (err: ApiError) => void;
      unsub: ReturnType<typeof vi.fn>;
    };
    const streams: SseHandlers[] = [];

    let scanCalls = 0;
    let currentScanDeferred = createDeferred<SampledScanResponse>();
    let shouldFailScan = false;

    const fakeClient = new FixtureClient({ latencyMs: 0 });
    const origRunScan = fakeClient.runScan.bind(fakeClient);
    vi.spyOn(fakeClient, "runScan").mockImplementation(async () => {
      scanCalls += 1;
      if (shouldFailScan) {
        throw new ApiError(500, "SERVER_ERROR", "Scan failed on the server.");
      }
      const overridden = await currentScanDeferred.promise;
      await origRunScan();
      return overridden;
    });

    const store = createLoomStore({
      client: fakeClient,
      subscribeSse: (onEvent, onError) => {
        const unsub = vi.fn();
        streams.push({ onEvent, onError: onError ?? (() => {}), unsub });
        return unsub;
      },
    });

    const loadPromise = store.getState().loadWorkspace();
    await vi.advanceTimersByTimeAsync(10);
    await loadPromise;
    expect(store.getState().hasScanned).toBe(false);
    expect(store.getState().scanStatus).toBe("idle");

    // 1. Start scan + test double-click ignored
    const scan1 = store.getState().runScan();
    expect(store.getState().scanStatus).toBe("scanning");
    expect(store.getState().scanStepIndex).toBe(0);
    expect(store.getState().scanProgressLabel).toBe(SCAN_ACTIVE_STATUS_LABEL);

    const duplicateClick = await store.getState().runScan();
    expect(duplicateClick).toBe(false);
    expect(scanCalls).toBe(1);
    expect(streams).toHaveLength(1);

    // 2. Advance SSE steps while API response has NOT resolved yet -> must NOT publish snags/score/done
    streams[0]!.onEvent({ type: "ingest", ts: loomFixture.now, message: "x", count: null });
    streams[0]!.onEvent({ type: "extract", ts: loomFixture.now, message: "x", count: null });
    expect(store.getState().scanStepIndex).toBe(1);
    streams[0]!.onEvent({ type: "graph", ts: loomFixture.now, message: "x", count: null });
    expect(store.getState().scanStepIndex).toBe(2);
    streams[0]!.onEvent({ type: "lint", ts: loomFixture.now, message: "x", count: null });
    expect(store.getState().scanStepIndex).toBe(3);
    streams[0]!.onEvent({ type: "done", ts: loomFixture.now, message: "x", count: null });

    expect(streams[0]!.unsub).toHaveBeenCalledTimes(1);
    expect(store.getState().scanStatus).toBe("scanning");
    expect(store.getState().hasScanned).toBe(false);
    expect(store.getState().violations).toEqual([]);
    expect(store.getState().score).toBeNull();

    // 3. Resolve ScanResponse -> transitions to done with null readMessagesCount handled cleanly
    currentScanDeferred.resolve(resolvedScan);
    await vi.advanceTimersByTimeAsync(20);
    const ok1 = await scan1;

    expect(ok1).toBe(true);
    expect(store.getState().scanStatus).toBe("done");
    expect(store.getState().hasScanned).toBe(true);
    expect(store.getState().violations).toHaveLength(8);
    expect(store.getState().score?.score).toBe(43);
    expect(store.getState().scanSummary).toEqual({
      factsCount: 8,
      suspiciousCount: 1,
      snagsCount: 8,
      readMessagesCount: null,
    });
    expect(store.getState().scanMachine).toMatchObject({
      phase: "done",
      summaryLines: ["Found 8 commitments", "Set aside 1 suspicious message", "Found 8 snags"],
      announcement: "Scan finished. Found 8 snags, 1 message set aside.",
    });

    // 4. Response arrives BEFORE final SSE done -> holds scanning until final done arrives
    currentScanDeferred = createDeferred<SampledScanResponse>();
    const scan2 = store.getState().runScan();
    expect(streams).toHaveLength(2);
    currentScanDeferred.resolve(resolvedScan);
    await vi.advanceTimersByTimeAsync(20);
    expect(store.getState().scanStatus).toBe("scanning");

    streams[1]!.onEvent({ type: "done", ts: loomFixture.now, message: "done", count: 8 });
    const ok2 = await scan2;
    expect(ok2).toBe(true);
    expect(streams[1]!.unsub).toHaveBeenCalledTimes(1);
    expect(store.getState().scanStatus).toBe("done");

    // 5. Error on subsequent scan leaves previous snags and score unchanged and returns to idle
    shouldFailScan = true;
    const prevViolations = store.getState().violations;
    const prevScore = store.getState().score;
    const scan3 = store.getState().runScan();
    await vi.advanceTimersByTimeAsync(20);
    const ok3 = await scan3;

    expect(ok3).toBe(false);
    expect(streams).toHaveLength(3);
    expect(streams[2]!.unsub).toHaveBeenCalledTimes(1);
    expect(store.getState().scanStatus).toBe("idle");
    expect(store.getState().scanStepIndex).toBeNull();
    expect(store.getState().hasScanned).toBe(true);
    expect(store.getState().violations).toBe(prevViolations);
    expect(store.getState().score).toBe(prevScore);
    expect(store.getState().toast).toMatchObject({
      tone: "snag",
      message: "Scan failed on the server.",
    });

    // 6. Starting scan and unmounting (cancelScanStream) unsubscribes immediately & leaves idle
    shouldFailScan = false;
    currentScanDeferred = createDeferred<SampledScanResponse>();
    const scan4 = store.getState().runScan();
    expect(streams).toHaveLength(4);
    store.getState().cancelScanStream();
    expect(streams[3]!.unsub).toHaveBeenCalledTimes(1);
    expect(store.getState().scanStatus).toBe("idle");
    currentScanDeferred.resolve(resolvedScan);
    await vi.advanceTimersByTimeAsync(20);
    expect(await scan4).toBe(false);
  });

  it("navigates weeks with from/to filtering, empty fixture weeks, goToWeekContaining, stale-response guard, and error rollback", async () => {
    const client = new FixtureClient({ latencyMs: 0, initialScanned: true });
    const getLoomSpy = vi.spyOn(client, "getLoom");
    const store = createLoomStore({ client });

    expect(store.getState().selectedWeek).toBe("2026-11-30");
    await store.getState().loadWorkspace();
    expect(getLoomSpy).toHaveBeenCalledWith({
      from: "2026-11-30T00:00:00+05:30",
      to: "2026-12-06T23:59:59+05:30",
    });
    expect(store.getState().loom?.events).toHaveLength(10);
    expect(store.getState().loom?.days).toEqual([
      "2026-11-30",
      "2026-12-01",
      "2026-12-02",
      "2026-12-03",
      "2026-12-04",
      "2026-12-05",
      "2026-12-06",
    ]);

    // Next week returns empty events with next week's 7 days
    const nextOk = await store.getState().goToNextWeek();
    expect(nextOk).toBe(true);
    expect(store.getState().selectedWeek).toBe("2026-12-07");
    expect(getLoomSpy).toHaveBeenLastCalledWith({
      from: "2026-12-07T00:00:00+05:30",
      to: "2026-12-13T23:59:59+05:30",
    });
    expect(store.getState().loom?.events).toEqual([]);
    expect(store.getState().loom?.days).toEqual([
      "2026-12-07",
      "2026-12-08",
      "2026-12-09",
      "2026-12-10",
      "2026-12-11",
      "2026-12-12",
      "2026-12-13",
    ]);

    // Previous week returns to fixture week
    const prevOk = await store.getState().goToPreviousWeek();
    expect(prevOk).toBe(true);
    expect(store.getState().selectedWeek).toBe("2026-11-30");
    expect(store.getState().loom?.events).toHaveLength(10);

    // goToWeekContaining jumps to v_006's week and selects v_006; invalid dueAt is rejected cleanly
    const badJump = await store.getState().goToWeekContaining("not-a-date");
    expect(badJump).toBe(false);
    expect(store.getState().selectedWeek).toBe("2026-11-30");

    const jumpOk = await store
      .getState()
      .goToWeekContaining("2026-12-07T23:59:00+05:30", { selectViolationId: "v_006" });
    expect(jumpOk).toBe(true);
    expect(store.getState().selectedWeek).toBe("2026-12-07");
    expect(store.getState().selectedViolationId).toBe("v_006");

    // goToThisWeek returns to sandbox now week
    await store.getState().goToThisWeek();
    expect(store.getState().selectedWeek).toBe("2026-11-30");
    expect(store.getState().loom?.events).toHaveLength(10);

    // Stale-response guard: out-of-order responses ignore any response for a week no longer selected
    const week1Deferred = createDeferred<SampledLoomResponse>();
    const week2Deferred = createDeferred<SampledLoomResponse>();
    getLoomSpy.mockImplementationOnce(() => week1Deferred.promise);
    getLoomSpy.mockImplementationOnce(() => week2Deferred.promise);

    const pNext1 = store.getState().goToNextWeek(); // requests 2026-12-07
    const pNext2 = store.getState().goToNextWeek(); // supersedes with 2026-12-14
    expect(store.getState().selectedWeek).toBe("2026-12-14");

    const week2Loom: SampledLoomResponse = {
      now: loomFixture.now,
      days: [
        "2026-12-14",
        "2026-12-15",
        "2026-12-16",
        "2026-12-17",
        "2026-12-18",
        "2026-12-19",
        "2026-12-20",
      ],
      events: [],
      commitments: [],
      violations: violationsFixture as SampledLoomResponse["violations"],
      score: 43,
      isSample: true,
    };
    const staleWeekLoom: SampledLoomResponse = {
      ...week2Loom,
      days: [
        "2026-12-07",
        "2026-12-08",
        "2026-12-09",
        "2026-12-10",
        "2026-12-11",
        "2026-12-12",
        "2026-12-13",
      ],
      events: [
        {
          id: "stale_ev",
          title: "Stale week event",
          start: "2026-12-07T10:00:00+05:30",
          end: "2026-12-07T11:00:00+05:30",
          location: null,
          movable: false,
          kind: "meeting",
          linkedFactId: null,
        },
      ],
    };

    week2Deferred.resolve(week2Loom);
    expect(await pNext2).toBe(true);
    week1Deferred.resolve(staleWeekLoom);
    expect(await pNext1).toBe(false);
    expect(store.getState().selectedWeek).toBe("2026-12-14");
    expect(store.getState().loom?.days[0]).toBe("2026-12-14");
    expect(store.getState().loom?.events).toEqual([]);

    // Error on week fetch leaves previous committed week shown with plain error message
    getLoomSpy.mockRejectedValueOnce(new ApiError(502, "loom", "Server unavailable."));
    const errOk = await store.getState().goToPreviousWeek();
    expect(errOk).toBe(false);
    expect(store.getState().selectedWeek).toBe("2026-12-14");
    expect(store.getState().loom?.days[0]).toBe("2026-12-14");
    expect(store.getState().loadingWeek).toBe(false);
    expect(store.getState().errorMessage).toBe("Server unavailable.");
    expect(store.getState().toast).toMatchObject({
      tone: "snag",
      message: "Server unavailable.",
    });
  });

  it("plans fixes explicitly, toggles per-patch approvals, and fetches patches with 404/error handling", async () => {
    const client = new FixtureClient({ latencyMs: 0 });
    const store = createLoomStore({ client });
    await store.getState().loadWorkspace();
    await store.getState().runScan({
      sseOptions: { useFixtures: true, fixtureStepMs: 1 },
    });
    expect(store.getState().patches).toEqual([]);

    const planDeferred = createDeferred<Awaited<ReturnType<typeof client.planPatches>>>();
    const origPlan = client.planPatches.bind(client);
    const planSpy = vi
      .spyOn(client, "planPatches")
      .mockImplementationOnce(() => planDeferred.promise);

    const pPlan1 = store.getState().planFixes();
    expect(store.getState().planningPatches).toBe(true);
    // Duplicate planFixes click while in flight is ignored
    expect(await store.getState().planFixes()).toBeNull();
    expect(planSpy).toHaveBeenCalledTimes(1);

    planDeferred.resolve(await origPlan());
    const result = await pPlan1;
    expect(result).toHaveLength(5);
    expect(store.getState().planningPatches).toBe(false);
    expect(store.getState().patches.map((p) => p.id)).toHaveLength(5);

    // Toggle per-patch approvals on and off without duplicates
    store.getState().toggleActionApproval("p_003", "a_005");
    expect(store.getState().approvedActionIdsByPatchId["p_003"]).toEqual(["a_005"]);
    store.getState().toggleActionApproval("p_003", "a_005", true);
    expect(store.getState().approvedActionIdsByPatchId["p_003"]).toEqual(["a_005"]);
    store.getState().toggleActionApproval("p_003", "a_005");
    expect(store.getState().approvedActionIdsByPatchId["p_003"]).toEqual([]);

    // Plain-language error when planning fails keeps scanned snags intact
    planSpy.mockRejectedValueOnce(new ApiError(503, "patches-plan", "Planner temporarily down."));
    const failedPlan = await store.getState().planFixes();
    expect(failedPlan).toBeNull();
    expect(store.getState().planningPatches).toBe(false);
    expect(store.getState().errorMessage).toBe("Planner temporarily down.");
    expect(store.getState().violations).toHaveLength(8);

    // Fetch existing patch, missing patch (404), and failing patch
    const fetched = await store.getState().fetchPatch("p_003");
    expect(fetched?.id).toBe("p_003");
    expect(store.getState().patchNotFoundId).toBeNull();
    expect(store.getState().patchError).toBeNull();

    const missing = await store.getState().fetchPatch("p_missing");
    expect(missing).toBeNull();
    expect(store.getState().patchNotFoundId).toBe("p_missing");
    expect(store.getState().patchError).toBeNull();

    vi.spyOn(client, "getPatch").mockRejectedValueOnce(
      new ApiError(500, "patch-get", "Could not read fix from store.")
    );
    const broken = await store.getState().fetchPatch("p_broken");
    expect(broken).toBeNull();
    expect(store.getState().patchNotFoundId).toBeNull();
    expect(store.getState().patchError).toBe("Could not read fix from store.");

    // Fetch read-only shadow preview for p_001 & p_003, verify caching and reset clearing
    const previewSpy = vi.spyOn(client, "getPatchPreview");
    const preview1 = await store.getState().fetchPatchPreview("p_001");
    expect(preview1?.before.score).toBe(43);
    expect(preview1?.after.score).toBe(67);
    expect(preview1?.priorProposedPatchIds).toEqual([]);
    expect(store.getState().previewByPatchId["p_001"]).toEqual(preview1);
    expect(store.getState().loadingPreviewId).toBeNull();

    // Cached repeat call skips API round-trip unless force: true
    await store.getState().fetchPatchPreview("p_001");
    expect(previewSpy).toHaveBeenCalledTimes(1);

    const preview3 = await store.getState().fetchPatchPreview("p_003");
    expect(preview3?.before.score).toBe(43);
    expect(preview3?.after.score).toBe(49);
    expect(preview3?.priorProposedPatchIds).toEqual(["p_001", "p_002"]);

    previewSpy.mockRejectedValueOnce(new ApiError(502, "patch-preview", "Preview failed."));
    const failedPreview = await store.getState().fetchPatchPreview("p_002");
    expect(failedPreview).toBeNull();
    expect(store.getState().previewError).toBe("Preview failed.");
    expect(store.getState().loadingPreviewId).toBeNull();

    await store.getState().resetWorkspace();
    expect(store.getState().previewByPatchId).toEqual({});
    expect(store.getState().previewError).toBeNull();
  });

  it("auto-dismisses toasts after 6 seconds and clears them across route navigation", async () => {
    vi.useFakeTimers();
    const client = new FixtureClient({ latencyMs: 0 });
    const store = createLoomStore({ client });

    store.getState().setActiveRoute("/app");
    store.getState().showToast("Planned 5 fixes ready to review.", "apricot");
    expect(store.getState().toast?.message).toBe("Planned 5 fixes ready to review.");

    await vi.advanceTimersByTimeAsync(TOAST_AUTO_DISMISS_MS - 100);
    expect(store.getState().toast?.message).toBe("Planned 5 fixes ready to review.");

    await vi.advanceTimersByTimeAsync(150);
    expect(store.getState().toast).toBeNull();

    // Navigating to a patch page clears any active toast immediately and never brings it back
    store.getState().showToast("Planned 5 fixes ready to review.", "apricot");
    expect(store.getState().toast).not.toBeNull();
    store.getState().setActiveRoute("/app/patch/p_001");
    expect(store.getState().toast).toBeNull();
    store.getState().setActiveRoute("/app");
    expect(store.getState().toast).toBeNull();
  });

  it("tracks action edits, clears approvals on edit, supports undo, and clears on stale/re-plan/reset", async () => {
    const client = new FixtureClient({ latencyMs: 0, initialScanned: true });
    const store = createLoomStore({ client });
    await store.getState().loadWorkspace();

    // Approve p_003_a_1, then apply a tested edit -> approval for p_003_a_1 is cleared
    store.getState().toggleActionApproval("p_003", "p_003_a_1", true);
    expect(store.getState().approvedActionIdsByPatchId["p_003"]).toEqual(["p_003_a_1"]);

    const moveEdit = { start: "2026-12-03T12:00:00+05:30" };
    const movePreview = await store.getState().previewPatchEdits("p_003", { p_003_a_1: moveEdit });
    expect(movePreview.verification).toEqual(patchEditMoveFixture.verification);
    store.getState().applyActionEdit("p_003", "p_003_a_1", moveEdit, movePreview);

    expect(store.getState().editsByPatchId["p_003"]).toEqual({ p_003_a_1: moveEdit });
    expect(store.getState().editedPreviewByPatchId["p_003"]).toEqual(movePreview);
    expect(store.getState().approvedActionIdsByPatchId["p_003"]).toBeUndefined();

    // Undo my edits clears edits and edited preview cleanly
    store.getState().clearPatchEdits("p_003");
    expect(store.getState().editsByPatchId["p_003"]).toBeUndefined();
    expect(store.getState().editedPreviewByPatchId["p_003"]).toBeUndefined();

    // Apply edit to p_001, then re-plan clears all pending edits
    const wbEdit = { start: "2026-12-02T18:00:00+05:30", end: "2026-12-02T19:00:00+05:30" };
    const wbPreview = await store.getState().previewPatchEdits("p_001", { p_001_a_1: wbEdit });
    expect(wbPreview.verification).toEqual(patchEditWorkblockFixture.verification);
    store.getState().applyActionEdit("p_001", "p_001_a_1", wbEdit, wbPreview);
    expect(store.getState().editsByPatchId["p_001"]).toEqual({ p_001_a_1: wbEdit });

    await store.getState().planFixes();
    expect(store.getState().editsByPatchId).toEqual({});
    expect(store.getState().editedPreviewByPatchId).toEqual({});

    // Apply edit again, then simulate stale 409 on preview -> edits cleared automatically
    store.getState().applyActionEdit("p_001", "p_001_a_1", wbEdit, wbPreview);
    vi.spyOn(client, "getPatchPreview").mockRejectedValueOnce(
      new ApiError(409, "STALE_PATCH", "This plan is out of date. Review it again.")
    );
    await store.getState().fetchPatchPreview("p_001", { force: true });
    expect(store.getState().editsByPatchId["p_001"]).toBeUndefined();
    expect(store.getState().editedPreviewByPatchId["p_001"]).toBeUndefined();

    // Reset workspace also clears edits cleanly
    store.getState().applyActionEdit("p_001", "p_001_a_1", wbEdit, wbPreview);
    await store.getState().resetWorkspace();
    expect(store.getState().editsByPatchId).toEqual({});
    expect(store.getState().editedPreviewByPatchId).toEqual({});
  });

  it("enforces B10b merge call order, clearing only after success, double-click guard, and replan next fix", async () => {
    const client = new FixtureClient({ latencyMs: 0, initialScanned: true });
    const store = createLoomStore({ client });
    await store.getState().loadWorkspace();

    const wbEdit = { start: "2026-12-02T18:00:00+05:30", end: "2026-12-02T19:00:00+05:30" };
    const wbPreview = await store.getState().previewPatchEdits("p_001", { p_001_a_1: wbEdit });
    store.getState().applyActionEdit("p_001", "p_001_a_1", wbEdit, wbPreview);
    store.getState().toggleActionApproval("p_001", "p_001_a_1", true);

    const callOrder: string[] = [];
    const mergeDeferred = createDeferred<Awaited<ReturnType<typeof client.mergePatch>>>();
    const origMerge = client.mergePatch.bind(client);
    const origReplan = client.replanPatches.bind(client);
    const origGetLoom = client.getLoom.bind(client);

    const mergeSpy = vi.spyOn(client, "mergePatch").mockImplementationOnce(async () => {
      callOrder.push("merge");
      return mergeDeferred.promise;
    });
    vi.spyOn(client, "replanPatches").mockImplementation(async (req) => {
      callOrder.push("replan");
      return origReplan(req);
    });
    vi.spyOn(client, "getLoom").mockImplementation(async (range) => {
      callOrder.push("getLoom");
      return origGetLoom(range);
    });

    const p1 = store.getState().mergePatch("p_001");
    // Double call while merging is ignored immediately.
    const dup = await store.getState().mergePatch("p_001");
    expect(dup).toBe(false);
    expect(mergeSpy).toHaveBeenCalledTimes(1);

    // Pending edits, approvals, score, and patch status remain untouched before server answers.
    expect(store.getState().mergeStatus).toBe("merging");
    expect(store.getState().mergingPatchId).toBe("p_001");
    expect(store.getState().score?.score).toBe(43);
    expect(store.getState().patches.find((p) => p.id === "p_001")?.status).toBe("proposed");
    expect(store.getState().editsByPatchId["p_001"]).toEqual({ p_001_a_1: wbEdit });
    expect(store.getState().approvedActionIdsByPatchId["p_001"]).toEqual(["p_001_a_1"]);
    expect(store.getState().lastMergeOutcome).toBeNull();

    const realMerge = await origMerge("p_001", {
      approvedActionIds: ["p_001_a_1"],
      edits: { p_001_a_1: wbEdit },
    });
    mergeDeferred.resolve(realMerge);
    expect(await p1).toBe(true);

    // Order: merge -> replan -> getLoom refresh.
    expect(callOrder.slice(0, 3)).toEqual(["merge", "replan", "getLoom"]);
    expect(store.getState().mergeStatus).toBe("merged");
    expect(store.getState().mergingPatchId).toBeNull();
    expect(store.getState().editsByPatchId["p_001"]).toBeUndefined();
    expect(store.getState().approvedActionIdsByPatchId["p_001"]).toBeUndefined();
    expect(store.getState().score?.score).toBe(67);
    expect(store.getState().violations.filter((v) => v.status === "open")).toHaveLength(6);

    const patchesAfter = store.getState().patches;
    expect(patchesAfter.find((p) => p.id === "p_001")?.status).toBe("merged");
    expect(patchesAfter.find((p) => p.id === "p_002")?.status).toBe("superseded");
    const proposedAfter = patchesAfter.filter((p) => p.status === "proposed");
    expect(proposedAfter.map((p) => p.id)).toEqual(["p_006", "p_007", "p_008", "p_009"]);
    expect(store.getState().lastMergeOutcome).toEqual({
      patchId: "p_001",
      status: "merged",
      scoreBefore: 43,
      scoreAfter: 67,
      snagsResolved: 2,
      nextFixId: "p_006",
      replannedCount: 4,
      message: "Merged. Your week now has 2 fewer snags. Score 43 to 67.",
    });
  });

  it("keeps edits and state on 422, 409 edit conflict, 409 stale, and 400 approval rejections with distinct messages", async () => {
    const client = new FixtureClient({ latencyMs: 0, initialScanned: true });
    const store = createLoomStore({ client });
    await store.getState().loadWorkspace();

    const wbEdit = { start: "2026-12-02T18:00:00+05:30", end: "2026-12-02T19:00:00+05:30" };
    const wbPreview = await store.getState().previewPatchEdits("p_001", { p_001_a_1: wbEdit });
    store.getState().applyActionEdit("p_001", "p_001_a_1", wbEdit, wbPreview);

    // 409 edit conflict keeps edits & offers "test-again".
    vi.spyOn(client, "mergePatch").mockRejectedValueOnce(
      new ApiError(409, "EDIT_CONFLICT", patchMergeRejected409Fixture.error.message)
    );
    expect(await store.getState().mergePatch("p_001")).toBe(false);
    expect(store.getState().mergeStatus).toBe("rejected");
    expect(store.getState().mergeErrorStatus).toBe(409);
    expect(store.getState().mergeErrorCode).toBe("EDIT_CONFLICT");
    expect(store.getState().mergeRecoveryAction).toBe("test-again");
    expect(store.getState().mergeError).toBe(patchMergeRejected409Fixture.error.message);
    expect(store.getState().editsByPatchId["p_001"]).toEqual({ p_001_a_1: wbEdit });
    expect(store.getState().score?.score).toBe(43);

    // 422 invalid edit keeps edits & offers "test-again".
    vi.spyOn(client, "mergePatch").mockRejectedValueOnce(
      new ApiError(422, "VALIDATION_ERROR", "End time must be after start time.")
    );
    expect(await store.getState().mergePatch("p_001")).toBe(false);
    expect(store.getState().mergeErrorStatus).toBe(422);
    expect(store.getState().mergeErrorCode).toBe("VALIDATION_ERROR");
    expect(store.getState().mergeRecoveryAction).toBe("test-again");
    expect(store.getState().editsByPatchId["p_001"]).toEqual({ p_001_a_1: wbEdit });

    // 409 stale plan keeps edits & offers "plan-again".
    vi.spyOn(client, "mergePatch").mockRejectedValueOnce(
      new ApiError(409, "STALE_PATCH", "This plan is out of date. Review it again.")
    );
    expect(await store.getState().mergePatch("p_001")).toBe(false);
    expect(store.getState().mergeErrorStatus).toBe(409);
    expect(store.getState().mergeErrorCode).toBe("STALE_PATCH");
    expect(store.getState().mergeRecoveryAction).toBe("plan-again");
    expect(store.getState().editsByPatchId["p_001"]).toEqual({ p_001_a_1: wbEdit });

    // 400 approval required on p_003 keeps state & identifies missing approval cleanly.
    expect(await store.getState().mergePatch("p_003", { approvedActionIds: [] })).toBe(false);
    expect(store.getState().mergeStatus).toBe("rejected");
    expect(store.getState().mergeErrorStatus).toBe(400);
    expect(store.getState().mergeErrorCode).toBe("APPROVAL_REQUIRED");
    expect(store.getState().mergeRecoveryAction).toBe("approve");
    expect(store.getState().mergeError).toBe(patchMergeApproval400Fixture.error.message);
    expect(store.getState().mergeError).not.toContain("{");
  });

  it("refetches server truth on reload during merging and drops out-of-order patch answers", async () => {
    const client = new FixtureClient({ latencyMs: 0, initialScanned: true });
    const store = createLoomStore({ client });
    await store.getState().loadWorkspace();

    const baseP1 = structuredClone(patchesFixture[0] as ChangeSet);
    const getPatchSpy = vi
      .spyOn(client, "getPatch")
      .mockResolvedValueOnce({ ...baseP1, status: "merging", isSample: true })
      .mockResolvedValueOnce({ ...baseP1, status: "merged", isSample: true });

    await store.getState().fetchPatch("p_001");
    expect(store.getState().mergeStatus).toBe("merging");
    expect(store.getState().mergingPatchId).toBe("p_001");

    // Second load on same cached patch must still hit server and settle to merged.
    await store.getState().fetchPatch("p_001");
    expect(getPatchSpy).toHaveBeenCalledTimes(2);
    expect(store.getState().mergeStatus).toBe("merged");
    expect(store.getState().mergingPatchId).toBeNull();

    // Out-of-order fetchPatch: newer p_003 settles before older p_002 -> stale p_002 is ignored.
    const d2 = createDeferred<Sampled<ChangeSet>>();
    const d3 = createDeferred<Sampled<ChangeSet>>();
    getPatchSpy.mockImplementationOnce(() => d2.promise).mockImplementationOnce(() => d3.promise);

    const req2 = store.getState().fetchPatch("p_002");
    const req3 = store.getState().fetchPatch("p_003");
    d3.resolve({ ...(patchesFixture[2] as ChangeSet), isSample: true });
    expect((await req3)?.id).toBe("p_003");
    d2.resolve({ ...(patchesFixture[1] as ChangeSet), isSample: true });
    expect(await req2).toBeNull();
    expect(store.getState().selectedPatchId).toBe("p_003");
  });

  it("renders replaced notice and new first fix link on superseded patches and hides superseded fixes from active queue", async () => {
    const client = new FixtureClient({ latencyMs: 0, initialScanned: true });
    const store = createLoomStore({ client });
    await store.getState().loadWorkspace();
    expect(await store.getState().mergePatch("p_001", { approvedActionIds: [] })).toBe(true);

    const allPatches = store.getState().patches;
    const p2 = allPatches.find((p) => p.id === "p_002")!;
    expect(p2.status).toBe("superseded");
    expect(getSupersededRedirectTarget(p2, allPatches)?.id).toBe("p_006");
    expect(patchForViolation(allPatches, "v_005")?.id).toBe("p_007");

    const html = renderToStaticMarkup(
      React.createElement(SupersededPatchNotice, {
        patch: p2,
        patches: allPatches,
        isSampleMode: true,
      })
    );
    expect(html).toContain("This fix was replaced by a new plan");
    expect(html).toContain('href="/app/patch/p_006"');
    expect(html).toContain("Fix 1 of 4");
    expect(html).not.toContain('data-testid="stitch-plan"');

    // Keep AppPatchView export referenced & smoke-checked safely too.
    expect(AppPatchView).toBeTypeOf("function");

    const queueHtml = renderToStaticMarkup(
      React.createElement(FixesReadySection, {
        patches: allPatches,
        violations: store.getState().violations as Sampled<Violation>[],
      })
    );
    expect(queueHtml).toContain("4 fixes ready");
    expect(queueHtml).toContain('data-patch-card="p_006"');
    expect(queueHtml).not.toContain('data-patch-card="p_002"');
    expect(queueHtml).not.toContain('data-patch-card="p_001"');
  });

  it("manages send-patch preparation, settle reload truth, in-window cancel restoring draft, and 409 SETTLE_ALREADY_SENT race", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-05T14:00:00.000Z"));
    const client = new FixtureClient({ latencyMs: 0, initialScanned: true });
    const store = createLoomStore({ client });
    await store.getState().loadWorkspace();

    // Merge p_005 draft patch -> draft becomes eligible for "Prepare to send"
    expect(await store.getState().mergePatch("p_005", { approvedActionIds: [] })).toBe(true);
    const eligibleDraftIds = findMergedDraftIds(
      store.getState().patches,
      store.getState().settleByPatchId
    );
    expect(eligibleDraftIds).toEqual(["dr_fx_p_005_a_1"]);
    const draftId = eligibleDraftIds[0]!;

    // prepareSendPatch tracks preparingSendDraftId while pending and blocks double click
    const deferredSend = createDeferred<Awaited<ReturnType<typeof client.createSendPatch>>>();
    const origCreateSend = client.createSendPatch.bind(client);
    const createSendSpy = vi
      .spyOn(client, "createSendPatch")
      .mockImplementationOnce(() => deferredSend.promise);

    const pPrepare = store.getState().prepareSendPatch(draftId);
    expect(store.getState().preparingSendDraftId).toBe(draftId);
    expect(await store.getState().prepareSendPatch(draftId)).toBeNull();
    expect(createSendSpy).toHaveBeenCalledTimes(1);

    deferredSend.resolve(await origCreateSend(draftId));
    const sendPatch1 = await pPrepare;
    expect(sendPatch1?.title).toBe("Send reply to Neha");
    expect(store.getState().preparingSendDraftId).toBeNull();
    // Draft is locked while proposed send patch exists
    expect(findMergedDraftIds(store.getState().patches, store.getState().settleByPatchId)).toEqual(
      []
    );

    // Merge send patch -> settle status and monotonic receipt timestamp stored
    expect(
      await store.getState().mergePatch(sendPatch1!.id, {
        approvedActionIds: [sendPatch1!.actions[0]!.id],
      })
    ).toBe(true);
    expect(store.getState().settleByPatchId[sendPatch1!.id]?.[0]?.state).toBe("scheduled");
    expect(store.getState().settleReceiptMsByPatchId[sendPatch1!.id]).toEqual(expect.any(Number));

    // Reloading workspace on a fresh store fetches server settle truth for merged send patches
    const reloadedStore = createLoomStore({ client });
    await reloadedStore.getState().loadWorkspace();
    expect(reloadedStore.getState().settleByPatchId[sendPatch1!.id]?.[0]?.state).toBe("scheduled");
    expect(reloadedStore.getState().settleReceiptMsByPatchId[sendPatch1!.id]).toEqual(
      expect.any(Number)
    );

    // Cancel inside window tracks cancellingPatchId, reverts patch, sets settle cancelled, and restores draft
    await vi.advanceTimersByTimeAsync(4000);
    const deferredCancel = createDeferred<Awaited<ReturnType<typeof client.revertPatch>>>();
    const origRevert = client.revertPatch.bind(client);
    vi.spyOn(client, "revertPatch").mockImplementationOnce(() => deferredCancel.promise);

    const pCancel = store.getState().cancelScheduledSend(sendPatch1!.id);
    expect(store.getState().cancellingPatchId).toBe(sendPatch1!.id);
    expect(await store.getState().cancelScheduledSend(sendPatch1!.id)).toBe(false);

    deferredCancel.resolve(await origRevert(sendPatch1!.id));
    expect(await pCancel).toBe(true);
    expect(store.getState().cancellingPatchId).toBeNull();
    expect(store.getState().patches.find((p) => p.id === sendPatch1!.id)?.status).toBe("reverted");
    expect(store.getState().settleByPatchId[sendPatch1!.id]?.[0]?.state).toBe("cancelled");
    expect(store.getState().errorMessage).toBeNull();
    expect(findMergedDraftIds(store.getState().patches, store.getState().settleByPatchId)).toEqual([
      draftId,
    ]);

    // Reschedule, advance past settle window without polling first, then cancel -> 409 SETTLE_ALREADY_SENT race
    const sendPatch2 = await store.getState().prepareSendPatch(draftId);
    expect(sendPatch2).not.toBeNull();
    expect(
      await store.getState().mergePatch(sendPatch2!.id, {
        approvedActionIds: [sendPatch2!.actions[0]!.id],
      })
    ).toBe(true);
    expect(store.getState().settleByPatchId[sendPatch2!.id]?.[0]?.state).toBe("scheduled");

    await vi.advanceTimersByTimeAsync(25_000);
    const raceOk = await store.getState().cancelScheduledSend(sendPatch2!.id);
    expect(raceOk).toBe(false);
    expect(store.getState().cancellingPatchId).toBeNull();
    expect(store.getState().settleByPatchId[sendPatch2!.id]?.[0]?.state).toBe("sent");
    expect(store.getState().settleOutcomeMessageByPatchId[sendPatch2!.id]).toBe(
      SETTLE_ALREADY_SENT_MESSAGE
    );
    expect(store.getState().mergeError).toBeNull();
    expect(store.getState().errorMessage).toBeNull();
    expect(store.getState().toast).toBeNull();
    expect(findMergedDraftIds(store.getState().patches, store.getState().settleByPatchId)).toEqual(
      []
    );
  });

  it("handles patch-route revert silence, concurrent double-revert guard, replanning, and draft lock errors", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-05T14:00:00.000Z"));
    const client = new FixtureClient({ latencyMs: 0, initialScanned: true });
    const store = createLoomStore({ client });
    store.getState().setActiveRoute("/app/patch/p_001");
    await store.getState().loadWorkspace();

    const p1 = store.getState().patches.find((p) => p.id === "p_001");
    expect(p1).toBeTruthy();
    expect(await store.getState().mergePatch("p_001")).toBe(true);
    expect(store.getState().score?.score).toBe(67);

    // Concurrent double-revert call is ignored while first revert is in flight
    const deferredRevert = createDeferred<Awaited<ReturnType<typeof client.revertPatch>>>();
    const origRevert = client.revertPatch.bind(client);
    const revertSpy = vi
      .spyOn(client, "revertPatch")
      .mockImplementationOnce(() => deferredRevert.promise);

    const revertOne = store.getState().revertPatch("p_001");
    expect(store.getState().revertingPatchId).toBe("p_001");
    expect(await store.getState().revertPatch("p_001")).toBe(false);
    expect(revertSpy).toHaveBeenCalledTimes(1);

    deferredRevert.resolve(await origRevert("p_001"));
    expect(await revertOne).toBe(true);

    // On /app/patch/[id], toast is suppressed to keep patch-reverted-status single live announcement
    expect(store.getState().toast).toBeNull();
    expect(store.getState().patches.find((p) => p.id === "p_001")?.status).toBe("reverted");
    expect(store.getState().score?.score).toBe(43);
    expect(store.getState().patches.some((p) => p.status === "proposed")).toBe(true);

    // Merge replanned draft patch, schedule a send, and verify reverting draft patch is blocked
    const draftPatch = store
      .getState()
      .patches.find(
        (p) => p.status === "proposed" && p.actions.some((a) => a.tool === "mail_create_draft")
      );
    expect(draftPatch).toBeTruthy();
    expect(await store.getState().mergePatch(draftPatch!.id)).toBe(true);
    const [draftId] = findMergedDraftIds(
      store.getState().patches,
      store.getState().settleByPatchId
    );
    expect(draftId).toBeTruthy();

    const sendPatch = await store.getState().prepareSendPatch(draftId!);
    expect(sendPatch).not.toBeNull();
    expect(
      await store.getState().mergePatch(sendPatch!.id, {
        approvedActionIds: [sendPatch!.actions[0]!.id],
      })
    ).toBe(true);

    expect(await store.getState().revertPatch(draftPatch!.id)).toBe(false);
    expect(store.getState().revertError).toMatch(/queued in a settle window/i);

    // After settle window expires, reverting the draft patch hits 409 SETTLE_ALREADY_SENT cleanly
    await vi.advanceTimersByTimeAsync(25_000);
    expect(await store.getState().revertPatch(draftPatch!.id)).toBe(false);
    expect(store.getState().revertErrorCode).toBe("SETTLE_ALREADY_SENT");
    expect(store.getState().revertError).toBe(SETTLE_ALREADY_SENT_MESSAGE);
    expect(store.getState().peopleById).toMatchObject({
      p_dev: "Dev Kulkarni",
      p_neha: "Neha Sharma",
      p_rohan: "Rohan Iyer",
    });
    expect(store.getState().peopleById.p_evil).toBeUndefined();
  });

  it("tracks loadingAudit, auditError, firstBrokenSeq, and retry recovery in loadAudit", async () => {
    let failAudit = true;
    const firstBrokenSeq = 9;
    const chainValid = false;
    const deferredAudit = createDeferred<Response>();

    const mockFetch: typeof fetch = async (input) => {
      const url = String(input);
      if (url.includes("/api/audit")) {
        if (failAudit) {
          return new Response(
            JSON.stringify({ error: { code: "HTTP_500", message: "Database temporarily busy" } }),
            { status: 500 }
          );
        }
        return await deferredAudit.promise;
      }
      if (url.includes("/api/people")) {
        return new Response(JSON.stringify(peopleFixture), { status: 200 });
      }
      if (url.includes("/api/patches")) {
        return new Response(JSON.stringify(patchesFixture), { status: 200 });
      }
      if (url.includes("/api/score")) {
        return new Response(JSON.stringify({ score: 67, open: { high: 1, medium: 1, low: 0 } }), {
          status: 200,
        });
      }
      if (url.includes("/api/loom")) {
        return new Response(JSON.stringify(loomFixture), { status: 200 });
      }
      return new Response(JSON.stringify({}), { status: 404 });
    };

    const client = new HttpClient({ baseUrl: "http://localhost:8000", fetchFn: mockFetch });
    const store = createLoomStore({ client });

    await store.getState().loadAudit(null);
    expect(store.getState().loadingAudit).toBe(false);
    expect(store.getState().auditError).toBe(
      "Something went wrong on our side. Nothing was changed. Try again."
    );
    expect(store.getState().auditEntries).toEqual([]);

    failAudit = false;
    const retryPromise = store.getState().loadAudit(null);
    expect(store.getState().loadingAudit).toBe(true);
    expect(store.getState().auditError).toBeNull();

    deferredAudit.resolve(
      new Response(
        JSON.stringify({
          entries: auditFixture.entries,
          chainValid,
          firstBrokenSeq,
          isSample: false,
        }),
        { status: 200 }
      )
    );
    await retryPromise;

    expect(store.getState().loadingAudit).toBe(false);
    expect(store.getState().auditError).toBeNull();
    expect(store.getState().chainValid).toBe(false);
    expect(store.getState().firstBrokenSeq).toBe(9);
    expect(store.getState().auditEntries.length).toBe(auditFixture.entries.length);
  });
});
