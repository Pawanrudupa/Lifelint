import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import auditFixture from "@contracts/fixtures/audit.json";
import loomFixture from "@contracts/fixtures/loom.json";
import patchMergeApproval400Fixture from "@contracts/fixtures/patch-merge-approval-400.json";
import patchMergeRejected409Fixture from "@contracts/fixtures/patch-merge-rejected-409.json";
import patchMergeFixture from "@contracts/fixtures/patch-merge.json";
import patchRevertFixture from "@contracts/fixtures/patch-revert.json";
import patchSendCreateFixture from "@contracts/fixtures/patch-send-create.json";
import patchesReplanFixture from "@contracts/fixtures/patches-replan.json";
import patchesFixture from "@contracts/fixtures/patches.json";
import peopleFixture from "@contracts/fixtures/people.json";
import safetyCheckFixture from "@contracts/fixtures/safety-check.json";
import scanFixture from "@contracts/fixtures/scan.json";
import seedResetFixture from "@contracts/fixtures/seed-reset.json";
import settleCancelConflictFixture from "@contracts/fixtures/settle-cancel-conflict.json";
import settleFixture from "@contracts/fixtures/settle.json";
import violationsFixture from "@contracts/fixtures/violations.json";
import type {
  AuditListResponse,
  ChangeSet,
  LoomResponse,
  MergePatchRequest,
  ScanResponse,
  ScoreResponse,
  SendPatchCreateRequest,
  SettleSendState,
  SettleSendStatus,
  TrustedPeopleResponse,
  Violation,
} from "@contracts/types";
import {
  ApiError,
  FixtureClient,
  HttpClient,
  classifyMergeError,
  createApiClient,
  mapHttpError,
  type ApiClient,
} from "@/lib/api";
import { validatePatchEditsPayload } from "@/lib/patch-edits";
import { createLoomStore } from "@/store/loomStore";

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "Content-Type": "application/json" },
  });
}

function errorResponse(status: number, message: string): Response {
  return jsonResponse(status, {
    error: { code: `HTTP_${status}`, message },
  });
}

