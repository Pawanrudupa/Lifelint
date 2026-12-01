import { afterEach, describe, expect, it, vi } from "vitest";
import auditFixture from "@contracts/fixtures/audit.json";
import loomFixture from "@contracts/fixtures/loom.json";
import patchMergeFixture from "@contracts/fixtures/patch-merge.json";
import patchesFixture from "@contracts/fixtures/patches.json";
import scanFixture from "@contracts/fixtures/scan.json";
import settleFixture from "@contracts/fixtures/settle.json";
import violationsFixture from "@contracts/fixtures/violations.json";
import { ApiError, FixtureClient, HttpClient } from "@/lib/api";
import { createLoomStore } from "@/store/loomStore";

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
    expect(store.getState().patches).toHaveLength(5);

    store.getState().selectEvent("e02");
    expect(store.getState().selectedEventId).toBe("e02");

    await store.getState().resetWorkspace();
    expect(store.getState().hasScanned).toBe(false);
    expect(store.getState().score).toBeNull();
    expect(store.getState().selectedEventId).toBeNull();
    expect(store.getState().violations).toEqual([]);
    expect(store.getState().patches).toEqual([]);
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
    expect(store.getState().toast).toMatchObject({
      tone: "healed",
      message: "Patch stitched into your week.",
    });

    const deferredRevert = createDeferred<Awaited<ReturnType<typeof client.revertPatch>>>();
    const origRevert = client.revertPatch.bind(client);
    vi.spyOn(client, "revertPatch").mockImplementationOnce(() => deferredRevert.promise);

    const revertPromise = store.getState().revertPatch("p_001");

    expect(store.getState().revertingPatchId).toBe("p_001");
    expect(store.getState().patches.find((p) => p.id === "p_001")?.status).toBe("merged");
    expect(store.getState().toast?.message).toBe("Patch stitched into your week.");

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

  it("leaves patch unmerged and raises a snag toast when merge fails", async () => {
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
    expect(store.getState().toast).toMatchObject({
      tone: "snag",
      message: "This plan is out of date. Review it again.",
    });
  });

  it("tracks scan progress labels from SSE, audit sample flag, actor filter, and safety check", async () => {
    vi.stubEnv("NEXT_PUBLIC_DEV_TOOLS", "1");
    const client = new FixtureClient({ latencyMs: 0 });
    const store = createLoomStore({ client });

    const scanOk = await store.getState().runScan({
      sseOptions: { useFixtures: true, fixtureStepMs: 1 },
    });

    expect(scanOk).toBe(true);
    expect(store.getState().scanStatus).toBe("idle");
    expect(store.getState().scanEvents.map((e) => e.type)).toEqual([
      "ingest",
      "extract",
      "graph",
      "lint",
      "done",
    ]);
    expect(store.getState().scanProgressLabel).toBe("Scan complete");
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
    expect(store.getState().toast?.tone).toBe("healed");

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
      message: "This patch can no longer be undone.",
    });

    const scanPromise = store.getState().runScan();
    await vi.waitFor(() => expect(sseSubscribed).toBe(true));
    store.getState().cancelScanStream();
    const scanCompleted = await scanPromise;
    expect(unsubSpy).toHaveBeenCalledTimes(1);
    expect(scanCompleted).toBe(false);
    expect(store.getState().scanStatus).toBe("idle");
  });
});
