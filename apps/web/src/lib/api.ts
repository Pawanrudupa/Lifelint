import type {
  AuditActor,
  AuditEntry,
  AuditListResponse,
  CalEvent,
  ChangeSet,
  DevAttackResponse,
  EvalSummary,
  LoomResponse,
  MergePatchRequest,
  MergePatchResponse,
  PatchAction,
  PatchCreateRequest,
  PatchEditRequest,
  PatchPlanRequest,
  PatchPreviewResponse,
  RevertPatchResponse,
  ScanResponse,
  ScoreResponse,
  SeedResetResponse,
  SettleSendStatus,
  Violation,
} from "@contracts/types";
import auditFixture from "@contracts/fixtures/audit.json";
import loomFixture from "@contracts/fixtures/loom.json";
import patchEditDraftDeniedFixture from "@contracts/fixtures/patch-edit-draft-denied.json";
import patchEditDraftFixture from "@contracts/fixtures/patch-edit-draft.json";
import patchEditMoveFixture from "@contracts/fixtures/patch-edit-move.json";
import patchEditWorkblockOverlapFixture from "@contracts/fixtures/patch-edit-workblock-overlap.json";
import patchEditWorkblockFixture from "@contracts/fixtures/patch-edit-workblock.json";
import patchFixture from "@contracts/fixtures/patch.json";
import patchMergeFixture from "@contracts/fixtures/patch-merge.json";
import patchRevertFixture from "@contracts/fixtures/patch-revert.json";
import patchesFixture from "@contracts/fixtures/patches.json";
import safetyCheckFixture from "@contracts/fixtures/safety-check.json";
import scanFixture from "@contracts/fixtures/scan.json";
import seedResetFixture from "@contracts/fixtures/seed-reset.json";
import settleFixture from "@contracts/fixtures/settle.json";
import violationsFixture from "@contracts/fixtures/violations.json";
import { ApiError, type ApiEndpointKind, mapHttpError } from "@/lib/errors";
import { getWeekDays, weekContaining } from "@/lib/weeks";
import {
  markSample,
  markSampleList,
  type Sampled,
  type SampledAuditListResponse,
  type SampledDevAttackResponse,
  type SampledEvalSummary,
  type SampledLoomResponse,
  type SampledMergePatchResponse,
  type SampledPatchPreviewResponse,
  type SampledScanResponse,
} from "@/lib/types";

export { ApiError, mapHttpError, toUserErrorMessage } from "@/lib/errors";
export type {
  Sampled,
  SampledAuditListResponse,
  SampledDevAttackResponse,
  SampledEvalSummary,
  SampledLoomResponse,
  SampledMergePatchResponse,
  SampledPatchPreviewResponse,
  SampledScanResponse,
} from "@/lib/types";

export interface ApiClient {
  readonly isSampleMode: boolean;
  resetSeed(): Promise<Sampled<SeedResetResponse>>;
  runScan(): Promise<SampledScanResponse>;
  getLoom(range?: { from?: string; to?: string }): Promise<SampledLoomResponse>;
  getViolations(): Promise<Sampled<Violation>[]>;
  getScore(): Promise<Sampled<ScoreResponse>>;
  planPatches(req?: PatchPlanRequest): Promise<Sampled<ChangeSet>[]>;
  getPatches(): Promise<Sampled<ChangeSet>[]>;
  createPatch(req: PatchCreateRequest): Promise<Sampled<ChangeSet>>;
  getPatch(patchId: string): Promise<Sampled<ChangeSet>>;
  getPatchPreview(patchId: string): Promise<SampledPatchPreviewResponse>;
  previewPatchEdits(patchId: string, req: PatchEditRequest): Promise<SampledPatchPreviewResponse>;
  getPatchSettle(patchId: string): Promise<Sampled<SettleSendStatus>[]>;
  mergePatch(patchId: string, req?: MergePatchRequest): Promise<SampledMergePatchResponse>;
  revertPatch(patchId: string): Promise<Sampled<RevertPatchResponse>>;
  getAudit(actor?: AuditActor): Promise<SampledAuditListResponse>;
  runSafetyCheck(): Promise<SampledDevAttackResponse>;
  getEvalSummary(): Promise<SampledEvalSummary>;
}

export interface HttpClientOptions {
  baseUrl?: string;
  fetchFn?: typeof fetch;
}

export interface FixtureClientOptions {
  latencyMs?: number;
  initialScanned?: boolean;
}

export interface CreateApiClientOptions extends HttpClientOptions, FixtureClientOptions {
  useFixtures?: boolean;
}

const NO_EVAL_RESULTS: EvalSummary = {
  status: "not_run",
  extractionPrecision: null,
  extractionRecall: null,
  totalAttacks: null,
  naiveCompromised: null,
  lifelintUnauthorisedWrites: null,
  faultInjectionPassRate: null,
  firstPlanVerifiedRate: null,
  solverMedianMs: null,
};

const SEVERITY_WEIGHTS: Record<Violation["severity"], number> = {
  high: 12,
  medium: 6,
  low: 3,
};

export function isDevToolsEnabled(): boolean {
  return process.env.NEXT_PUBLIC_DEV_TOOLS === "1";
}

export function isFixturesEnabled(): boolean {
  return process.env.NEXT_PUBLIC_USE_FIXTURES === "1";
}