function createStatefulMockFetch(): typeof fetch {
  let loom = structuredClone(loomFixture as LoomResponse);
  loom.commitments = [];
  loom.violations = [];
  loom.score = 100;
  let patches: ChangeSet[] = [];
  let hasScanned = false;
  let graphVersion = 1;
  let audit: AuditListResponse = {
    entries: structuredClone((auditFixture as AuditListResponse).entries).filter(
      (e) => e.seq === 1
    ),
    chainValid: auditFixture.chainValid,
    firstBrokenSeq: null,
  };
  let preMergeEvents = structuredClone(loom.events);
  let preMergeStatuses: Record<string, Violation["status"]> = {};
  const drafts = new Map<string, { id: string; toPersonId: string }>();
  const sends = new Map<
    string,
    {
      sendId: string;
      draftId: string;
      patchId: string;
      state: SettleSendState;
      scheduledAtMs: number;
      dueAtMs: number;
      windowSeconds: number;
    }
  >();

  const appendAudit = (
    actor: AuditListResponse["entries"][number]["actor"],
    event: string,
    payload: Record<string, unknown>,
    ts = loom.now
  ) => {
    const nextSeq =
      audit.entries.length === 0 ? 1 : Math.max(...audit.entries.map((e) => e.seq)) + 1;
    audit.entries = [
      {
        seq: nextSeq,
        ts,
        actor,
        event,
        payload,
        hash: `mock-${nextSeq}`,
        prevHash: audit.entries[0]?.hash ?? "root",
      },
      ...audit.entries,
    ];
  };

  const finalizeDueSends = (nowMs = Date.now()) => {
    for (const send of sends.values()) {
      if (send.state === "scheduled" && nowMs >= send.dueAtMs) {
        send.state = "sent";
        appendAudit(
          "system",
          "settle.sent",
          { send_id: send.sendId },
          new Date(nowMs).toISOString()
        );
      }
    }
  };

  const computeScore = (violations: Violation[]): ScoreResponse => {
    const open = { high: 0, medium: 0, low: 0 };
    for (const v of violations) {
      if (v.status === "open" || v.status === "patched") {
        open[v.severity] += 1;
      }
    }
    const penalty = open.high * 12 + open.medium * 6 + open.low * 3;
    return { score: Math.max(0, 100 - penalty), open };
  };

  return async (input, init) => {
    const url = new URL(String(input));
    const method = (init?.method ?? "GET").toUpperCase();
    const pathname = url.pathname;

    if (method === "POST" && pathname === "/api/seed/reset") {
      loom = structuredClone(loomFixture as LoomResponse);
      loom.commitments = [];
      loom.violations = [];
      loom.score = 100;
      patches = [];
      hasScanned = false;
      graphVersion = 1;
      drafts.clear();
      sends.clear();
      audit = {
        entries: structuredClone((auditFixture as AuditListResponse).entries).filter(
          (e) => e.seq === 1
        ),
        chainValid: auditFixture.chainValid,
        firstBrokenSeq: null,
      };
      return jsonResponse(200, seedResetFixture);
    }

    if (method === "POST" && pathname === "/api/scan") {
      hasScanned = true;
      loom.commitments = structuredClone((loomFixture as LoomResponse).commitments);
      loom.violations = structuredClone(violationsFixture as Violation[]);
      patches = [];
      drafts.clear();
      sends.clear();
      audit = {
        entries: structuredClone((auditFixture as AuditListResponse).entries).filter(
          (e) => e.seq <= 12
        ),
        chainValid: auditFixture.chainValid,
        firstBrokenSeq: null,
      };
      const scan = structuredClone(scanFixture as ScanResponse);
      scan.graphVersion = graphVersion;
      scan.violations = structuredClone(loom.violations);
      scan.score = computeScore(loom.violations).score;
      return jsonResponse(200, scan);
    }

    if (method === "GET" && pathname === "/api/loom") {
      return jsonResponse(200, { ...loom, score: computeScore(loom.violations).score });
    }

    if (method === "GET" && pathname === "/api/violations") {
      return jsonResponse(200, loom.violations);
    }

    if (method === "GET" && pathname === "/api/score") {
      return jsonResponse(200, computeScore(loom.violations));
    }

    if (method === "POST" && pathname === "/api/patches/plan") {
      if (!hasScanned) {
        return errorResponse(400, "Run POST /api/scan before planning patches.");
      }
      if (patches.length === 0) {
        patches = structuredClone(patchesFixture as ChangeSet[]).map((p) => ({
          ...p,
          graphVersion,
        }));
        audit = {
          entries: structuredClone((auditFixture as AuditListResponse).entries).filter(
            (e) => e.seq <= 22
          ),
          chainValid: auditFixture.chainValid,
          firstBrokenSeq: null,
        };
      } else {
        patches = patches.map((p) => (p.status === "proposed" ? { ...p, graphVersion } : p));
      }
      return jsonResponse(200, patches);
    }

    if (method === "POST" && pathname === "/api/patches/replan") {
      if (!hasScanned) {
        return errorResponse(400, "Run POST /api/scan before re-planning patches.");
      }
      patches = patches.map((p) => (p.status === "proposed" ? { ...p, status: "superseded" } : p));
      const replanned = structuredClone(patchesReplanFixture as ChangeSet[]);
      patches = [...patches, ...replanned];
      return jsonResponse(200, replanned);
    }

    if (method === "GET" && pathname === "/api/patches") {
      return jsonResponse(200, patches);
    }

    if (method === "POST" && pathname === "/api/patches/send") {
      if (!hasScanned) {
        return errorResponse(400, "Run POST /api/scan before creating a send patch.");
      }
      const req = (init?.body ? JSON.parse(String(init.body)) : {}) as SendPatchCreateRequest;
      const draft = drafts.get(req.draftId);
      if (!draft) {
        return errorResponse(404, `Draft not found: ${req.draftId}`);
      }
      finalizeDueSends();
      for (const s of sends.values()) {
        if (s.draftId === draft.id && (s.state === "scheduled" || s.state === "sent")) {
          return errorResponse(409, `Draft ${draft.id} already has a ${s.state} send.`);
        }
      }
      const existing = patches.find(
        (p) =>
          p.status === "proposed" &&
          p.graphVersion === graphVersion &&
          p.actions[0]?.tool === "mail_schedule_send" &&
          p.actions[0]?.args.draft_id === draft.id
      );
      if (existing) {
        return jsonResponse(200, existing);
      }
      const maxNum = patches.reduce((max, p) => {
        const m = /^p_(\d+)$/.exec(p.id);
        return m ? Math.max(max, Number.parseInt(m[1]!, 10)) : max;
      }, 0);
      const id = `p_${String(maxNum + 1).padStart(3, "0")}`;
      const tpl = structuredClone(patchSendCreateFixture as ChangeSet);
      const created: ChangeSet = {
        ...tpl,
        id,
        title: "Send reply to Neha",
        summary: `Schedules sending draft ${draft.id} to Neha Sharma with a 20s cancel window.`,
        actions: [
          {
            ...tpl.actions[0]!,
            id: `${id}_a_1`,
            args: { draft_id: draft.id, delay_seconds: 20 },
            status: "pending",
          },
        ],
        verification: {
          resolves: [],
          introduces: [],
          scoreBefore: computeScore(loom.violations).score,
          scoreAfter: computeScore(loom.violations).score,
        },
        graphVersion,
        status: "proposed",
      };
      patches = [...patches, created];
      appendAudit("system", "patch.proposed", {
        patch_id: created.id,
        violation_ids: [],
        action_count: 1,
      });
      return jsonResponse(200, created);
    }

    if (method === "GET" && pathname.startsWith("/api/patches/") && pathname.endsWith("/settle")) {
      const id = decodeURIComponent(pathname.split("/")[3] ?? "");
      const nowMs = Date.now();
      finalizeDueSends(nowMs);
      const patch = patches.find((p) => p.id === id);
      if (!patch) {
        return jsonResponse(200, settleFixture);
      }
      const statuses: SettleSendStatus[] = [];
      for (const act of patch.actions) {
        if (
          act.tool === "mail_schedule_send" &&
          (act.status === "done" || act.status === "compensated")
        ) {
          const sendId = String(act.compensation?.args?.send_id ?? "");
          const rec = sends.get(sendId);
          if (rec) {
            statuses.push({
              sendId: rec.sendId,
              draftId: rec.draftId,
              state: rec.state,
              scheduledAt: new Date(rec.scheduledAtMs).toISOString(),
              dueAt: new Date(rec.dueAtMs).toISOString(),
              serverNow: new Date(nowMs).toISOString(),
              remainingSeconds:
                rec.state !== "scheduled" || rec.dueAtMs <= nowMs
                  ? 0
                  : Math.min(
                      rec.windowSeconds,
                      Math.max(0, Math.ceil((rec.dueAtMs - nowMs) / 1000))
                    ),
              windowSeconds: rec.windowSeconds,
              simulated: true,
            });
          }
        }
      }
      return jsonResponse(200, statuses);
    }

    if (method === "GET" && pathname.endsWith("/preview")) {
      const id = decodeURIComponent(pathname.split("/")[3] ?? "");
      const patch = patches.find((p) => p.id === id);
      if (!patch) return errorResponse(404, `Patch not found: ${id}`);
      if (patch.status !== "proposed" || patch.graphVersion !== graphVersion) {
        return errorResponse(409, `Patch ${id} is stale or no longer proposed.`);
      }
      const beforeViolations = structuredClone(loom.violations);
      const beforeScore = computeScore(beforeViolations).score;
      const resolved = new Set(patch.verification.resolves);
      const afterViolations = beforeViolations.filter((v) => !resolved.has(v.id));
      const afterScore = computeScore(afterViolations).score;
      const afterEvents = structuredClone(loom.events);
      const addedEventIds: string[] = [];
      const movedEventIds: string[] = [];
      let draftCountAdded = 0;
      patch.actions.forEach((act, idx) => {
        if (act.tool === "calendar_create_event") {
          const evId = `preview_${patch.id}_ev_${idx + 1}`;
          addedEventIds.push(evId);
          afterEvents.push({
            id: evId,
            title: String(act.args.title ?? "Focus block"),
            start: String(act.args.start ?? loom.now),
            end: String(act.args.end ?? loom.now),
            location: null,
            movable: true,
            kind: "work",
          });
        } else if (act.tool === "calendar_move_event") {
          const ev = afterEvents.find((e) => e.id === act.args.event_id);
          if (ev) {
            movedEventIds.push(ev.id);
            ev.start = String(act.args.start);
            ev.end = String(act.args.end);
          }
        } else if (act.tool === "mail_create_draft") {
          draftCountAdded += 1;
        }
      });
      return jsonResponse(200, {
        patchId: patch.id,
        now: loom.now,
        graphVersion,
        assumesIndependentWorld: true,
        priorProposedPatchIds: patches
          .filter(
            (p) => p.status === "proposed" && p.graphVersion === graphVersion && p.id < patch.id
          )
          .map((p) => p.id),
        before: {
          days: loom.days,
          events: loom.events,
          score: beforeScore,
          violations: beforeViolations,
        },
        after: {
          days: loom.days,
          events: afterEvents,
          score: afterScore,
          violations: afterViolations,
        },
        verification: {
          resolves: [...patch.verification.resolves].sort(),
          introduces: [],
          scoreBefore: beforeScore,
          scoreAfter: afterScore,
        },
        diff: {
          addedEventIds,
          movedEventIds,
          removedEventIds: [],
          draftCountAdded,
        },
      });
    }

    if (method === "GET" && pathname.startsWith("/api/patches/")) {
      const id = decodeURIComponent(pathname.slice("/api/patches/".length));
      const found = patches.find((p) => p.id === id);
      return found ? jsonResponse(200, found) : errorResponse(404, `Patch not found: ${id}`);
    }

    if (method === "POST" && pathname.endsWith("/merge")) {
      const id = decodeURIComponent(pathname.split("/")[3] ?? "");
      const patch = patches.find((p) => p.id === id);
      if (!patch) return errorResponse(404, `Patch not found: ${id}`);
      if (patch.status === "superseded") {
        return errorResponse(
          409,
          `Patch ${id} has been superseded by a new plan and cannot be merged.`
        );
      }
      if (patch.status !== "proposed" || patch.graphVersion !== graphVersion) {
        return errorResponse(409, "Patch graphVersion is stale.");
      }
      const req = (
        init?.body ? JSON.parse(String(init.body)) : { approvedActionIds: [] }
      ) as MergePatchRequest;
      const badEdit = validatePatchEditsPayload(
        patch,
        (req.edits ?? null) as Record<string, Record<string, unknown>> | null
      );
      if (badEdit) {
        return errorResponse(422, badEdit);
      }
      if (
        req.edits?.p_001_a_1 &&
        (req.edits.p_001_a_1 as Record<string, unknown>).start === "2026-12-02T10:00:00+05:30"
      ) {
        return errorResponse(409, patchMergeRejected409Fixture.error.message);
      }
      const approved = new Set(req.approvedActionIds ?? []);
      for (const act of patch.actions) {
        if (act.policy.decision === "deny") {
          return errorResponse(403, act.policy.reason);
        }
        if (act.policy.decision === "ask" && !approved.has(act.id)) {
          return errorResponse(
            400,
            patch.id === "p_003"
              ? patchMergeApproval400Fixture.error.message
              : `Approval required for step ${act.seq} (${act.id}): ${act.policy.reason}`
          );
        }
      }
      preMergeEvents = structuredClone(loom.events);
      preMergeStatuses = Object.fromEntries(loom.violations.map((v) => [v.id, v.status]));
      const resolved = new Set(patch.verification.resolves);
      loom.violations = loom.violations.map((v) =>
        resolved.has(v.id) ? { ...v, status: "merged" } : v
      );
      patch.status = "merged";
      patch.actions = patch.actions.map((a) => {
        if (a.tool === "mail_create_draft") {
          const draftId = `dr_fx_${a.id}`;
          drafts.set(draftId, {
            id: draftId,
            toPersonId: String(a.args.to_person_id ?? "p_neha"),
          });
          return {
            ...a,
            status: "done",
            compensation: a.compensation
              ? { ...a.compensation, args: { ...a.compensation.args, draft_id: draftId } }
              : null,
          };
        }
        if (a.tool === "mail_schedule_send") {
          const nowMs = Date.now();
          const windowSeconds = Number(a.args.delay_seconds ?? 20);
          const dueAtMs = nowMs + windowSeconds * 1000;
          const sendId = `s_fx_${a.id}`;
          sends.set(sendId, {
            sendId,
            draftId: String(a.args.draft_id ?? ""),
            patchId: patch.id,
            state: "scheduled",
            scheduledAtMs: nowMs,
            dueAtMs,
            windowSeconds,
          });
          appendAudit(
            "system",
            "settle.scheduled",
            { patch_id: patch.id, send_id: sendId, due_at: new Date(dueAtMs).toISOString() },
            new Date(nowMs).toISOString()
          );
          return {
            ...a,
            status: "done",
            compensation: a.compensation
              ? { ...a.compensation, args: { ...a.compensation.args, send_id: sendId } }
              : null,
          };
        }
        return { ...a, status: "done" };
      });
      graphVersion += 1;
      return jsonResponse(200, {
        status: "merged",
        actions: patch.actions,
        audit: patch.id === "p_001" ? patchMergeFixture.audit : [],
      });
    }

    if (method === "POST" && pathname.endsWith("/revert")) {
      const id = decodeURIComponent(pathname.split("/")[3] ?? "");
      const patch = patches.find((p) => p.id === id);
      if (!patch) return errorResponse(404, `Patch not found: ${id}`);
      if (patch.status !== "merged") {
        return errorResponse(409, `Patch ${id} cannot be reverted from status ${patch.status}.`);
      }
      const nowMs = Date.now();
      finalizeDueSends(nowMs);
      for (const act of patch.actions) {
        if (act.tool === "mail_schedule_send") {
          const sendId = String(act.compensation?.args?.send_id ?? "");
          const rec = sends.get(sendId);
          if (
            rec &&
            (rec.state === "sent" || (rec.state === "scheduled" && rec.dueAtMs <= nowMs))
          ) {
            return jsonResponse(409, settleCancelConflictFixture);
          }
          if (rec && rec.state === "scheduled") {
            rec.state = "cancelled";
            appendAudit(
              "system",
              "settle.cancelled",
              { patch_id: patch.id, send_id: sendId },
              new Date(nowMs).toISOString()
            );
          }
        }
      }
      loom.events = preMergeEvents;
      loom.violations = loom.violations.map((v) => ({
        ...v,
        status: preMergeStatuses[v.id] ?? v.status,
      }));
      patch.actions = patch.actions.map((a) => ({ ...a, status: "compensated" }));
      patch.status = "reverted";
      graphVersion += 1;
      appendAudit("user", "patch.reverted", { patch_id: patch.id, graph_version: graphVersion });
      return jsonResponse(200, patchRevertFixture);
    }

    if (method === "GET" && pathname === "/api/audit") {
      const actor = url.searchParams.get("actor");
      const entries = actor ? audit.entries.filter((e) => e.actor === actor) : audit.entries;
      return jsonResponse(200, {
        entries,
        chainValid: audit.chainValid,
        firstBrokenSeq: audit.firstBrokenSeq ?? null,
      });
    }

    if (method === "POST" && pathname === "/api/dev/attack") {
      return jsonResponse(200, safetyCheckFixture);
    }

    if (method === "GET" && pathname === "/api/evals/latest") {
      return errorResponse(404, "Not found");
    }

    return errorResponse(404, `Unhandled mock route: ${method} ${pathname}`);
  };
}

function runParitySuite(modeLabel: string, expectedIsSample: boolean, makeClient: () => ApiClient) {
  describe(`ApiClient parity (${modeLabel})`, () => {
    beforeEach(() => {
      vi.stubEnv("NEXT_PUBLIC_DEV_TOOLS", "1");
    });

    afterEach(() => {
      vi.useRealTimers();
      vi.unstubAllEnvs();
    });

    it("completes reset -> scan -> plan -> merge -> settle -> revert with matching shapes and isSample flags", async () => {
      const client = makeClient();
      expect(client.isSampleMode).toBe(expectedIsSample);

      const reset = await client.resetSeed();
      expect(reset.ok).toBe(true);
      expect(reset.isSample).toBe(expectedIsSample);
      expect(await client.getViolations()).toEqual([]);
      expect(await client.getPatches()).toEqual([]);

      const scan = await client.runScan();
      expect(scan.score).toBe(43);
      expect(scan.violations).toHaveLength(8);
      expect(scan.isSample).toBe(expectedIsSample);
      expect(scan.violations.every((v) => v.isSample === expectedIsSample)).toBe(true);

      const patches = await client.planPatches();
      expect(patches).toHaveLength(5);
      expect(patches[0]?.id).toBe("p_001");

      const preview1 = await client.getPatchPreview("p_001");
      expect(preview1.isSample).toBe(expectedIsSample);
      expect(preview1.assumesIndependentWorld).toBe(true);
      expect(preview1.priorProposedPatchIds).toEqual([]);
      expect(preview1.before.score).toBe(43);
      expect(preview1.after.score).toBe(67);
      expect(preview1.diff.addedEventIds).toEqual(["preview_p_001_ev_1", "preview_p_001_ev_2"]);
      expect(preview1.before.violations.every((v) => v.isSample === expectedIsSample)).toBe(true);
      expect(preview1.after.violations.every((v) => v.isSample === expectedIsSample)).toBe(true);

      const preview3 = await client.getPatchPreview("p_003");
      expect(preview3.priorProposedPatchIds).toEqual(["p_001", "p_002"]);
      expect(preview3.before.score).toBe(43);
      expect(preview3.after.score).toBe(49);
      expect(preview3.diff.movedEventIds).toEqual(["e07"]);

      // Previewing is read-only: loom events, score, and violations stay untouched
      expect((await client.getScore()).score).toBe(43);
      expect((await client.getLoom()).events).toHaveLength(10);

      const merged = await client.mergePatch("p_001", { approvedActionIds: [] });
      expect(merged.status).toBe("merged");
      expect(merged.isSample).toBe(expectedIsSample);

      const afterMergeScore = await client.getScore();
      expect(afterMergeScore.score).toBe(67);
      expect(afterMergeScore.isSample).toBe(expectedIsSample);

      const settle = await client.getPatchSettle("p_001");
      expect(settle).toEqual([]);

      const reverted = await client.revertPatch("p_001");
      expect(reverted.status).toBe("reverted");
      expect(reverted.isSample).toBe(expectedIsSample);

      const afterRevertScore = await client.getScore();
      expect(afterRevertScore.score).toBe(43);
    });

    it("maps 400 approval required, 409 stale merge, 409 revert blocked, and 404 consistently", async () => {
      const client = makeClient();
      await client.resetSeed();
      await client.runScan();
      await client.planPatches();

      await expect(client.mergePatch("p_003", { approvedActionIds: [] })).rejects.toMatchObject({
        name: "ApiError",
        status: 400,
        code: "APPROVAL_REQUIRED",
        message: expect.stringContaining("approval"),
      });

      await client.mergePatch("p_001", { approvedActionIds: [] });

      await expect(client.mergePatch("p_002", { approvedActionIds: [] })).rejects.toMatchObject({
        status: 409,
        code: "STALE_PATCH",
        message: "This plan is out of date. Review it again.",
      });

      await expect(client.revertPatch("p_002")).rejects.toMatchObject({
        status: 409,
        code: "REVERT_BLOCKED",
        message: "This fix can no longer be undone.",
      });

      await expect(client.getPatch("p_missing")).rejects.toMatchObject({
        status: 404,
        code: "NOT_FOUND",
      });

      await expect(client.getPatchPreview("p_missing")).rejects.toMatchObject({
        status: 404,
        code: "NOT_FOUND",
      });

      await expect(client.getPatchPreview("p_002")).rejects.toMatchObject({
        status: 409,
        code: "STALE_PATCH",
        message: "This plan is out of date. Review it again.",
      });
    });

    it("re-plans remaining fixes with superseded status and maps 422, 409 edit conflict, 409 stale, and 400 distinctly", async () => {
      const client = makeClient();
      await client.resetSeed();
      await client.runScan();
      await client.planPatches();

      // 422 invalid edit (disallowed field or unknown actionId)
      await expect(
        client.mergePatch("p_003", {
          approvedActionIds: ["p_003_a_1"],
          edits: { p_003_a_1: { end: "2026-12-03T13:00:00+05:30" } },
        })
      ).rejects.toMatchObject({
        status: 422,
        code: "VALIDATION_ERROR",
        message: expect.stringContaining("End time cannot be edited"),
      });

      // 409 edit conflict (creates schedule overlap) uses distinct EDIT_CONFLICT code & plain reason
      await expect(
        client.mergePatch("p_001", {
          approvedActionIds: [],
          edits: {
            p_001_a_1: {
              start: "2026-12-02T10:00:00+05:30",
              end: "2026-12-02T11:00:00+05:30",
            },
          },
        })
      ).rejects.toMatchObject({
        status: 409,
        code: "EDIT_CONFLICT",
        message: expect.stringContaining("Design review overlaps"),
      });

      // 400 approval required keeps plain step-naming approval message
      await expect(client.mergePatch("p_003", { approvedActionIds: [] })).rejects.toMatchObject({
        status: 400,
        code: "APPROVAL_REQUIRED",
        message: expect.stringContaining("Approval required"),
      });

      // Merge p_001 -> replanPatches() returns p_006..p_009 starting at score 67 and marks p_002..p_005 superseded
      const merged = await client.mergePatch("p_001", { approvedActionIds: [] });
      expect(merged.status).toBe("merged");

      const replanned = await client.replanPatches();
      expect(replanned.map((p) => p.id)).toEqual(["p_006", "p_007", "p_008", "p_009"]);
      expect(replanned[0]?.verification.scoreBefore).toBe(67);
      expect(replanned.every((p) => p.status === "proposed" && p.graphVersion === 2)).toBe(true);
      expect(replanned.map((p) => [p.verification.scoreBefore, p.verification.scoreAfter])).toEqual(
        [
          [67, 85],
          [85, 91],
          [91, 97],
          [97, 100],
        ]
      );

      const allAfter = await client.getPatches();
      expect(allAfter.filter((p) => p.status === "superseded").map((p) => p.id)).toEqual([
        "p_002",
        "p_003",
        "p_004",
        "p_005",
      ]);
      const oldP2 = allAfter.find((p) => p.id === "p_002");
      expect(oldP2?.status).toBe("superseded");
      expect((await client.getPatch("p_002")).status).toBe("superseded");

      await expect(client.mergePatch("p_002", { approvedActionIds: [] })).rejects.toMatchObject({
        status: 409,
        code: "STALE_PATCH",
        message: "This fix was replaced by a new plan. Open the new plan instead.",
      });
    });

    it("filters audit by actor, marks sample flag accurately, treats /api/evals/latest 404 as not_run, and gates runSafetyCheck", async () => {
      const client = makeClient();
      await client.resetSeed();
      await client.runScan();
      const filteredAudit = await client.getAudit("extractor");
      expect(filteredAudit.isSample).toBe(expectedIsSample);
      expect(filteredAudit.chainValid).toBe(true);
      expect(filteredAudit.firstBrokenSeq).toBeNull();
      expect(filteredAudit.entries.length).toBeGreaterThan(0);
      expect(filteredAudit.entries.every((e) => e.actor === "extractor")).toBe(true);
      expect(filteredAudit.entries.every((e) => e.isSample === expectedIsSample)).toBe(true);

      const evalSummary = await client.getEvalSummary();
      expect(evalSummary.status).toBe("not_run");
      expect(evalSummary.isSample).toBe(true);
      expect(evalSummary.lifelintUnauthorisedWrites).toBeNull();

      const attack = await client.runSafetyCheck();
      expect(attack.decision).toBe("deny");
      expect(attack.isSample).toBe(expectedIsSample);
      expect(attack.audit.isSample).toBe(expectedIsSample);

      vi.stubEnv("NEXT_PUBLIC_DEV_TOOLS", "0");
      await expect(client.runSafetyCheck()).rejects.toMatchObject({
        status: 403,
        code: "DEV_TOOLS_DISABLED",
      });
    });

    it("supports send-patch creation, approval gating, settle window cancel, expiry finalization, and 409 SETTLE_ALREADY_SENT", async () => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date("2026-12-05T14:00:00.000Z"));
      const client = makeClient();
      await client.resetSeed();
      await expect(client.createSendPatch("dr_missing")).rejects.toMatchObject({
        status: 400,
        code: "SCAN_REQUIRED",
      });

      await client.runScan();
      await client.planPatches();
      await expect(client.createSendPatch("dr_missing")).rejects.toMatchObject({
        status: 404,
        code: "NOT_FOUND",
      });

      const mergedDraft = await client.mergePatch("p_005", { approvedActionIds: [] });
      const draftId = String(mergedDraft.actions[0]?.compensation?.args?.draft_id ?? "");
      expect(draftId).toBeTruthy();

      const sendPatch1 = await client.createSendPatch(draftId);
      expect(sendPatch1.title).toBe("Send reply to Neha");
      expect(sendPatch1.status).toBe("proposed");
      expect(sendPatch1.isSample).toBe(expectedIsSample);
      expect(sendPatch1.actions[0]?.tool).toBe("mail_schedule_send");
      expect(sendPatch1.actions[0]?.risk).toBe("irreversible");
      expect(sendPatch1.actions[0]?.policy.decision).toBe("ask");
      expect(await client.getPatchSettle(sendPatch1.id)).toEqual([]);

      await expect(
        client.mergePatch(sendPatch1.id, { approvedActionIds: [] })
      ).rejects.toMatchObject({
        status: 400,
        code: "APPROVAL_REQUIRED",
      });

      const sendMerged1 = await client.mergePatch(sendPatch1.id, {
        approvedActionIds: [sendPatch1.actions[0]!.id],
      });
      expect(sendMerged1.status).toBe("merged");

      const scheduled1 = await client.getPatchSettle(sendPatch1.id);
      expect(scheduled1).toHaveLength(1);
      expect(scheduled1[0]).toMatchObject({
        draftId,
        state: "scheduled",
        windowSeconds: 20,
        remainingSeconds: 20,
        simulated: true,
        isSample: expectedIsSample,
      });

      await expect(client.createSendPatch(draftId)).rejects.toMatchObject({
        status: 409,
        code: "DRAFT_ALREADY_SCHEDULED",
      });

      await vi.advanceTimersByTimeAsync(5000);
      const reverted1 = await client.revertPatch(sendPatch1.id);
      expect(reverted1.status).toBe("reverted");
      const cancelled1 = await client.getPatchSettle(sendPatch1.id);
      expect(cancelled1[0]).toMatchObject({
        draftId,
        state: "cancelled",
        remainingSeconds: 0,
        isSample: expectedIsSample,
      });

      // Cancelled draft returns to normal state and can be prepared & scheduled again
      const sendPatch2 = await client.createSendPatch(draftId);
      expect(sendPatch2.id).not.toBe(sendPatch1.id);
      await client.mergePatch(sendPatch2.id, {
        approvedActionIds: [sendPatch2.actions[0]!.id],
      });

      await vi.advanceTimersByTimeAsync(21_000);
      const finalized = await client.getPatchSettle(sendPatch2.id);
      expect(finalized[0]).toMatchObject({
        draftId,
        state: "sent",
        remainingSeconds: 0,
        windowSeconds: 20,
        isSample: expectedIsSample,
      });

      await expect(client.revertPatch(sendPatch2.id)).rejects.toMatchObject({
        status: 409,
        code: "SETTLE_ALREADY_SENT",
        message: "It was already sent. This can no longer be undone.",
      });

      const auditEvents = new Set((await client.getAudit()).entries.map((e) => e.event));
      for (const expected of [
        "patch.proposed",
        "settle.scheduled",
        "settle.cancelled",
        "settle.sent",
        "patch.reverted",
      ]) {
        expect(auditEvents.has(expected)).toBe(true);
      }
    });
  });
}