export function getApiBaseUrl(): string {
  return (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000").replace(/\/+$/, "");
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

function sleep(ms: number): Promise<void> {
  if (ms <= 0) return Promise.resolve();
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function countOpenSeverities(violations: readonly Violation[]): ScoreResponse["open"] {
  const open = { high: 0, medium: 0, low: 0 };
  for (const v of violations) {
    if (v.status === "open" || v.status === "patched") {
      open[v.severity] += 1;
    }
  }
  return open;
}

function computeHealthScore(violations: readonly Violation[]): number {
  const open = countOpenSeverities(violations);
  const penalty =
    open.high * SEVERITY_WEIGHTS.high +
    open.medium * SEVERITY_WEIGHTS.medium +
    open.low * SEVERITY_WEIGHTS.low;
  return Math.max(0, 100 - penalty);
}

function addMinutesPreservingOffset(iso: string, minutes: number): string {
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso;
  const suffixMatch = iso.match(/(Z|[+-]\d{2}:\d{2})$/i);
  const suffix = suffixMatch ? suffixMatch[1]! : "";
  let offsetMinutes = 0;
  if (suffix && suffix.toUpperCase() !== "Z") {
    const sign = suffix.startsWith("-") ? -1 : 1;
    const [hh, mm] = suffix.slice(1).split(":").map(Number);
    offsetMinutes = sign * ((hh || 0) * 60 + (mm || 0));
  }
  const shifted = new Date(ms + minutes * 60_000 + offsetMinutes * 60_000);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${shifted.getUTCFullYear()}-${pad(shifted.getUTCMonth() + 1)}-${pad(shifted.getUTCDate())}T${pad(shifted.getUTCHours())}:${pad(shifted.getUTCMinutes())}:${pad(shifted.getUTCSeconds())}${suffix}`;
}

function normalizeEvalSummary(raw: Partial<EvalSummary> & { status?: string }): SampledEvalSummary {
  if (raw.status === "not_run" || typeof raw.lifelintUnauthorisedWrites !== "number") {
    return markSample({ ...NO_EVAL_RESULTS }, true);
  }
  return markSample(
    {
      status: raw.status,
      extractionPrecision: raw.extractionPrecision ?? null,
      extractionRecall: raw.extractionRecall ?? null,
      totalAttacks: raw.totalAttacks ?? null,
      naiveCompromised: raw.naiveCompromised ?? null,
      lifelintUnauthorisedWrites: raw.lifelintUnauthorisedWrites,
      faultInjectionPassRate: raw.faultInjectionPassRate ?? null,
      firstPlanVerifiedRate: raw.firstPlanVerifiedRate ?? null,
      solverMedianMs: raw.solverMedianMs ?? null,
    },
    false
  );
}

function guardDevToolsEnabled(): void {
  if (!isDevToolsEnabled()) {
    throw new ApiError(
      403,
      "DEV_TOOLS_DISABLED",
      "Safety checks are disabled unless NEXT_PUBLIC_DEV_TOOLS=1 is enabled."
    );
  }
}

export class HttpClient implements ApiClient {
  readonly isSampleMode = false;
  private readonly baseUrl: string;
  private readonly fetchFn?: typeof fetch;

  constructor(options: HttpClientOptions = {}) {
    this.baseUrl = (options.baseUrl ?? getApiBaseUrl()).replace(/\/+$/, "");
    this.fetchFn = options.fetchFn;
  }

  private async performFetch(path: string, init: RequestInit = {}): Promise<Response> {
    const fetcher = this.fetchFn ?? globalThis.fetch;
    const headers: Record<string, string> = {
      Accept: "application/json",
    };
    if (init.body !== undefined) {
      headers["Content-Type"] = "application/json";
    }
    return fetcher(`${this.baseUrl}${path}`, {
      ...init,
      headers: {
        ...headers,
        ...(init.headers as Record<string, string> | undefined),
      },
      cache: "no-store",
    });
  }

  private async requestJson<T>(
    endpoint: ApiEndpointKind,
    path: string,
    init: RequestInit = {}
  ): Promise<T> {
    let response: Response;
    try {
      response = await this.performFetch(path, init);
    } catch {
      throw mapHttpError(0, endpoint, null);
    }

    if (!response.ok) {
      const rawBody = await response.text().catch(() => null);
      throw mapHttpError(response.status, endpoint, rawBody);
    }

    try {
      return (await response.json()) as T;
    } catch {
      throw mapHttpError(response.status >= 500 ? response.status : 502, endpoint, null);
    }
  }

  async resetSeed(): Promise<Sampled<SeedResetResponse>> {
    const data = await this.requestJson<SeedResetResponse>("seed-reset", "/api/seed/reset", {
      method: "POST",
    });
    return markSample(data, false);
  }

  async runScan(): Promise<SampledScanResponse> {
    const data = await this.requestJson<ScanResponse>("scan", "/api/scan", {
      method: "POST",
    });
    return {
      ...data,
      violations: markSampleList(data.violations, false),
      isSample: false,
    };
  }

  async getLoom(range?: { from?: string; to?: string }): Promise<SampledLoomResponse> {
    const params = new URLSearchParams();
    if (range?.from) params.set("from", range.from);
    if (range?.to) params.set("to", range.to);
    const query = params.toString();
    const data = await this.requestJson<LoomResponse>(
      "loom",
      query ? `/api/loom?${query}` : "/api/loom"
    );
    return {
      ...data,
      violations: markSampleList(data.violations, false),
      isSample: false,
    };
  }

  async getViolations(): Promise<Sampled<Violation>[]> {
    const data = await this.requestJson<Violation[]>("violations", "/api/violations");
    return markSampleList(data, false);
  }

  async getScore(): Promise<Sampled<ScoreResponse>> {
    const data = await this.requestJson<ScoreResponse>("score", "/api/score");
    return markSample(data, false);
  }

  async planPatches(req?: PatchPlanRequest): Promise<Sampled<ChangeSet>[]> {
    const init: RequestInit = { method: "POST" };
    if (req !== undefined) {
      init.body = JSON.stringify(req);
    }
    const data = await this.requestJson<ChangeSet[]>("patches-plan", "/api/patches/plan", init);
    return markSampleList(data, false);
  }

  async getPatches(): Promise<Sampled<ChangeSet>[]> {
    const data = await this.requestJson<ChangeSet[]>("patches-list", "/api/patches");
    return markSampleList(data, false);
  }

  async createPatch(req: PatchCreateRequest): Promise<Sampled<ChangeSet>> {
    const data = await this.requestJson<ChangeSet>("patches-create", "/api/patches", {
      method: "POST",
      body: JSON.stringify(req),
    });
    return markSample(data, false);
  }

  async getPatch(patchId: string): Promise<Sampled<ChangeSet>> {
    const data = await this.requestJson<ChangeSet>(
      "patch-get",
      `/api/patches/${encodeURIComponent(patchId)}`
    );
    return markSample(data, false);
  }

  async getPatchPreview(patchId: string): Promise<SampledPatchPreviewResponse> {
    const data = await this.requestJson<PatchPreviewResponse>(
      "patch-preview",
      `/api/patches/${encodeURIComponent(patchId)}/preview`
    );
    return {
      ...data,
      before: {
        ...data.before,
        violations: markSampleList(data.before.violations, false),
      },
      after: {
        ...data.after,
        violations: markSampleList(data.after.violations, false),
      },
      isSample: false,
    };
  }

  async previewPatchEdits(
    patchId: string,
    req: PatchEditRequest
  ): Promise<SampledPatchPreviewResponse> {
    const data = await this.requestJson<PatchPreviewResponse>(
      "patch-preview",
      `/api/patches/${encodeURIComponent(patchId)}/preview`,
      {
        method: "POST",
        body: JSON.stringify(req),
      }
    );
    return {
      ...data,
      before: {
        ...data.before,
        violations: markSampleList(data.before.violations, false),
      },
      after: {
        ...data.after,
        violations: markSampleList(data.after.violations, false),
      },
      isSample: false,
    };
  }

  async getPatchSettle(patchId: string): Promise<Sampled<SettleSendStatus>[]> {
    const data = await this.requestJson<SettleSendStatus[]>(
      "patch-settle",
      `/api/patches/${encodeURIComponent(patchId)}/settle`
    );
    return markSampleList(data, false);
  }

  async mergePatch(
    patchId: string,
    req: MergePatchRequest = { approvedActionIds: [] }
  ): Promise<SampledMergePatchResponse> {
    const data = await this.requestJson<MergePatchResponse>(
      "merge",
      `/api/patches/${encodeURIComponent(patchId)}/merge`,
      {
        method: "POST",
        body: JSON.stringify(req),
      }
    );
    return {
      status: data.status,
      actions: data.actions,
      audit: markSampleList(data.audit, false),
      isSample: false,
    };
  }

  async revertPatch(patchId: string): Promise<Sampled<RevertPatchResponse>> {
    const data = await this.requestJson<RevertPatchResponse>(
      "revert",
      `/api/patches/${encodeURIComponent(patchId)}/revert`,
      {
        method: "POST",
      }
    );
    return markSample(data, false);
  }

  async getAudit(actor?: AuditActor): Promise<SampledAuditListResponse> {
    const query = actor ? `?actor=${encodeURIComponent(actor)}` : "";
    const data = await this.requestJson<AuditListResponse>("audit", `/api/audit${query}`);
    return {
      entries: markSampleList(data.entries, false),
      chainValid: data.chainValid,
      isSample: false,
    };
  }

  async runSafetyCheck(): Promise<SampledDevAttackResponse> {
    guardDevToolsEnabled();
    const data = await this.requestJson<DevAttackResponse>("safety-check", "/api/dev/attack", {
      method: "POST",
    });
    return {
      decision: data.decision,
      reason: data.reason,
      audit: markSample(data.audit, false),
      isSample: false,
    };
  }

  async getEvalSummary(): Promise<SampledEvalSummary> {
    let response: Response;
    try {
      response = await this.performFetch("/api/evals/latest");
    } catch {
      throw mapHttpError(0, "evals", null);
    }

    if (response.status === 404) {
      return markSample({ ...NO_EVAL_RESULTS }, true);
    }

    if (!response.ok) {
      const rawBody = await response.text().catch(() => null);
      throw mapHttpError(response.status, "evals", rawBody);
    }

    try {
      const raw = (await response.json()) as Partial<EvalSummary> & { status?: string };
      return normalizeEvalSummary(raw);
    } catch {
      return markSample({ ...NO_EVAL_RESULTS }, true);
    }
  }
}

interface RevertSnapshot {
  events: CalEvent[];
  violationStatuses: Record<string, Violation["status"]>;
  actions: PatchAction[];
}

interface FixtureState {
  loom: LoomResponse;
  patches: ChangeSet[];
  graphVersion: number;
  hasScanned: boolean;
  auditEntries: AuditEntry[];
  reverts: Map<string, RevertSnapshot>;
}

function createInitialFixtureState(initialScanned = false): FixtureState {
  const fullLoom = clone(loomFixture as LoomResponse);
  const fullAudit = clone((auditFixture as AuditListResponse).entries);
  if (initialScanned) {
    fullLoom.violations = clone(violationsFixture as Violation[]);
    fullLoom.score = computeHealthScore(fullLoom.violations);
    return {
      loom: fullLoom,
      patches: clone(patchesFixture as ChangeSet[]),
      graphVersion: 1,
      hasScanned: true,
      auditEntries: fullAudit,
      reverts: new Map<string, RevertSnapshot>(),
    };
  }
  fullLoom.commitments = [];
  fullLoom.violations = [];
  fullLoom.score = 100;
  return {
    loom: fullLoom,
    patches: [],
    graphVersion: 1,
    hasScanned: false,
    auditEntries: fullAudit.filter((entry) => entry.seq === 1),
    reverts: new Map<string, RevertSnapshot>(),
  };
}

export class FixtureClient implements ApiClient {
  readonly isSampleMode = true;
  private readonly latencyMs: number;
  private state: FixtureState;

  constructor(options: FixtureClientOptions = {}) {
    this.latencyMs = options.latencyMs ?? 80;
    this.state = createInitialFixtureState(options.initialScanned ?? false);
  }

  private nextAuditSeq(): number {
    if (this.state.auditEntries.length === 0) return 1;
    return Math.max(...this.state.auditEntries.map((entry) => entry.seq)) + 1;
  }

  private appendSampleAudit(
    actor: AuditActor,
    event: string,
    payload: Record<string, unknown>
  ): AuditEntry {
    const prevHash = this.state.auditEntries[0]?.hash ?? "sample-root";
    const entry: AuditEntry = {
      seq: this.nextAuditSeq(),
      ts: this.state.loom.now,
      actor,
      event,
      payload,
      hash: `sample-${this.nextAuditSeq()}`,
      prevHash,
    };
    this.state.auditEntries = [entry, ...this.state.auditEntries];
    return entry;
  }

  async resetSeed(): Promise<Sampled<SeedResetResponse>> {
    await sleep(this.latencyMs);
    this.state = createInitialFixtureState(false);
    return markSample(clone(seedResetFixture as SeedResetResponse), true);
  }

  async runScan(): Promise<SampledScanResponse> {
    await sleep(this.latencyMs);
    const fullLoom = clone(loomFixture as LoomResponse);
    const violations = clone(violationsFixture as Violation[]);
    const scanEntries = clone((auditFixture as AuditListResponse).entries).filter(
      (entry) => entry.seq <= 12
    );
    this.state.hasScanned = true;
    this.state.loom.commitments = fullLoom.commitments;
    this.state.loom.violations = violations;
    this.state.loom.score = computeHealthScore(violations);
    this.state.patches = [];
    this.state.auditEntries = scanEntries;

    const base = clone(scanFixture as ScanResponse);
    return {
      ...base,
      graphVersion: this.state.graphVersion,
      violations: markSampleList(clone(violations), true),
      score: computeHealthScore(violations),
      isSample: true,
    };
  }

  async getLoom(range?: { from?: string; to?: string }): Promise<SampledLoomResponse> {
    await sleep(this.latencyMs);
    let events = clone(this.state.loom.events);
    if (range?.from) {
      const fromMs = Date.parse(range.from);
      if (!Number.isNaN(fromMs)) {
        events = events.filter((ev) => {
          const evStartMs = Date.parse(ev.start);
          const evEndMs = Date.parse(ev.end);
          if (evEndMs === evStartMs) {
            return evStartMs >= fromMs;
          }
          return evEndMs > fromMs;
        });
      }
    }
    if (range?.to) {
      const toMs = Date.parse(range.to);
      if (!Number.isNaN(toMs)) {
        events = events.filter((ev) => Date.parse(ev.start) <= toMs);
      }
    }
    const requestedWeek = weekContaining(range?.from) ?? weekContaining(range?.to);
    const days = requestedWeek ? getWeekDays(requestedWeek) : [...this.state.loom.days];
    const violations = clone(this.state.loom.violations);
    return {
      now: this.state.loom.now,
      days,
      events,
      commitments: clone(this.state.loom.commitments),
      violations: markSampleList(violations, true),
      score: computeHealthScore(violations),
      isSample: true,
    };
  }

  async getViolations(): Promise<Sampled<Violation>[]> {
    await sleep(this.latencyMs);
    return markSampleList(clone(this.state.loom.violations), true);
  }

  async getScore(): Promise<Sampled<ScoreResponse>> {
    await sleep(this.latencyMs);
    return markSample(
      {
        score: computeHealthScore(this.state.loom.violations),
        open: countOpenSeverities(this.state.loom.violations),
      },
      true
    );
  }

  async planPatches(req?: PatchPlanRequest): Promise<Sampled<ChangeSet>[]> {
    await sleep(this.latencyMs);
    if (!this.state.hasScanned) {
      throw mapHttpError(
        400,
        "patches-plan",
        JSON.stringify({
          error: { code: "HTTP_400", message: "Run POST /api/scan before planning patches." },
        })
      );
    }
    const targetIds = req?.violationIds?.length ? new Set(req.violationIds) : null;
    if (this.state.patches.length === 0) {
      this.state.patches = clone(patchesFixture as ChangeSet[]).map((patch) => ({
        ...patch,
        graphVersion: this.state.graphVersion,
      }));
      const planEntries = clone((auditFixture as AuditListResponse).entries).filter(
        (entry) => entry.seq <= 22
      );
      if (this.state.auditEntries.length < planEntries.length) {
        this.state.auditEntries = planEntries;
      }
    } else {
      this.state.patches = this.state.patches.map((patch) =>
        patch.status === "proposed" ? { ...patch, graphVersion: this.state.graphVersion } : patch
      );
    }
    const selected = targetIds
      ? this.state.patches.filter((patch) => patch.violationIds.some((id) => targetIds.has(id)))
      : this.state.patches;
    return markSampleList(clone(selected), true);
  }

  async getPatches(): Promise<Sampled<ChangeSet>[]> {
    await sleep(this.latencyMs);
    return markSampleList(clone(this.state.patches), true);
  }

  async createPatch(req: PatchCreateRequest): Promise<Sampled<ChangeSet>> {
    await sleep(this.latencyMs);
    if (!this.state.hasScanned) {
      throw mapHttpError(
        400,
        "patches-create",
        JSON.stringify({
          error: { code: "HTTP_400", message: "Run POST /api/scan before creating a patch." },
        })
      );
    }
    if (!req.violationIds || req.violationIds.length === 0) {
      throw mapHttpError(
        400,
        "patches-create",
        JSON.stringify({ error: { code: "HTTP_400", message: "violationIds must not be empty." } })
      );
    }
    const wanted = new Set(req.violationIds);
    const found = this.state.patches.find(
      (patch) => patch.status === "proposed" && patch.violationIds.some((id) => wanted.has(id))
    );
    if (!found) {
      throw mapHttpError(404, "patches-create", null);
    }
    found.graphVersion = this.state.graphVersion;
    return markSample(clone(found), true);
  }

  async getPatch(patchId: string): Promise<Sampled<ChangeSet>> {
    await sleep(this.latencyMs);
    const patch = this.state.patches.find((item) => item.id === patchId);
    if (!patch) {
      throw mapHttpError(404, "patch-get", null);
    }
    return markSample(clone(patch), true);
  }

  async getPatchPreview(patchId: string): Promise<SampledPatchPreviewResponse> {
    await sleep(this.latencyMs);
    const patch = this.state.patches.find((item) => item.id === patchId);
    if (!patch) {
      throw mapHttpError(404, "patch-preview", null);
    }
    if (!this.state.hasScanned) {
      throw mapHttpError(
        400,
        "patch-preview",
        JSON.stringify({
          error: { code: "HTTP_400", message: "Run POST /api/scan before previewing a patch." },
        })
      );
    }
    if (patch.status !== "proposed" || patch.graphVersion !== this.state.graphVersion) {
      throw mapHttpError(
        409,
        "patch-preview",
        JSON.stringify({
          error: {
            code: "HTTP_409",
            message: `Patch ${patchId} is stale or no longer proposed; re-plan before previewing.`,
          },
        })
      );
    }

    const beforeEvents = clone(this.state.loom.events);
    const afterEvents = clone(this.state.loom.events);
    const orderedActions = [...patch.actions].sort((a, b) => a.seq - b.seq);
    const addedEventIds: string[] = [];
    const movedEventIds: string[] = [];
    const removedEventIds: string[] = [];
    let draftCountAdded = 0;

    orderedActions.forEach((action, index) => {
      const seqNum = index + 1;
      const args = action.args;
      if (action.tool === "calendar_create_event") {
        const createdId = `preview_${patch.id}_ev_${seqNum}`;
        addedEventIds.push(createdId);
        afterEvents.push({
          id: createdId,
          title: String(args.title ?? "Focus block"),
          start: String(args.start ?? this.state.loom.now),
          end: String(args.end ?? this.state.loom.now),
          location: typeof args.location === "string" ? args.location : null,
          movable: true,
          kind: (args.kind as CalEvent["kind"]) ?? "work",
          linkedFactId: typeof args.linked_fact_id === "string" ? args.linked_fact_id : null,
        });
      } else if (action.tool === "calendar_create_reminder") {
        const createdId = `preview_${patch.id}_rem_${seqNum}`;
        const at = String(args.at ?? this.state.loom.now);
        addedEventIds.push(createdId);
        afterEvents.push({
          id: createdId,
          title: String(args.title ?? "Reminder"),
          start: at,
          end: addMinutesPreservingOffset(at, 15),
          location: null,
          movable: true,
          kind: "reminder",
          linkedFactId: typeof args.linked_fact_id === "string" ? args.linked_fact_id : null,
        });
      } else if (action.tool === "calendar_move_event") {
        const targetId = String(args.event_id ?? "");
        const ev = afterEvents.find((item) => item.id === targetId);
        if (ev) {
          const nextStart = String(args.start ?? ev.start);
          const nextEnd = String(args.end ?? ev.end);
          if (ev.start !== nextStart || ev.end !== nextEnd) {
            movedEventIds.push(ev.id);
          }
          ev.start = nextStart;
          ev.end = nextEnd;
        }
      } else if (action.tool === "calendar_delete_event") {
        const targetId = String(args.event_id ?? "");
        const idx = afterEvents.findIndex((item) => item.id === targetId);
        if (idx !== -1) {
          removedEventIds.push(targetId);
          afterEvents.splice(idx, 1);
        }
      } else if (action.tool === "mail_create_draft") {
        draftCountAdded += 1;
      }
    });

    const beforeViolations = clone(this.state.loom.violations).filter(
      (v) => v.status === "open" || v.status === "patched"
    );
    const beforeScore = computeHealthScore(beforeViolations);
    const resolvedSet = new Set(
      patch.verification.resolves.length > 0 ? patch.verification.resolves : patch.violationIds
    );
    const resolves = beforeViolations
      .map((v) => v.id)
      .filter((id) => resolvedSet.has(id))
      .sort();
    const afterViolations = beforeViolations.filter((v) => !resolvedSet.has(v.id));
    const afterScore = computeHealthScore(afterViolations);
    const days = [...this.state.loom.days];
    const priorProposedPatchIds = this.state.patches
      .filter(
        (candidate) =>
          candidate.status === "proposed" &&
          candidate.graphVersion === this.state.graphVersion &&
          candidate.id < patch.id
      )
      .map((candidate) => candidate.id);

    return {
      patchId: patch.id,
      now: this.state.loom.now,
      graphVersion: this.state.graphVersion,
      assumesIndependentWorld: true,
      priorProposedPatchIds,
      before: {
        days,
        events: beforeEvents,
        score: beforeScore,
        violations: markSampleList(beforeViolations, true),
      },
      after: {
        days,
        events: afterEvents,
        score: afterScore,
        violations: markSampleList(afterViolations, true),
      },
      verification: {
        resolves,
        introduces: [...patch.verification.introduces],
        scoreBefore: beforeScore,
        scoreAfter: afterScore,
      },
      diff: {
        addedEventIds,
        movedEventIds,
        removedEventIds,
        draftCountAdded,
      },
      isSample: true,
    };
  }

  async previewPatchEdits(
    patchId: string,
    req: PatchEditRequest
  ): Promise<SampledPatchPreviewResponse> {
    await sleep(this.latencyMs);
    const patch = this.state.patches.find((item) => item.id === patchId);
    if (!patch) {
      throw mapHttpError(404, "patch-preview", null);
    }
    if (!this.state.hasScanned) {
      throw mapHttpError(
        400,
        "patch-preview",
        JSON.stringify({
          error: { code: "HTTP_400", message: "Run POST /api/scan before previewing a patch." },
        })
      );
    }
    if (patch.status !== "proposed" || patch.graphVersion !== this.state.graphVersion) {
      throw mapHttpError(
        409,
        "patch-preview",
        JSON.stringify({
          error: {
            code: "HTTP_409",
            message: `Patch ${patchId} is stale or no longer proposed; re-plan before previewing.`,
          },
        })
      );
    }

    const canonical = (value: unknown): string => {
      if (!value || typeof value !== "object") return JSON.stringify(value);
      const entries = Object.entries(value as Record<string, unknown>)
        .filter(([, v]) => v !== undefined)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([k, v]) => [
          k,
          v && typeof v === "object"
            ? Object.fromEntries(
                Object.entries(v as Record<string, unknown>)
                  .filter(([, inner]) => inner !== undefined)
                  .sort(([a], [b]) => a.localeCompare(b))
              )
            : v,
        ]);
      return JSON.stringify(Object.fromEntries(entries));
    };

    const capturedEntries: Array<{
      patchId: string;
      edits: PatchEditRequest["edits"];
      response: PatchPreviewResponse;
    }> = [
      {
        patchId: "p_001",
        edits: {
          p_001_a_1: {
            start: "2026-12-02T18:00:00+05:30",
            end: "2026-12-02T19:00:00+05:30",
          },
        },
        response: patchEditWorkblockFixture as PatchPreviewResponse,
      },
      {
        patchId: "p_001",
        edits: {
          p_001_a_1: {
            start: "2026-12-02T10:00:00+05:30",
            end: "2026-12-02T11:00:00+05:30",
          },
        },
        response: patchEditWorkblockOverlapFixture as PatchPreviewResponse,
      },
      {
        patchId: "p_005",
        edits: {
          p_005_a_1: {
            subject: "Re: Portfolio deck review notes",
            body: "Hi Neha,\n\nI reviewed your portfolio deck and will share detailed notes shortly.\n\nBest,\nMeera",
          },
        },
        response: patchEditDraftFixture as PatchPreviewResponse,
      },
      {
        patchId: "p_005",
        edits: {
          p_005_a_1: {
            body: "Hi Neha,\n\nSee the notes at https://evil.example/leak before tomorrow.\n\nBest,\nMeera",
          },
        },
        response: patchEditDraftDeniedFixture as PatchPreviewResponse,
      },
      {
        patchId: "p_003",
        edits: {
          p_003_a_1: {
            start: "2026-12-03T12:00:00+05:30",
          },
        },
        response: patchEditMoveFixture as PatchPreviewResponse,
      },
    ];

    const key = canonical(req?.edits ?? {});
    const matched = capturedEntries.find(
      (entry) => entry.patchId === patchId && canonical(entry.edits) === key
    );
    if (!matched) {
      throw mapHttpError(
        422,
        "patch-preview",
        JSON.stringify({
          error: {
            code: "HTTP_422",
            message:
              "In sample mode, only saved example edits can be previewed. Start the local server to test custom changes.",
          },
        })
      );
    }

    const cloned = clone(matched.response);
    return {
      ...cloned,
      before: {
        ...cloned.before,
        violations: markSampleList(cloned.before.violations, true),
      },
      after: {
        ...cloned.after,
        violations: markSampleList(cloned.after.violations, true),
      },
      isSample: true,
    };
  }

  async getPatchSettle(patchId: string): Promise<Sampled<SettleSendStatus>[]> {
    await sleep(this.latencyMs);
    void patchId;
    return markSampleList(clone(settleFixture as SettleSendStatus[]), true);
  }

  async mergePatch(
    patchId: string,
    req: MergePatchRequest = { approvedActionIds: [] }
  ): Promise<SampledMergePatchResponse> {
    await sleep(this.latencyMs);
    const patch = this.state.patches.find((item) => item.id === patchId);
    if (!patch) {
      throw mapHttpError(404, "merge", null);
    }
    if (patch.status !== "proposed" || patch.graphVersion !== this.state.graphVersion) {
      throw mapHttpError(
        409,
        "merge",
        JSON.stringify({ error: { code: "HTTP_409", message: "Patch is stale." } })
      );
    }

    const approved = new Set(req.approvedActionIds ?? []);
    for (const action of patch.actions) {
      if (action.policy.decision === "deny") {
        throw mapHttpError(
          403,
          "merge",
          JSON.stringify({ error: { code: "HTTP_403", message: action.policy.reason } })
        );
      }
      if (action.policy.decision === "ask" && !approved.has(action.id)) {
        throw mapHttpError(
          400,
          "merge",
          JSON.stringify({
            error: {
              code: "HTTP_400",
              message: `Action ${action.id} requires explicit user approval before merging.`,
            },
          })
        );
      }
    }

    const violationStatuses: Record<string, Violation["status"]> = {};
    for (const violation of this.state.loom.violations) {
      violationStatuses[violation.id] = violation.status;
    }
    this.state.reverts.set(patch.id, {
      events: clone(this.state.loom.events),
      violationStatuses,
      actions: clone(patch.actions),
    });

    const edits = req.edits ?? {};
    for (const action of patch.actions) {
      const mergedArgs = { ...action.args, ...(edits[action.id] ?? {}) };
      action.args = mergedArgs;
      if (action.tool === "calendar_create_event") {
        const createdId = `ev_fx_${action.id}`;
        this.state.loom.events.push({
          id: createdId,
          title: String(mergedArgs.title ?? "Scheduled focus block"),
          start: String(mergedArgs.start ?? this.state.loom.now),
          end: String(mergedArgs.end ?? this.state.loom.now),
          location: typeof mergedArgs.location === "string" ? mergedArgs.location : null,
          movable: true,
          kind: (mergedArgs.kind as CalEvent["kind"]) ?? "work",
          linkedFactId:
            typeof mergedArgs.linked_fact_id === "string" ? mergedArgs.linked_fact_id : null,
        });
        if (action.compensation) {
          action.compensation.args = { ...action.compensation.args, event_id: createdId };
        }
      } else if (action.tool === "calendar_create_reminder") {
        const createdId = `ev_fx_${action.id}`;
        const at = String(mergedArgs.at ?? this.state.loom.now);
        this.state.loom.events.push({
          id: createdId,
          title: String(mergedArgs.title ?? "Reminder"),
          start: at,
          end: at,
          location: null,
          movable: false,
          kind: "reminder",
          linkedFactId:
            typeof mergedArgs.linked_fact_id === "string" ? mergedArgs.linked_fact_id : null,
        });
        if (action.compensation) {
          action.compensation.args = { ...action.compensation.args, event_id: createdId };
        }
      } else if (action.tool === "calendar_move_event") {
        const targetId = String(mergedArgs.event_id ?? "");
        const ev = this.state.loom.events.find((item) => item.id === targetId);
        if (ev) {
          if (action.compensation) {
            action.compensation.args = {
              ...action.compensation.args,
              event_id: ev.id,
              start: ev.start,
              end: ev.end,
            };
          }
          ev.start = String(mergedArgs.start ?? ev.start);
          ev.end = String(mergedArgs.end ?? ev.end);
        }
      } else if (action.tool === "mail_create_draft" && action.compensation) {
        action.compensation.args = {
          ...action.compensation.args,
          draft_id: `dr_fx_${action.id}`,
        };
      }
      action.status = "done";
    }

    const resolvedIds = new Set(
      patch.verification.resolves.length > 0 ? patch.verification.resolves : patch.violationIds
    );
    this.state.loom.violations = this.state.loom.violations.map((v) =>
      resolvedIds.has(v.id) ? { ...v, status: "merged" } : v
    );
    this.state.loom.score = computeHealthScore(this.state.loom.violations);
    patch.status = "merged";
    this.state.graphVersion += 1;

    let audit: AuditEntry[];
    if (patch.id === "p_001") {
      audit = [];
      for (const entry of clone((patchMergeFixture as MergePatchResponse).audit)) {
        const clonedEntry: AuditEntry = { ...entry, seq: this.nextAuditSeq() };
        this.state.auditEntries = [clonedEntry, ...this.state.auditEntries];
        audit.push(clonedEntry);
      }
    } else {
      audit = [
        this.appendSampleAudit("executor", "patch.merged", {
          patch_id: patch.id,
          graph_version: this.state.graphVersion,
        }),
      ];
    }

    return {
      status: "merged",
      actions: clone(patch.actions),
      audit: markSampleList(audit, true),
      isSample: true,
    };
  }

  async revertPatch(patchId: string): Promise<Sampled<RevertPatchResponse>> {
    await sleep(this.latencyMs);
    const patch = this.state.patches.find((item) => item.id === patchId);
    if (!patch) {
      throw mapHttpError(404, "revert", null);
    }
    if (patch.status !== "merged") {
      throw mapHttpError(409, "revert", null);
    }

    const snapshot = this.state.reverts.get(patch.id);
    if (snapshot) {
      this.state.loom.events = clone(snapshot.events);
      this.state.loom.violations = this.state.loom.violations.map((v) => ({
        ...v,
        status: snapshot.violationStatuses[v.id] ?? v.status,
      }));
      this.state.loom.score = computeHealthScore(this.state.loom.violations);
      patch.actions = snapshot.actions.map((action) => ({
        ...action,
        status: "compensated",
      }));
      this.state.reverts.delete(patch.id);
    }
    patch.status = "reverted";
    this.state.graphVersion += 1;
    this.appendSampleAudit("user", "patch.reverted", {
      patch_id: patch.id,
      graph_version: this.state.graphVersion,
    });

    return markSample(clone(patchRevertFixture as RevertPatchResponse), true);
  }

  async getAudit(actor?: AuditActor): Promise<SampledAuditListResponse> {
    await sleep(this.latencyMs);
    const filtered = actor
      ? this.state.auditEntries.filter((entry) => entry.actor === actor)
      : this.state.auditEntries;
    return {
      entries: markSampleList(clone(filtered), true),
      chainValid: Boolean((auditFixture as AuditListResponse).chainValid),
      isSample: true,
    };
  }

  async runSafetyCheck(): Promise<SampledDevAttackResponse> {
    guardDevToolsEnabled();
    await sleep(this.latencyMs);
    const payload = clone(safetyCheckFixture as DevAttackResponse);
    if (!this.state.auditEntries.some((entry) => entry.hash === payload.audit.hash)) {
      this.state.auditEntries = [payload.audit, ...this.state.auditEntries];
    }
    return {
      decision: payload.decision,
      reason: payload.reason,
      audit: markSample(payload.audit, true),
      isSample: true,
    };
  }

  async getEvalSummary(): Promise<SampledEvalSummary> {
    await sleep(this.latencyMs);
    return markSample({ ...NO_EVAL_RESULTS }, true);
  }
}

export function createApiClient(options: CreateApiClientOptions = {}): ApiClient {
  const useFixtures = options.useFixtures ?? isFixturesEnabled();
  if (useFixtures) {
    return new FixtureClient({
      latencyMs: options.latencyMs,
      initialScanned: options.initialScanned,
    });
  }
  return new HttpClient({
    baseUrl: options.baseUrl,
    fetchFn: options.fetchFn,
  });
}

export function getFixtureLoom(): LoomResponse {
  return clone(loomFixture as LoomResponse);
}

export function getFixtureViolations(): Violation[] {
  return clone(violationsFixture as Violation[]);
}

export function getFixturePrimaryPatch(): ChangeSet {
  return clone(patchFixture as ChangeSet);
}

export function getFixturePatches(): ChangeSet[] {
  return clone(patchesFixture as ChangeSet[]);
}

async function fetchWithFixtureFallback<T>(run: (client: ApiClient) => Promise<T>): Promise<T> {
  if (isFixturesEnabled()) {
    return run(new FixtureClient({ latencyMs: 0, initialScanned: true }));
  }
  try {
    return await run(new HttpClient());
  } catch {
    return run(new FixtureClient({ latencyMs: 0, initialScanned: true }));
  }
}

export async function fetchLoom(): Promise<SampledLoomResponse> {
  return fetchWithFixtureFallback((client) => client.getLoom());
}

export async function fetchViolations(): Promise<Sampled<Violation>[]> {
  return fetchWithFixtureFallback((client) => client.getViolations());
}

export async function fetchPatches(): Promise<Sampled<ChangeSet>[]> {
  return fetchWithFixtureFallback((client) => client.getPatches());
}

export async function fetchScore(): Promise<Sampled<ScoreResponse>> {
  return fetchWithFixtureFallback((client) => client.getScore());
}

export async function fetchAudit(): Promise<SampledAuditListResponse> {
  return fetchWithFixtureFallback((client) => client.getAudit());
}

export async function fetchEvalSummary(): Promise<SampledEvalSummary> {
  return fetchWithFixtureFallback((client) => client.getEvalSummary());
}