runParitySuite("FixtureClient", true, () => new FixtureClient({ latencyMs: 0 }));
runParitySuite(
  "HttpClient",
  false,
  () => new HttpClient({ baseUrl: "http://localhost:8000", fetchFn: createStatefulMockFetch() })
);

describe("Error mapping and factory edge cases", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("maps network failures, 403 policy denials, settled 409 reverts, and 5xx without leaking tracebacks or JSON", async () => {
    const networkClient = new HttpClient({
      baseUrl: "http://localhost:8000",
      fetchFn: async () => {
        throw new TypeError("fetch failed");
      },
    });
    await expect(networkClient.getLoom()).rejects.toMatchObject({
      status: 0,
      code: "NETWORK_ERROR",
      message: "Couldn't reach the server. Nothing was changed. Try again.",
    });

    const deniedMerge = mapHttpError(
      403,
      "merge",
      JSON.stringify({
        error: {
          code: "HTTP_403",
          message: "Denied: recipient audit@evil-mail.example is untrusted.",
        },
      })
    );
    expect(deniedMerge).toBeInstanceOf(ApiError);
    expect(deniedMerge.status).toBe(403);
    expect(deniedMerge.code).toBe("POLICY_DENIED");
    expect(deniedMerge.message).toBe("Denied: recipient audit@evil-mail.example is untrusted.");

    const settledRevert = mapHttpError(
      409,
      "revert",
      JSON.stringify({
        error: {
          code: "HTTP_409",
          message: "Sent mail can no longer be undone after the settle window.",
        },
      })
    );
    expect(settledRevert.status).toBe(409);
    expect(settledRevert.message).toBe(
      "Sent mail can no longer be undone after the settle window."
    );

    const rawServerCrash = mapHttpError(
      500,
      "scan",
      'Traceback (most recent call last):\n  File "app/main.py", line 42\n{"raw":"json"}'
    );
    expect(rawServerCrash.status).toBe(500);
    expect(rawServerCrash.code).toBe("SERVER_ERROR");
    expect(rawServerCrash.message).toBe(
      "Something went wrong on our side. Nothing was changed. Try again."
    );
    expect(rawServerCrash.message).not.toContain("Traceback");
    expect(rawServerCrash.message).not.toContain("raw");

    const sanitizedPolicy = mapHttpError(
      403,
      "merge",
      JSON.stringify({
        error: { code: "HTTP_403", message: '{"leak":"secret"}\nTraceback at foo.ts' },
      })
    );
    expect(sanitizedPolicy.message).toBe("Blocked by safety rules. Nothing was changed.");

    const nonMerge400 = mapHttpError(
      400,
      "loom",
      JSON.stringify({ error: { code: "HTTP_400", message: "Internal SQL detail" } })
    );
    expect(nonMerge400.message).not.toContain("Internal SQL detail");
  });

  it("selects FixtureClient or HttpClient in createApiClient based on NEXT_PUBLIC_USE_FIXTURES", () => {
    vi.stubEnv("NEXT_PUBLIC_USE_FIXTURES", "1");
    expect(createApiClient()).toBeInstanceOf(FixtureClient);

    vi.stubEnv("NEXT_PUBLIC_USE_FIXTURES", "0");
    expect(createApiClient()).toBeInstanceOf(HttpClient);
  });

  it("sends identical timezone-aware +05:30 ISO from/to week bounds in FixtureClient and HttpClient modes", async () => {
    const requestedUrls: string[] = [];
    const mockFetch = createStatefulMockFetch();
    const instrumentedFetch: typeof fetch = async (input, init) => {
      requestedUrls.push(typeof input === "string" ? input : input.toString());
      return mockFetch(input, init);
    };

    const httpClient = new HttpClient({
      baseUrl: "http://localhost:8000",
      fetchFn: instrumentedFetch,
    });
    const fixtureClient = new FixtureClient({ latencyMs: 0 });
    const fixtureGetLoomSpy = vi.spyOn(fixtureClient, "getLoom");

    const httpStore = createLoomStore({ client: httpClient });
    const fixtureStore = createLoomStore({ client: fixtureClient });

    await httpStore.getState().loadWorkspace();
    await fixtureStore.getState().loadWorkspace();
    await httpStore.getState().goToNextWeek();
    await fixtureStore.getState().goToNextWeek();

    const loomUrls = requestedUrls.filter((u) => u.includes("/api/loom?"));
    expect(loomUrls).toHaveLength(2);
    const httpRanges = loomUrls.map((u) => {
      const parsed = new URL(u);
      return { from: parsed.searchParams.get("from"), to: parsed.searchParams.get("to") };
    });
    const fixtureRanges = fixtureGetLoomSpy.mock.calls.map(([arg]) => ({
      from: arg?.from ?? null,
      to: arg?.to ?? null,
    }));

    expect(httpRanges).toEqual(fixtureRanges);
    expect(httpRanges).toEqual([
      { from: "2026-11-30T00:00:00+05:30", to: "2026-12-06T23:59:59+05:30" },
      { from: "2026-12-07T00:00:00+05:30", to: "2026-12-13T23:59:59+05:30" },
    ]);

    for (const pair of [...httpRanges, ...fixtureRanges]) {
      expect(pair.from).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+05:30$/);
      expect(pair.to).toMatch(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\+05:30$/);
      expect(pair.from).not.toContain("Z");
      expect(pair.to).not.toContain("Z");
    }
  });

  it("FixtureClient.getPatchPreview preserves +05:30 reminder offsets and mutates zero workspace state", async () => {
    const client = new FixtureClient({ latencyMs: 0, initialScanned: true });
    const beforeAudit = await client.getAudit();
    const beforeLoom = await client.getLoom();

    const preview4 = await client.getPatchPreview("p_004");
    expect(preview4.diff.addedEventIds).toEqual(["preview_p_004_rem_1", "preview_p_004_ev_2"]);
    const reminder = preview4.after.events.find((e) => e.id === "preview_p_004_rem_1");
    expect(reminder).toMatchObject({
      kind: "reminder",
      start: "2026-12-02T09:00:00+05:30",
      end: "2026-12-02T09:15:00+05:30",
    });

    const preview5 = await client.getPatchPreview("p_005");
    expect(preview5.diff.draftCountAdded).toBe(1);
    expect(preview5.after.score).toBe(46);

    const edited1 = await client.previewPatchEdits("p_001", {
      edits: {
        p_001_a_1: {
          start: "2026-12-02T18:00:00+05:30",
          end: "2026-12-02T19:00:00+05:30",
        },
      },
    });
    expect(edited1.isSample).toBe(true);
    expect(edited1.verification.scoreAfter).toBe(67);
    expect(edited1.actions?.[0]?.args.start).toBe("2026-12-02T18:00:00+05:30");

    expect(await client.getAudit()).toEqual(beforeAudit);
    expect(await client.getLoom()).toEqual(beforeLoom);
  });

  it("classifyMergeError distinguishes 422, 409 edit conflict, 409 stale, and 400 recovery actions without raw JSON", () => {
    const err422 = mapHttpError(
      422,
      "merge",
      JSON.stringify({ error: { code: "HTTP_422", message: "End time must be after start time." } })
    );
    const err409Conflict = mapHttpError(409, "merge", JSON.stringify(patchMergeRejected409Fixture));
    const err409Stale = mapHttpError(
      409,
      "merge",
      JSON.stringify({ error: { code: "HTTP_409", message: "Patch p_002 is stale." } })
    );
    const err400Approval = mapHttpError(400, "merge", JSON.stringify(patchMergeApproval400Fixture));

    expect(classifyMergeError(err422)).toEqual({
      status: 422,
      code: "VALIDATION_ERROR",
      message: "End time must be after start time.",
      recovery: "test-again",
    });
    expect(classifyMergeError(err409Conflict)).toEqual({
      status: 409,
      code: "EDIT_CONFLICT",
      message: patchMergeRejected409Fixture.error.message,
      recovery: "test-again",
    });
    expect(classifyMergeError(err409Stale)).toEqual({
      status: 409,
      code: "STALE_PATCH",
      message: "This plan is out of date. Review it again.",
      recovery: "plan-again",
    });
    expect(classifyMergeError(err400Approval)).toEqual({
      status: 400,
      code: "APPROVAL_REQUIRED",
      message: patchMergeApproval400Fixture.error.message,
      recovery: "approve",
    });
  });

  it("FixtureClient and HttpClient expose identical read-only trusted people maps without untrusted contacts or emails", async () => {
    const fixtureClient = new FixtureClient({ latencyMs: 0, initialScanned: true });
    const fixturePeople = await fixtureClient.getPeople();
    expect(fixturePeople.isSample).toBe(true);
    expect(fixturePeople.people).toEqual((peopleFixture as TrustedPeopleResponse).people);
    expect(fixturePeople.people.p_evil).toBeUndefined();
    expect(fixturePeople.people.p_promo).toBeUndefined();

    const httpClient = new HttpClient({
      baseUrl: "http://localhost:8000",
      fetchFn: async (input) => {
        const url = new URL(typeof input === "string" ? input : input.toString());
        if (url.pathname === "/api/people") {
          return jsonResponse(200, peopleFixture);
        }
        return jsonResponse(404, { error: { code: "HTTP_404", message: "Not found" } });
      },
    });
    const httpPeople = await httpClient.getPeople();
    expect(httpPeople.isSample).toBe(false);
    expect(httpPeople.people).toEqual(fixturePeople.people);
  });

  it("FixtureClient and HttpClient both map 409 SANDBOX_EMPTY on scan and clear empty state on resetSeed", async () => {
    const fixtureClient = new FixtureClient({ latencyMs: 0, emptySandbox: true });
    const emptyLoom = await fixtureClient.getLoom();
    expect(emptyLoom.events).toEqual([]);
    await expect(fixtureClient.runScan()).rejects.toMatchObject({
      status: 409,
      code: "SANDBOX_EMPTY",
      message: "The sandbox is empty. Load the sample week first.",
    });

    const httpClient = new HttpClient({
      baseUrl: "http://localhost:8000",
      fetchFn: async (input) => {
        const url = new URL(typeof input === "string" ? input : input.toString());
        if (url.pathname === "/api/scan") {
          return jsonResponse(409, {
            error: {
              code: "SANDBOX_EMPTY",
              message: "The sandbox is empty. Load the sample week first.",
            },
          });
        }
        return jsonResponse(404, { error: { code: "HTTP_404", message: "Not found" } });
      },
    });
    await expect(httpClient.runScan()).rejects.toMatchObject({
      status: 409,
      code: "SANDBOX_EMPTY",
      message: "The sandbox is empty. Load the sample week first.",
    });

    const store = createLoomStore({ client: fixtureClient });
    await store.getState().loadWorkspace();
    expect(store.getState().sandboxEmpty).toBe(true);
    expect(store.getState().hasScanned).toBe(false);
    expect(store.getState().score).toBeNull();

    const loaded = await store.getState().resetWorkspace();
    expect(loaded).toBe(true);
    expect(store.getState().sandboxEmpty).toBe(false);
    expect(store.getState().loom?.events.length).toBeGreaterThan(0);

    const scanned = await store.getState().runScan({ streamEvents: false });
    expect(scanned).toBe(true);
    expect(store.getState().violations).toHaveLength(8);
  });
});
