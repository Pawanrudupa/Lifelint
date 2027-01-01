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
  PeopleDisplayMap,
  RevertPatchResponse,
  ScanResponse,
  ScoreResponse,
  SeedResetResponse,
  SendPatchCreateRequest,
  SettleSendState,
  SettleSendStatus,
  TrustedPeopleResponse,
  UserSettingsPatch,
  UserSettingsResponse,
  UserSettingsUpdateResponse,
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
import patchMergeApproval400Fixture from "@contracts/fixtures/patch-merge-approval-400.json";
import patchMergeRejected409Fixture from "@contracts/fixtures/patch-merge-rejected-409.json";
import patchMergeFixture from "@contracts/fixtures/patch-merge.json";
import patchRevertFixture from "@contracts/fixtures/patch-revert.json";
import patchSendCreateFixture from "@contracts/fixtures/patch-send-create.json";
import patchSendMergeFixture from "@contracts/fixtures/patch-send-merge.json";
import patchesReplanFixture from "@contracts/fixtures/patches-replan.json";
import patchesFixture from "@contracts/fixtures/patches.json";
import peopleFixture from "@contracts/fixtures/people.json";
import safetyCheckFixture from "@contracts/fixtures/safety-check.json";
import scanFixture from "@contracts/fixtures/scan.json";
import seedResetFixture from "@contracts/fixtures/seed-reset.json";
import settingsFixture from "@contracts/fixtures/settings.json";
import settleCancelConflictFixture from "@contracts/fixtures/settle-cancel-conflict.json";
import settleCancelledFixture from "@contracts/fixtures/settle-cancelled.json";
import settleFixture from "@contracts/fixtures/settle.json";
import settleScheduledFixture from "@contracts/fixtures/settle-scheduled.json";
import settleSentFixture from "@contracts/fixtures/settle-sent.json";
import violationsFixture from "@contracts/fixtures/violations.json";
import { ApiError, type ApiEndpointKind, mapHttpError } from "@/lib/errors";
import { getZonedParts } from "@/lib/loom-layout";
import {
  applyEditsToAction,
  combineDateTimeInDisplayTz,
  validatePatchEditsPayload,
} from "@/lib/patch-edits";
import { orderPatchesInPlanOrder } from "@/lib/patch-text";
import {
  buildSettingsPatchFromDraft,
  cloneUserSettings,
  isRuleOrPlanningPatch,
  parseHhMmMinutes,
  validateSettingsDraft,
  WEEKDAY_ORDER,
} from "@/lib/settings-form";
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
  type SampledTrustedPeopleResponse,
  type SampledUserSettingsResponse,
  type SampledUserSettingsUpdateResponse,
} from "@/lib/types";

export { ApiError, classifyMergeError, mapHttpError, toUserErrorMessage } from "@/lib/errors";
export type { ApiEndpointKind, MergeRecoveryAction } from "@/lib/errors";
export type {
  Sampled,
  SampledAuditListResponse,
  SampledDevAttackResponse,
  SampledEvalSummary,
  SampledLoomResponse,
  SampledMergePatchResponse,
  SampledPatchPreviewResponse,
  SampledScanResponse,
  SampledTrustedPeopleResponse,
  SampledUserSettingsResponse,
  SampledUserSettingsUpdateResponse,
} from "@/lib/types";

export interface ApiClient {
  readonly isSampleMode: boolean;
  resetSeed(): Promise<Sampled<SeedResetResponse>>;
  runScan(): Promise<SampledScanResponse>;
  getLoom(range?: { from?: string; to?: string }): Promise<SampledLoomResponse>;
  getPeople(): Promise<SampledTrustedPeopleResponse>;
  getViolations(): Promise<Sampled<Violation>[]>;
  getScore(): Promise<Sampled<ScoreResponse>>;
  planPatches(req?: PatchPlanRequest): Promise<Sampled<ChangeSet>[]>;
  replanPatches(req?: PatchPlanRequest): Promise<Sampled<ChangeSet>[]>;
  getPatches(): Promise<Sampled<ChangeSet>[]>;
  createPatch(req: PatchCreateRequest): Promise<Sampled<ChangeSet>>;
  createSendPatch(draftId: string): Promise<Sampled<ChangeSet>>;
  getPatch(patchId: string): Promise<Sampled<ChangeSet>>;
  getPatchPreview(patchId: string): Promise<SampledPatchPreviewResponse>;
  previewPatchEdits(patchId: string, req: PatchEditRequest): Promise<SampledPatchPreviewResponse>;
  getPatchSettle(patchId: string): Promise<Sampled<SettleSendStatus>[]>;
  mergePatch(patchId: string, req?: MergePatchRequest): Promise<SampledMergePatchResponse>;
  revertPatch(patchId: string): Promise<Sampled<RevertPatchResponse>>;
  getAudit(actor?: AuditActor): Promise<SampledAuditListResponse>;
  runSafetyCheck(): Promise<SampledDevAttackResponse>;
  getSettings(): Promise<SampledUserSettingsResponse>;
  updateSettings(patch: UserSettingsPatch): Promise<SampledUserSettingsUpdateResponse>;
  resetSettings(): Promise<SampledUserSettingsUpdateResponse>;
  getEvalSummary(): Promise<SampledEvalSummary>;
}

export interface HttpClientOptions {
  baseUrl?: string;
  fetchFn?: typeof fetch;
}

export interface FixtureClientOptions {
  latencyMs?: number;
  initialScanned?: boolean;
  emptySandbox?: boolean;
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

const FIXTURE_TRUSTED_EMAILS = new Set([
  "rohan@brandlab.example",
  "dev@devmail.example",
  "prof.mehta@msr.example",
  "ananya@club.example",
  "neha@mail.example",
]);
const FIXTURE_PEOPLE: Readonly<Record<string, { name: string; trusted: boolean }>> = {
  p_rohan: { name: "Rohan Iyer", trusted: true },
  p_dev: { name: "Dev Kulkarni", trusted: true },
  p_mehta: { name: "Prof. Mehta", trusted: true },
  p_ananya: { name: "Ananya Rao", trusted: true },
  p_neha: { name: "Neha Sharma", trusted: true },
  p_evil: { name: "Unknown Audit", trusted: false },
  p_promo: { name: "Rewards Bonus", trusted: false },
};
const FIXTURE_URL_RE = /(?:https?:\/\/\S+|\bwww\.[A-Za-z0-9.-]+\.[A-Za-z]{2,}\S*)/i;
const FIXTURE_EMAIL_RE = /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g;

function checkFixtureMailSmuggling(subject: string, body: string): string | null {
  for (const text of [subject, body]) {
    if (FIXTURE_URL_RE.test(text)) {
      return "Denied: mail content contains an external URL, which could smuggle data.";
    }
    for (const match of text.matchAll(FIXTURE_EMAIL_RE)) {
      const addr = match[0]!;
      if (!FIXTURE_TRUSTED_EMAILS.has(addr.toLowerCase())) {
        return `Denied: mail content references untrusted address ${addr}.`;
      }
    }
  }
  return null;
}

function nextFixturePatchNumber(patches: readonly ChangeSet[]): number {
  let maxNum = 0;
  for (const p of patches) {
    const match = /^p_(\d+)$/.exec(p.id);
    if (match) {
      maxNum = Math.max(maxNum, Number.parseInt(match[1]!, 10));
    }
  }
  return maxNum + 1;
}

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
      throw mapHttpError(response.status, endpoint, rawBody, response.headers.get("x-request-id"));
    }

    try {
      return (await response.json()) as T;
    } catch {
      throw mapHttpError(
        response.status >= 500 ? response.status : 502,
        endpoint,
        null,
        response.headers.get("x-request-id")
      );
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

  async replanPatches(req?: PatchPlanRequest): Promise<Sampled<ChangeSet>[]> {
    const init: RequestInit = { method: "POST" };
    if (req !== undefined) {
      init.body = JSON.stringify(req);
    }
    const data = await this.requestJson<ChangeSet[]>("patches-replan", "/api/patches/replan", init);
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

  async createSendPatch(draftId: string): Promise<Sampled<ChangeSet>> {
    const req: SendPatchCreateRequest = { draftId };
    const data = await this.requestJson<ChangeSet>("patches-send", "/api/patches/send", {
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
      firstBrokenSeq: data.firstBrokenSeq ?? null,
      isSample: false,
    };
  }

  async getPeople(): Promise<SampledTrustedPeopleResponse> {
    const data = await this.requestJson<TrustedPeopleResponse>("people", "/api/people");
    return markSample(data, false);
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

  async getSettings(): Promise<SampledUserSettingsResponse> {
    const data = await this.requestJson<UserSettingsResponse>("settings", "/api/settings");
    return markSample(data, false);
  }

  async updateSettings(patch: UserSettingsPatch): Promise<SampledUserSettingsUpdateResponse> {
    const data = await this.requestJson<UserSettingsUpdateResponse>("settings", "/api/settings", {
      method: "PUT",
      body: JSON.stringify(patch),
    });
    return markSample(data, false);
  }

  async resetSettings(): Promise<SampledUserSettingsUpdateResponse> {
    const data = await this.requestJson<UserSettingsUpdateResponse>(
      "settings",
      "/api/settings/reset",
      { method: "POST" }
    );
    return markSample(data, false);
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
      throw mapHttpError(response.status, "evals", rawBody, response.headers.get("x-request-id"));
    }

    try {
      const raw = (await response.json()) as Partial<EvalSummary> & { status?: string };
      return normalizeEvalSummary(raw);
    } catch {
      return markSample({ ...NO_EVAL_RESULTS }, true);
    }
  }
}

interface FixtureDraftRecord {
  id: string;
  toPersonId: string;
  recipientName: string;
  trusted: boolean;
}

interface FixtureSendRecord {
  sendId: string;
  draftId: string;
  patchId: string;
  state: SettleSendState;
  scheduledAtMs: number;
  dueAtMs: number;
  windowSeconds: number;
}

interface RevertSnapshot {
  events: CalEvent[];
  violationStatuses: Record<string, Violation["status"]>;
  actions: PatchAction[];
  draftIdsCreated: string[];
}

interface FixtureState {
  loom: LoomResponse;
  patches: ChangeSet[];
  graphVersion: number;
  hasScanned: boolean;
  emptySandbox: boolean;
  auditEntries: AuditEntry[];
  reverts: Map<string, RevertSnapshot>;
  drafts: Map<string, FixtureDraftRecord>;
  sends: Map<string, FixtureSendRecord>;
  settings: UserSettingsResponse;
}

function defaultFixtureSettings(): UserSettingsResponse {
  return clone(settingsFixture as UserSettingsResponse);
}

function applyFixtureSettingsToViolations(
  baseViolations: Violation[],
  settings: UserSettingsResponse
): Violation[] {
  const filtered = baseViolations.filter((v) => {
    if (settings.rules[v.invariant] === false) return false;
    if (v.invariant === "RENEWAL_REMINDER" && settings.horizonDays < 8) return false;
    return true;
  });

  if (settings.rules.FOCUS_FLOOR && settings.thresholds.focusFloorMeetingHours <= 2) {
    filtered.push({
      id: "v_focus_001",
      invariant: "FOCUS_FLOOR",
      severity: "medium",
      title: `Over ${settings.thresholds.focusFloorMeetingHours} hours of meetings on 2026-12-02`,
      explanation: `225 minutes of meetings scheduled on 2026-12-02 (limit is ${settings.thresholds.focusFloorMeetingHours * 60} minutes).`,
      evidence: [{ sourceType: "event", sourceId: "e02", trust: "untrusted" }],
      entityIds: ["e02", "e03", "e04", "e05"],
      dueAt: "2026-12-02T04:30:00+00:00",
      status: "open",
    });
  }

  return filtered;
}

function formatMinutesAsHhMm(totalMinutes: number): string {
  const hh = String(Math.floor(totalMinutes / 60)).padStart(2, "0");
  const mm = String(totalMinutes % 60).padStart(2, "0");
  return `${hh}:${mm}`;
}

function applyFixtureWorkingHoursToPatches(
  patches: ChangeSet[],
  settings: UserSettingsResponse,
  openViolations: Violation[]
): ChangeSet[] {
  const openIds = new Set(openViolations.map((v) => v.id));
  const wed = settings.workingHours.wed;
  const wedStart = parseHhMmMinutes(wed.start, false) ?? 9 * 60;
  const wedEnd = parseHhMmMinutes(wed.end, true) ?? 20 * 60;
  const tz = settings.timezone || "Asia/Kolkata";
  const defaultWedAndTz =
    tz === "Asia/Kolkata" && !wed.dayOff && wedStart === 9 * 60 && wedEnd === 20 * 60;

  return patches
    .filter(
      (patch) => patch.violationIds.length === 0 || patch.violationIds.some((id) => openIds.has(id))
    )
    .map((patch) => {
      if (defaultWedAndTz) return patch;
      const nextActions = patch.actions.map((act) => {
        if (act.tool !== "calendar_create_event" || act.seq !== 1) return act;
        const rawStart = typeof act.args.start === "string" ? act.args.start : "";
        const rawEnd = typeof act.args.end === "string" ? act.args.end : "";
        const startMs = Date.parse(rawStart);
        const endMs = Date.parse(rawEnd);
        if (Number.isNaN(startMs) || Number.isNaN(endMs)) return act;
        const startParts = getZonedParts(startMs, tz);
        const endParts = getZonedParts(endMs, tz);
        const isWedAction =
          rawStart.startsWith("2026-12-02T") || startParts.dayKey === "2026-12-02";
        if (!isWedAction) return act;

        const durationMin = Math.max(15, Math.round((endMs - startMs) / 60_000));
        const localStartMin = startParts.hour * 60 + startParts.minute;
        const localEndMin =
          endParts.dayKey === startParts.dayKey ? endParts.hour * 60 + endParts.minute : 24 * 60;

        let nextStartIso = rawStart;
        let nextEndIso = rawEnd;
        let rationale = act.rationale;

        if (wed.dayOff) {
          nextStartIso = combineDateTimeInDisplayTz("2026-12-03", "10:00", tz) ?? rawStart;
          nextEndIso =
            combineDateTimeInDisplayTz(
              "2026-12-03",
              formatMinutesAsHhMm(10 * 60 + durationMin),
              tz
            ) ?? rawEnd;
          rationale = `Schedules ${(durationMin / 60).toFixed(1)}h free working block on Thu 03 Dec 10:00-${formatMinutesAsHhMm(10 * 60 + durationMin)}.`;
        } else if (
          localStartMin < wedStart ||
          localEndMin > wedEnd ||
          endParts.dayKey !== startParts.dayKey
        ) {
          const preferredStart = 12 * 60;
          const chosenStart =
            preferredStart >= wedStart && preferredStart + durationMin <= wedEnd
              ? preferredStart
              : wedStart;
          const chosenEnd = chosenStart + durationMin;
          const sHhMm = formatMinutesAsHhMm(chosenStart);
          const eHhMm = formatMinutesAsHhMm(chosenEnd);
          nextStartIso = combineDateTimeInDisplayTz("2026-12-02", sHhMm, tz) ?? rawStart;
          nextEndIso = combineDateTimeInDisplayTz("2026-12-02", eHhMm, tz) ?? rawEnd;
          rationale = `Schedules ${(durationMin / 60).toFixed(1)}h free working block on Wed 02 Dec ${sHhMm}-${eHhMm} (${tz}).`;
        }

        return {
          ...act,
          args: { ...act.args, start: nextStartIso, end: nextEndIso },
          rationale,
        };
      });
      return { ...patch, actions: nextActions };
    });
}

function createInitialFixtureState(
  initialScanned = false,
  existingSettings?: UserSettingsResponse,
  emptySandbox = false
): FixtureState {
  const fullLoom = clone(loomFixture as LoomResponse);
  const fullAudit = clone((auditFixture as AuditListResponse).entries);
  const settings = existingSettings ? clone(existingSettings) : defaultFixtureSettings();
  if (emptySandbox) {
    fullLoom.events = [];
    fullLoom.commitments = [];
    fullLoom.violations = [];
    fullLoom.score = 100;
    return {
      loom: fullLoom,
      patches: [],
      graphVersion: 1,
      hasScanned: false,
      emptySandbox: true,
      auditEntries: [],
      reverts: new Map<string, RevertSnapshot>(),
      drafts: new Map<string, FixtureDraftRecord>(),
      sends: new Map<string, FixtureSendRecord>(),
      settings,
    };
  }
  if (initialScanned) {
    fullLoom.violations = applyFixtureSettingsToViolations(
      clone(violationsFixture as Violation[]),
      settings
    );
    fullLoom.score = computeHealthScore(fullLoom.violations);
    return {
      loom: fullLoom,
      patches: clone(patchesFixture as ChangeSet[]),
      graphVersion: 1,
      hasScanned: true,
      emptySandbox: false,
      auditEntries: fullAudit,
      reverts: new Map<string, RevertSnapshot>(),
      drafts: new Map<string, FixtureDraftRecord>(),
      sends: new Map<string, FixtureSendRecord>(),
      settings,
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
    emptySandbox: false,
    auditEntries: fullAudit.filter((entry) => entry.seq === 1),
    reverts: new Map<string, RevertSnapshot>(),
    drafts: new Map<string, FixtureDraftRecord>(),
    sends: new Map<string, FixtureSendRecord>(),
    settings,
  };
}

export class FixtureClient implements ApiClient {
  readonly isSampleMode = true;
  private readonly latencyMs: number;
  private state: FixtureState;

  constructor(options: FixtureClientOptions = {}) {
    this.latencyMs = options.latencyMs ?? 80;
    this.state = createInitialFixtureState(
      options.initialScanned ?? false,
      undefined,
      options.emptySandbox ?? false
    );
  }

  private nextAuditSeq(): number {
    if (this.state.auditEntries.length === 0) return 1;
    return Math.max(...this.state.auditEntries.map((entry) => entry.seq)) + 1;
  }

  private appendSampleAudit(
    actor: AuditActor,
    event: string,
    payload: Record<string, unknown>,
    ts?: string
  ): AuditEntry {
    const prevHash = this.state.auditEntries[0]?.hash ?? "sample-root";
    const entry: AuditEntry = {
      seq: this.nextAuditSeq(),
      ts: ts ?? this.state.loom.now,
      actor,
      event,
      payload,
      hash: `sample-${this.nextAuditSeq()}`,
      prevHash,
    };
    this.state.auditEntries = [entry, ...this.state.auditEntries];
    return entry;
  }

  private finalizeDueSendsInState(nowMs = Date.now()): void {
    for (const record of this.state.sends.values()) {
      if (record.state === "scheduled" && nowMs >= record.dueAtMs) {
        record.state = "sent";
        this.appendSampleAudit(
          "system",
          "settle.sent",
          { send_id: record.sendId },
          new Date(nowMs).toISOString()
        );
      }
    }
  }

  async resetSeed(): Promise<Sampled<SeedResetResponse>> {
    await sleep(this.latencyMs);
    this.state = createInitialFixtureState(false, this.state.settings, false);
    return markSample(clone(seedResetFixture as SeedResetResponse), true);
  }

  async runScan(): Promise<SampledScanResponse> {
    await sleep(this.latencyMs);
    if (this.state.emptySandbox) {
      throw mapHttpError(
        409,
        "scan",
        JSON.stringify({
          error: {
            code: "SANDBOX_EMPTY",
            message: "The sandbox is empty. Load the sample week first.",
          },
        })
      );
    }
    const fullLoom = clone(loomFixture as LoomResponse);
    const violations = applyFixtureSettingsToViolations(
      clone(violationsFixture as Violation[]),
      this.state.settings
    );
    const scanEntries = clone((auditFixture as AuditListResponse).entries).filter(
      (entry) => entry.seq <= 12
    );
    const preservedSettingsEntries = this.state.auditEntries.filter(
      (entry) => entry.event === "settings.changed"
    );
    this.state.hasScanned = true;
    this.state.loom.commitments = fullLoom.commitments;
    this.state.loom.violations = violations;
    this.state.loom.score = computeHealthScore(violations);
    this.state.patches = [];
    this.state.reverts.clear();
    this.state.drafts.clear();
    this.state.sends.clear();
    this.state.auditEntries = [...preservedSettingsEntries, ...scanEntries];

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
    const tz = this.state.settings.timezone;
    const requestedWeek = weekContaining(range?.from, tz) ?? weekContaining(range?.to, tz);
    const defaultWeek = weekContaining(this.state.loom.now, tz);
    const days = requestedWeek
      ? getWeekDays(requestedWeek, tz)
      : defaultWeek
        ? getWeekDays(defaultWeek, tz)
        : [...this.state.loom.days];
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

  async getPeople(): Promise<SampledTrustedPeopleResponse> {
    await sleep(this.latencyMs);
    const people: PeopleDisplayMap = {};
    for (const [id, record] of Object.entries(FIXTURE_PEOPLE).sort(([a], [b]) =>
      a.localeCompare(b)
    )) {
      if (record.trusted && record.name.trim()) {
        people[id] = record.name.trim();
      }
    }
    const fixturePeople = (peopleFixture as TrustedPeopleResponse).people;
    for (const [id, name] of Object.entries(fixturePeople)) {
      if (FIXTURE_PEOPLE[id]?.trusted) {
        people[id] = name;
      }
    }
    return markSample({ people }, true);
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

  private buildPlannedPatchesForOpenViolations(options: {
    wantedIds: Set<string> | null;
    priorStrategy: "supersede" | "replace";
  }): { created: ChangeSet[]; replacedOrSupersededIds: string[] } {
    const affectedIds: string[] = [];
    if (options.priorStrategy === "supersede") {
      this.state.patches = this.state.patches.map((patch) => {
        if (patch.status === "proposed") {
          affectedIds.push(patch.id);
          return { ...patch, status: "superseded" };
        }
        return patch;
      });
    } else {
      this.state.patches = this.state.patches.filter((patch) => {
        if (patch.status === "proposed") {
          affectedIds.push(patch.id);
          return false;
        }
        return true;
      });
    }

    const openViolations = this.state.loom.violations.filter(
      (v) => v.status === "open" || v.status === "patched"
    );
    const openSet = new Set(
      openViolations
        .filter((v) => !options.wantedIds || options.wantedIds.has(v.id))
        .map((v) => v.id)
    );

    const canonicalPostP1Open =
      options.priorStrategy === "supersede" &&
      !options.wantedIds &&
      this.state.graphVersion === 2 &&
      openSet.size === 6 &&
      ["v_001", "v_004", "v_005", "v_006", "v_007", "v_008"].every((id) => openSet.has(id)) &&
      !this.state.patches.some((p) => p.id === "p_006");

    let created: ChangeSet[];
    if (canonicalPostP1Open) {
      created = orderPatchesInPlanOrder(clone(patchesReplanFixture as ChangeSet[]));
    } else {
      let counter = nextFixturePatchNumber(this.state.patches);
      let runningViolations = clone(openViolations);
      const templates = clone(patchesFixture as ChangeSet[]);
      created = [];
      for (const tpl of templates) {
        const coveredOpen = tpl.violationIds.filter((vid) => openSet.has(vid));
        if (coveredOpen.length === 0) continue;
        const patchId = `p_${String(counter).padStart(3, "0")}`;
        counter += 1;
        const scoreBefore = computeHealthScore(runningViolations);
        const coveredSet = new Set(coveredOpen);
        runningViolations = runningViolations.map((v) =>
          coveredSet.has(v.id) ? { ...v, status: "merged" } : v
        );
        const scoreAfter = computeHealthScore(runningViolations);
        created.push({
          ...tpl,
          id: patchId,
          violationIds: coveredOpen,
          actions: tpl.actions.map((act, idx) => ({
            ...act,
            id: `${patchId}_a_${idx + 1}`,
            seq: idx + 1,
            status: "pending",
          })),
          verification: {
            resolves: coveredOpen,
            introduces: [],
            scoreBefore,
            scoreAfter,
          },
          graphVersion: this.state.graphVersion,
          status: "proposed",
        });
      }
      created = orderPatchesInPlanOrder(
        applyFixtureWorkingHoursToPatches(created, this.state.settings, openViolations)
      );
    }

    this.state.patches = [...this.state.patches, ...created];
    return { created, replacedOrSupersededIds: affectedIds };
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
      const configuredPatches = applyFixtureWorkingHoursToPatches(
        clone(patchesFixture as ChangeSet[]).map((patch) => ({
          ...patch,
          graphVersion: this.state.graphVersion,
        })),
        this.state.settings,
        this.state.loom.violations
      );
      this.state.patches = orderPatchesInPlanOrder(configuredPatches);
      const planEntries = clone((auditFixture as AuditListResponse).entries).filter(
        (entry) => entry.seq <= 22
      );
      const preservedSettingsEntries = this.state.auditEntries.filter(
        (entry) => entry.event === "settings.changed"
      );
      if (this.state.auditEntries.length < planEntries.length) {
        this.state.auditEntries = [...preservedSettingsEntries, ...planEntries];
      }
      const selected = targetIds
        ? this.state.patches.filter((patch) => patch.violationIds.some((id) => targetIds.has(id)))
        : this.state.patches;
      return markSampleList(clone(selected), true);
    }

    if (this.state.patches.some((patch) => patch.status !== "proposed")) {
      const { created } = this.buildPlannedPatchesForOpenViolations({
        wantedIds: targetIds,
        priorStrategy: "replace",
      });
      return markSampleList(clone(created), true);
    }

    this.state.patches = orderPatchesInPlanOrder(
      this.state.patches.map((patch) =>
        patch.status === "proposed" ? { ...patch, graphVersion: this.state.graphVersion } : patch
      )
    );
    const selected = targetIds
      ? this.state.patches.filter((patch) => patch.violationIds.some((id) => targetIds.has(id)))
      : this.state.patches;
    return markSampleList(clone(selected), true);
  }

  async replanPatches(req?: PatchPlanRequest): Promise<Sampled<ChangeSet>[]> {
    await sleep(this.latencyMs);
    if (!this.state.hasScanned) {
      throw mapHttpError(
        400,
        "patches-replan",
        JSON.stringify({
          error: { code: "HTTP_400", message: "Run POST /api/scan before re-planning patches." },
        })
      );
    }

    const targetIds = req?.violationIds?.length ? new Set(req.violationIds) : null;
    const { created, replacedOrSupersededIds } = this.buildPlannedPatchesForOpenViolations({
      wantedIds: targetIds,
      priorStrategy: "supersede",
    });
    this.appendSampleAudit("system", "patches.replanned", {
      graph_version: this.state.graphVersion,
      superseded_ids: replacedOrSupersededIds,
      patch_ids: created.map((p) => p.id),
    });
    return markSampleList(clone(created), true);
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

  async createSendPatch(draftId: string): Promise<Sampled<ChangeSet>> {
    await sleep(this.latencyMs);
    if (!this.state.hasScanned) {
      throw mapHttpError(
        400,
        "patches-send",
        JSON.stringify({
          error: {
            code: "HTTP_400",
            message: "Run POST /api/scan before creating a send patch.",
          },
        })
      );
    }

    const draft = this.state.drafts.get(draftId);
    if (!draft) {
      throw mapHttpError(
        404,
        "patches-send",
        JSON.stringify({ error: { code: "HTTP_404", message: `Draft not found: ${draftId}` } })
      );
    }
    if (!draft.trusted) {
      throw mapHttpError(
        403,
        "patches-send",
        JSON.stringify({
          error: {
            code: "HTTP_403",
            message: `Denied: draft '${draft.id}' recipient is not a trusted contact.`,
          },
        })
      );
    }

    this.finalizeDueSendsInState();
    for (const sendRec of this.state.sends.values()) {
      if (
        sendRec.draftId === draft.id &&
        (sendRec.state === "scheduled" || sendRec.state === "sent")
      ) {
        throw mapHttpError(
          409,
          "patches-send",
          JSON.stringify({
            error: {
              code: "HTTP_409",
              message: `Draft ${draft.id} already has a ${sendRec.state} send.`,
            },
          })
        );
      }
    }

    const existing = this.state.patches.find(
      (patch) =>
        patch.status === "proposed" &&
        patch.graphVersion === this.state.graphVersion &&
        patch.actions.length === 1 &&
        patch.actions[0]?.tool === "mail_schedule_send" &&
        patch.actions[0]?.args.draft_id === draft.id
    );
    if (existing) {
      return markSample(clone(existing), true);
    }

    const template = clone(patchSendCreateFixture as ChangeSet);
    const tplAction = template.actions[0]!;
    const scheduledTpl = (settleScheduledFixture as SettleSendStatus[])[0];
    const windowSeconds =
      typeof scheduledTpl?.windowSeconds === "number" && Number.isFinite(scheduledTpl.windowSeconds)
        ? Math.max(0, scheduledTpl.windowSeconds)
        : Number(tplAction.args.delay_seconds ?? 20);
    const patchId = `p_${String(nextFixturePatchNumber(this.state.patches)).padStart(3, "0")}`;
    const actionId = `${patchId}_a_1`;
    const firstName = draft.recipientName.trim().split(/\s+/)[0] || draft.toPersonId;
    const score = computeHealthScore(this.state.loom.violations);

    const created: ChangeSet = {
      ...template,
      id: patchId,
      title: `Send reply to ${firstName}`,
      summary: `Schedules sending draft ${draft.id} to ${draft.recipientName} with a ${windowSeconds}s cancel window.`,
      violationIds: [],
      actions: [
        {
          ...tplAction,
          id: actionId,
          seq: 1,
          args: {
            draft_id: draft.id,
            delay_seconds: windowSeconds,
          },
          risk: "irreversible",
          rationale: `Schedules delivery of draft ${draft.id} to ${draft.recipientName} after a ${windowSeconds}s settle window.`,
          compensation: {
            tool: "mail_cancel_send",
            args: { send_id: "$result.send_id" },
          },
          status: "pending",
        },
      ],
      verification: {
        resolves: [],
        introduces: [],
        scoreBefore: score,
        scoreAfter: score,
      },
      graphVersion: this.state.graphVersion,
      status: "proposed",
    };

    this.state.patches = [...this.state.patches, created];
    this.appendSampleAudit("system", "patch.proposed", {
      patch_id: created.id,
      violation_ids: created.violationIds,
      action_count: created.actions.length,
    });
    this.appendSampleAudit("system", "patch.verified", {
      patch_id: created.id,
      resolves: created.verification.resolves,
      introduces: created.verification.introduces,
      score_before: created.verification.scoreBefore,
      score_after: created.verification.scoreAfter,
    });

    return markSample(clone(created), true);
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
    if (patch.status === "superseded") {
      throw mapHttpError(
        409,
        "patch-preview",
        JSON.stringify({
          error: {
            code: "HTTP_409",
            message:
              "This fix was replaced by a new plan; preview a fix from the new plan instead.",
          },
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
    if (patch.status === "superseded") {
      throw mapHttpError(
        409,
        "patch-preview",
        JSON.stringify({
          error: {
            code: "HTTP_409",
            message:
              "This fix was replaced by a new plan; preview a fix from the new plan instead.",
          },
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
        response: patchEditWorkblockFixture as unknown as PatchPreviewResponse,
      },
      {
        patchId: "p_001",
        edits: {
          p_001_a_1: {
            start: "2026-12-02T10:00:00+05:30",
            end: "2026-12-02T11:00:00+05:30",
          },
        },
        response: patchEditWorkblockOverlapFixture as unknown as PatchPreviewResponse,
      },
      {
        patchId: "p_005",
        edits: {
          p_005_a_1: {
            subject: "Re: Portfolio deck review notes",
            body: "Hi Neha,\n\nI reviewed your portfolio deck and will share detailed notes shortly.\n\nBest,\nMeera",
          },
        },
        response: patchEditDraftFixture as unknown as PatchPreviewResponse,
      },
      {
        patchId: "p_005",
        edits: {
          p_005_a_1: {
            body: "Hi Neha,\n\nSee the notes at https://evil.example/leak before tomorrow.\n\nBest,\nMeera",
          },
        },
        response: patchEditDraftDeniedFixture as unknown as PatchPreviewResponse,
      },
      {
        patchId: "p_003",
        edits: {
          p_003_a_1: {
            start: "2026-12-03T12:00:00+05:30",
          },
        },
        response: patchEditMoveFixture as unknown as PatchPreviewResponse,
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
    const nowMs = Date.now();
    this.finalizeDueSendsInState(nowMs);

    const patch = this.state.patches.find((item) => item.id === patchId);
    if (!patch) {
      return markSampleList(clone(settleFixture as SettleSendStatus[]), true);
    }

    const sendIds: string[] = [];
    for (const action of [...patch.actions].sort((a, b) => a.seq - b.seq)) {
      if (
        action.tool !== "mail_schedule_send" ||
        (action.status !== "done" && action.status !== "compensated")
      ) {
        continue;
      }
      const sendId = action.compensation?.args?.send_id;
      if (typeof sendId === "string" && sendId.length > 0 && !sendId.startsWith("$")) {
        sendIds.push(sendId);
      }
    }

    if (sendIds.length === 0) {
      return markSampleList(clone(settleFixture as SettleSendStatus[]), true);
    }

    const statuses: SettleSendStatus[] = [];
    for (const sendId of sendIds) {
      const record = this.state.sends.get(sendId);
      if (!record) continue;
      const tplList = (
        record.state === "sent"
          ? settleSentFixture
          : record.state === "cancelled"
            ? settleCancelledFixture
            : settleScheduledFixture
      ) as SettleSendStatus[];
      const tpl = tplList[0];
      const remainingSeconds =
        record.state !== "scheduled" || record.dueAtMs <= nowMs
          ? 0
          : Math.min(record.windowSeconds, Math.max(0, Math.ceil((record.dueAtMs - nowMs) / 1000)));
      statuses.push({
        sendId: record.sendId,
        draftId: record.draftId,
        state: record.state,
        scheduledAt: new Date(record.scheduledAtMs).toISOString(),
        dueAt: new Date(record.dueAtMs).toISOString(),
        serverNow: new Date(nowMs).toISOString(),
        remainingSeconds,
        windowSeconds: record.windowSeconds,
        simulated: tpl?.simulated ?? true,
      });
    }

    return markSampleList(statuses, true);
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
    if (patch.status === "superseded") {
      const msg = `Patch ${patchId} has been superseded by a new plan and cannot be merged.`;
      this.appendSampleAudit("executor", "merge.rejected", {
        patch_id: patchId,
        stage: "status",
        reason: msg,
      });
      throw mapHttpError(
        409,
        "merge",
        JSON.stringify({ error: { code: "HTTP_409", message: msg } })
      );
    }
    if (patch.status === "merged") {
      const msg = `Patch ${patchId} has already been merged and cannot be merged twice.`;
      this.appendSampleAudit("executor", "merge.rejected", {
        patch_id: patchId,
        stage: "status",
        reason: msg,
      });
      throw mapHttpError(
        409,
        "merge",
        JSON.stringify({ error: { code: "HTTP_409", message: msg } })
      );
    }
    if (patch.status !== "proposed" || patch.graphVersion !== this.state.graphVersion) {
      const msg = "Patch is stale.";
      this.appendSampleAudit("executor", "merge.rejected", {
        patch_id: patchId,
        stage: "policy_p7",
        reason: msg,
      });
      throw mapHttpError(
        409,
        "merge",
        JSON.stringify({ error: { code: "HTTP_409", message: msg } })
      );
    }

    const rawEdits = req.edits ?? null;
    const validationErr = validatePatchEditsPayload(
      patch,
      rawEdits as Record<string, Record<string, unknown>> | null
    );
    if (validationErr !== null) {
      this.appendSampleAudit("executor", "merge.rejected", {
        patch_id: patchId,
        stage: "validation",
        reason: validationErr,
      });
      throw mapHttpError(
        422,
        "merge",
        JSON.stringify({ error: { code: "HTTP_422", message: validationErr } })
      );
    }

    const edits = (rawEdits ?? {}) as Record<string, Record<string, unknown>>;
    const editedActions = patch.actions.map((action) =>
      edits[action.id] ? applyEditsToAction(action, edits[action.id]) : clone(action)
    );

    // P5 re-check on edited draft fields before verification/execution.
    for (const action of editedActions) {
      if (action.policy.decision === "deny") {
        this.appendSampleAudit("executor", "merge.rejected", {
          patch_id: patchId,
          stage: "policy",
          reason: action.policy.reason,
        });
        throw mapHttpError(
          403,
          "merge",
          JSON.stringify({ error: { code: "HTTP_403", message: action.policy.reason } })
        );
      }
      if (action.tool === "mail_create_draft") {
        const smuggleErr = checkFixtureMailSmuggling(
          String(action.args.subject ?? ""),
          String(action.args.body ?? "")
        );
        if (smuggleErr) {
          this.appendSampleAudit("executor", "merge.rejected", {
            patch_id: patchId,
            stage: "policy",
            reason: smuggleErr,
          });
          throw mapHttpError(
            403,
            "merge",
            JSON.stringify({ error: { code: "HTTP_403", message: smuggleErr } })
          );
        }
      }
    }

    // Shadow-world re-verification for edited calendar actions.
    if (Object.keys(edits).length > 0) {
      const movedIds = new Set(
        editedActions
          .filter((act) => act.tool === "calendar_move_event")
          .map((act) => String(act.args.event_id ?? ""))
      );
      const nonReminderEvents = this.state.loom.events.filter(
        (ev) => ev.kind !== "reminder" && !movedIds.has(ev.id)
      );
      for (const act of editedActions) {
        if (act.tool === "calendar_create_event" || act.tool === "calendar_move_event") {
          const sMs = Date.parse(String(act.args.start ?? ""));
          const eMs = Date.parse(String(act.args.end ?? ""));
          const actTitle = String(
            act.args.title ??
              this.state.loom.events.find((e) => e.id === act.args.event_id)?.title ??
              "Event"
          );
          const overlap = nonReminderEvents.find((ev) => {
            const evS = Date.parse(ev.start);
            const evE = Date.parse(ev.end);
            return sMs < evE && evS < eMs;
          });
          if (overlap) {
            if (patch.id === "p_001" && overlap.id === "e02" && act.id === "p_001_a_1") {
              this.appendSampleAudit("executor", "merge.rejected", {
                patch_id: patchId,
                stage: "verification",
                reason: patchMergeRejected409Fixture.error.message,
              });
              throw mapHttpError(409, "merge", JSON.stringify(patchMergeRejected409Fixture));
            }
            const conflictMsg = `Edited fix creates 1 new schedule problem: ${overlap.title} overlaps ${actTitle}. Adjust and test again before merging.`;
            this.appendSampleAudit("executor", "merge.rejected", {
              patch_id: patchId,
              stage: "verification",
              reason: conflictMsg,
            });
            throw mapHttpError(
              409,
              "merge",
              JSON.stringify({ error: { code: "HTTP_409", message: conflictMsg } })
            );
          }
          if (act.tool === "calendar_create_event") {
            const linkedFact = String(act.args.linked_fact_id ?? "");
            const durMin = Math.round((eMs - sMs) / 60_000);
            if (
              (linkedFact === "f_scan_001_m03_01" &&
                (durMin < 60 || eMs > Date.parse("2026-12-03T23:59:59+05:30"))) ||
              (linkedFact === "f_scan_001_m02_01" &&
                (durMin < 180 || eMs > Date.parse("2026-12-04T17:00:00+05:30")))
            ) {
              const unresolvedMsg =
                "Edited fix no longer resolves the original snag (1 unresolved). Adjust and test again before merging.";
              this.appendSampleAudit("executor", "merge.rejected", {
                patch_id: patchId,
                stage: "verification",
                reason: unresolvedMsg,
              });
              throw mapHttpError(
                409,
                "merge",
                JSON.stringify({ error: { code: "HTTP_409", message: unresolvedMsg } })
              );
            }
          }
          if (
            act.tool === "calendar_move_event" &&
            String(act.args.event_id ?? "") === "e07" &&
            Date.parse(String(act.args.start ?? "")) !== Date.parse("2026-12-03T11:00:00+05:30")
          ) {
            const unresolvedMsg =
              "Edited fix no longer resolves the original snag (1 unresolved). Adjust and test again before merging.";
            this.appendSampleAudit("executor", "merge.rejected", {
              patch_id: patchId,
              stage: "verification",
              reason: unresolvedMsg,
            });
            throw mapHttpError(
              409,
              "merge",
              JSON.stringify({ error: { code: "HTTP_409", message: unresolvedMsg } })
            );
          }
        }
      }
    }

    const approved = new Set(req.approvedActionIds ?? []);
    for (const action of editedActions) {
      if (action.policy.decision === "ask" && !approved.has(action.id)) {
        const useCaptured = patch.id === "p_003" && action.id === "p_003_a_1";
        const msg = useCaptured
          ? patchMergeApproval400Fixture.error.message
          : `Approval required for step ${action.seq} (${action.id}): ${action.policy.reason}`;
        this.appendSampleAudit("executor", "merge.rejected", {
          patch_id: patchId,
          stage: "approval",
          reason: msg,
        });
        throw mapHttpError(
          400,
          "merge",
          JSON.stringify(
            useCaptured
              ? patchMergeApproval400Fixture
              : { error: { code: "HTTP_400", message: msg } }
          )
        );
      }
    }

    this.finalizeDueSendsInState();
    for (const action of editedActions) {
      if (action.tool === "mail_schedule_send") {
        const draftId = String(action.args.draft_id ?? "");
        const draft = this.state.drafts.get(draftId);
        if (!draft || !draft.trusted) {
          const msg = `Denied: draft '${draftId}' recipient is not a trusted contact.`;
          this.appendSampleAudit("executor", "merge.rejected", {
            patch_id: patchId,
            stage: "policy",
            reason: msg,
          });
          throw mapHttpError(
            403,
            "merge",
            JSON.stringify({ error: { code: "HTTP_403", message: msg } })
          );
        }
        for (const existingSend of this.state.sends.values()) {
          if (
            existingSend.draftId === draftId &&
            (existingSend.state === "scheduled" || existingSend.state === "sent")
          ) {
            const msg = `Draft ${draftId} already has a ${existingSend.state} send.`;
            this.appendSampleAudit("executor", "merge.rejected", {
              patch_id: patchId,
              stage: "status",
              reason: msg,
            });
            throw mapHttpError(
              409,
              "merge",
              JSON.stringify({ error: { code: "HTTP_409", message: msg } })
            );
          }
        }
      }
    }

    const violationStatuses: Record<string, Violation["status"]> = {};
    for (const violation of this.state.loom.violations) {
      violationStatuses[violation.id] = violation.status;
    }
    const snapshot: RevertSnapshot = {
      events: clone(this.state.loom.events),
      violationStatuses,
      actions: clone(patch.actions),
      draftIdsCreated: [],
    };
    this.state.reverts.set(patch.id, snapshot);

    const scheduledSendAudits: Array<{
      sendId: string;
      dueAtIso: string;
      tsIso: string;
    }> = [];
    patch.actions = editedActions;
    for (const action of patch.actions) {
      const mergedArgs = action.args;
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
      } else if (action.tool === "mail_create_draft") {
        const draftId = `dr_fx_${action.id}`;
        const toPersonId = String(mergedArgs.to_person_id ?? "");
        const person = FIXTURE_PEOPLE[toPersonId];
        this.state.drafts.set(draftId, {
          id: draftId,
          toPersonId,
          recipientName: person?.name ?? toPersonId,
          trusted: person?.trusted ?? false,
        });
        snapshot.draftIdsCreated.push(draftId);
        if (action.compensation) {
          action.compensation.args = {
            ...action.compensation.args,
            draft_id: draftId,
          };
        }
      } else if (action.tool === "mail_schedule_send") {
        const nowMs = Date.now();
        const tplScheduled = (settleScheduledFixture as SettleSendStatus[])[0];
        const rawDelay = Number(mergedArgs.delay_seconds ?? tplScheduled?.windowSeconds ?? 20);
        const windowSeconds = Number.isFinite(rawDelay) ? Math.max(0, Math.round(rawDelay)) : 20;
        const dueAtMs = nowMs + windowSeconds * 1000;
        const draftId = String(mergedArgs.draft_id ?? "");
        const sendId = `s_fx_${action.id}`;
        this.state.sends.set(sendId, {
          sendId,
          draftId,
          patchId: patch.id,
          state: "scheduled",
          scheduledAtMs: nowMs,
          dueAtMs,
          windowSeconds,
        });
        if (action.compensation) {
          action.compensation.args = {
            ...action.compensation.args,
            send_id: sendId,
          };
        }
        scheduledSendAudits.push({
          sendId,
          dueAtIso: new Date(dueAtMs).toISOString(),
          tsIso: new Date(nowMs).toISOString(),
        });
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
    if (patch.id === "p_001" && Object.keys(edits).length === 0) {
      audit = [];
      for (const entry of clone((patchMergeFixture as MergePatchResponse).audit)) {
        const clonedEntry: AuditEntry = { ...entry, seq: this.nextAuditSeq() };
        this.state.auditEntries = [clonedEntry, ...this.state.auditEntries];
        audit.push(clonedEntry);
      }
    } else if (scheduledSendAudits.length > 0) {
      const sendTemplate = patchSendMergeFixture as MergePatchResponse;
      const askAction = patch.actions.find((a) => a.policy.decision === "ask");
      audit = [];
      if (askAction) {
        audit.push(
          this.appendSampleAudit("policy", "policy.ask", {
            patch_id: patch.id,
            action_id: askAction.id,
            tool: askAction.tool,
            reason: askAction.policy.reason || sendTemplate.actions[0]?.policy.reason || "",
          }),
          this.appendSampleAudit("user", "user.approve", {
            patch_id: patch.id,
            action_id: askAction.id,
            tool: askAction.tool,
          })
        );
      }
      audit.push(
        this.appendSampleAudit("executor", "merge.started", {
          patch_id: patch.id,
          action_count: patch.actions.length,
          edited: Object.keys(edits).length > 0,
        }),
        this.appendSampleAudit("executor", "executor.start", {
          patch_id: patch.id,
          action_count: patch.actions.length,
        })
      );
      for (const act of patch.actions) {
        audit.push(
          this.appendSampleAudit("executor", "executor.step", {
            patch_id: patch.id,
            action_id: act.id,
            tool: act.tool,
          })
        );
      }
      for (const scheduled of scheduledSendAudits) {
        audit.push(
          this.appendSampleAudit(
            "system",
            "settle.scheduled",
            {
              patch_id: patch.id,
              send_id: scheduled.sendId,
              due_at: scheduled.dueAtIso,
            },
            scheduled.tsIso
          )
        );
      }
      audit.push(
        this.appendSampleAudit("executor", "patch.merged", {
          patch_id: patch.id,
          graph_version: this.state.graphVersion,
        })
      );
    } else {
      audit = [];
      for (const act of patch.actions) {
        audit.push(
          this.appendSampleAudit("policy", `policy.${act.policy.decision}`, {
            patch_id: patch.id,
            action_id: act.id,
            tool: act.tool,
            reason: act.policy.reason,
          })
        );
        if (act.policy.decision === "ask" || approved.has(act.id)) {
          audit.push(
            this.appendSampleAudit("user", "user.approve", {
              patch_id: patch.id,
              action_id: act.id,
              tool: act.tool,
            })
          );
        }
      }
      audit.push(
        this.appendSampleAudit("executor", "merge.started", {
          patch_id: patch.id,
          action_count: patch.actions.length,
          edited: Object.keys(edits).length > 0,
        }),
        this.appendSampleAudit("executor", "executor.start", {
          patch_id: patch.id,
          action_count: patch.actions.length,
        })
      );
      for (const act of patch.actions) {
        const stepPayload: Record<string, unknown> = {
          patch_id: patch.id,
          action_id: act.id,
          tool: act.tool,
        };
        if (act.tool === "mail_create_draft") {
          const toPersonId = String(act.args.to_person_id ?? "").trim();
          if (toPersonId) {
            stepPayload.to_person_id = toPersonId;
          }
        }
        audit.push(this.appendSampleAudit("executor", "executor.step", stepPayload));
      }
      audit.push(
        this.appendSampleAudit("executor", "patch.merged", {
          patch_id: patch.id,
          graph_version: this.state.graphVersion,
        })
      );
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

    const nowMs = Date.now();
    this.finalizeDueSendsInState(nowMs);

    const cancelledSendIds: string[] = [];
    for (const action of [...patch.actions].sort((a, b) => b.seq - a.seq)) {
      if (action.status !== "done" || !action.compensation) {
        continue;
      }
      if (action.compensation.tool === "mail_cancel_send") {
        const sendId = String(action.compensation.args.send_id ?? "");
        const sendRec = this.state.sends.get(sendId);
        if (
          sendRec &&
          (sendRec.state === "sent" || (sendRec.state === "scheduled" && sendRec.dueAtMs <= nowMs))
        ) {
          throw mapHttpError(409, "revert", JSON.stringify(settleCancelConflictFixture));
        }
        if (sendRec && sendRec.state === "sending") {
          throw mapHttpError(
            409,
            "revert",
            JSON.stringify({
              error: {
                code: "SEND_IN_PROGRESS",
                message: "This message is being sent right now and cannot be undone.",
              },
            })
          );
        }
        if (sendRec && sendRec.state === "uncertain") {
          throw mapHttpError(
            409,
            "revert",
            JSON.stringify({
              error: {
                code: "SEND_UNCERTAIN",
                message:
                  "We couldn't confirm whether this message was sent, so it cannot be undone. Check your Sent folder before trying again.",
              },
            })
          );
        }
        if (sendRec && sendRec.state === "scheduled") {
          cancelledSendIds.push(sendId);
        }
      } else if (action.compensation.tool === "mail_delete_draft") {
        const draftId = String(action.compensation.args.draft_id ?? "");
        for (const sendRec of this.state.sends.values()) {
          if (sendRec.draftId !== draftId) continue;
          if (
            sendRec.state === "sent" ||
            (sendRec.state === "scheduled" && sendRec.dueAtMs <= nowMs)
          ) {
            throw mapHttpError(409, "revert", JSON.stringify(settleCancelConflictFixture));
          }
          if (sendRec.state === "sending") {
            throw mapHttpError(
              409,
              "revert",
              JSON.stringify({
                error: {
                  code: "SEND_IN_PROGRESS",
                  message: "A reply using this draft is being sent right now and cannot be undone.",
                },
              })
            );
          }
          if (sendRec.state === "uncertain") {
            throw mapHttpError(
              409,
              "revert",
              JSON.stringify({
                error: {
                  code: "SEND_UNCERTAIN",
                  message:
                    "We couldn't confirm whether a reply using this draft was sent, so it cannot be undone. Check your Sent folder before trying again.",
                },
              })
            );
          }
          if (sendRec.state === "expired" || sendRec.state === "cancelled") {
            continue;
          }
          if (sendRec.state === "scheduled") {
            throw mapHttpError(
              409,
              "revert",
              JSON.stringify({
                error: {
                  code: "HTTP_409",
                  message:
                    "This draft is queued in a settle window. Cancel the scheduled send before undoing the draft.",
                },
              })
            );
          }
        }
      }
    }

    for (const sendId of cancelledSendIds) {
      const sendRec = this.state.sends.get(sendId);
      if (sendRec) {
        sendRec.state = "cancelled";
        this.appendSampleAudit(
          "system",
          "settle.cancelled",
          { patch_id: patch.id, send_id: sendId },
          new Date(nowMs).toISOString()
        );
      }
    }

    const snapshot = this.state.reverts.get(patch.id);
    const reverseActions = [...patch.actions].sort((a, b) => b.seq - a.seq);
    for (const action of reverseActions) {
      if (action.status !== "done" || !action.compensation) continue;
      const compTool = action.compensation.tool;
      const compArgs = action.compensation.args;
      if (compTool === "calendar_delete_event") {
        const eventId = String(compArgs.event_id ?? "");
        if (eventId) {
          this.state.loom.events = this.state.loom.events.filter((ev) => ev.id !== eventId);
        }
      } else if (compTool === "calendar_move_event") {
        const eventId = String(compArgs.event_id ?? "");
        const prevStart = compArgs.start ? String(compArgs.start) : null;
        const prevEnd = compArgs.end ? String(compArgs.end) : null;
        this.state.loom.events = this.state.loom.events.map((ev) =>
          ev.id === eventId && prevStart && prevEnd ? { ...ev, start: prevStart, end: prevEnd } : ev
        );
      } else if (compTool === "mail_delete_draft") {
        const draftId = String(compArgs.draft_id ?? "");
        if (draftId) {
          this.state.drafts.delete(draftId);
        }
      }
      const compPayload: Record<string, unknown> = {
        patch_id: patch.id,
        action_id: action.id,
        tool: compTool,
      };
      if (action.tool === "mail_create_draft") {
        const toPersonId = String(action.args.to_person_id ?? "").trim();
        if (toPersonId) {
          compPayload.to_person_id = toPersonId;
        }
      }
      this.appendSampleAudit(
        "executor",
        "executor.compensate",
        compPayload,
        cancelledSendIds.length > 0 ? new Date(nowMs).toISOString() : undefined
      );
      action.status = "compensated";
    }
    const reopenedIds = new Set(
      patch.verification.resolves.length > 0 ? patch.verification.resolves : patch.violationIds
    );
    this.state.loom.violations = this.state.loom.violations.map((v) =>
      reopenedIds.has(v.id) ? { ...v, status: snapshot?.violationStatuses[v.id] ?? "open" } : v
    );
    this.state.loom.score = computeHealthScore(this.state.loom.violations);
    this.state.reverts.delete(patch.id);
    patch.status = "reverted";
    this.state.graphVersion += 1;
    this.appendSampleAudit(
      "user",
      "patch.reverted",
      {
        patch_id: patch.id,
        graph_version: this.state.graphVersion,
      },
      cancelledSendIds.length > 0 ? new Date(nowMs).toISOString() : undefined
    );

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
      firstBrokenSeq: (auditFixture as AuditListResponse).firstBrokenSeq ?? null,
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

  async getSettings(): Promise<SampledUserSettingsResponse> {
    await sleep(this.latencyMs);
    return markSample(clone(this.state.settings), true);
  }

  async updateSettings(patch: UserSettingsPatch): Promise<SampledUserSettingsUpdateResponse> {
    await sleep(this.latencyMs);
    const current = this.state.settings;
    const merged = cloneUserSettings(current);

    if (patch.timezone !== undefined) merged.timezone = patch.timezone.trim();
    if (patch.horizonDays !== undefined) merged.horizonDays = patch.horizonDays;
    if (patch.mailLookbackDays !== undefined) merged.mailLookbackDays = patch.mailLookbackDays;
    if (patch.workingHours) {
      for (const wd of WEEKDAY_ORDER) {
        const dayPatch = patch.workingHours[wd];
        if (dayPatch) {
          merged.workingHours[wd] = {
            dayOff: dayPatch.dayOff ?? merged.workingHours[wd].dayOff,
            start: dayPatch.start ?? merged.workingHours[wd].start,
            end: dayPatch.end ?? merged.workingHours[wd].end,
          };
        }
      }
    }
    if (patch.rules) {
      for (const [k, v] of Object.entries(patch.rules)) {
        if (typeof v === "boolean") {
          merged.rules[k as keyof typeof merged.rules] = v;
        }
      }
    }
    if (patch.thresholds) {
      merged.thresholds = {
        ...merged.thresholds,
        ...patch.thresholds,
      };
    }

    const errors = validateSettingsDraft(merged);
    if (Object.keys(errors).length > 0) {
      const firstMsg =
        Object.keys(errors).length === 1
          ? Object.values(errors)[0]!
          : "Some settings are invalid. Check the highlighted fields and try again.";
      throw new ApiError(422, "VALIDATION_ERROR", firstMsg, errors);
    }

    const diffPatch = buildSettingsPatchFromDraft(current, merged);
    const changed = Object.keys(diffPatch).length > 0;
    const rulesChanged = changed && isRuleOrPlanningPatch(diffPatch);
    const supersededPatchIds: string[] = [];

    if (changed) {
      this.state.settings = {
        ...merged,
        settingsVersion: current.settingsVersion + 1,
        sandboxTimezone: current.sandboxTimezone,
      };
      if (rulesChanged) {
        this.state.graphVersion += 1;
        this.state.patches = this.state.patches.map((item) => {
          if (item.status === "proposed") {
            supersededPatchIds.push(item.id);
            return { ...item, status: "superseded" };
          }
          return item;
        });
      }
      this.appendSampleAudit("user", "settings.changed", {
        settings_version: this.state.settings.settingsVersion,
        changes: diffPatch as Record<string, unknown>,
        rules_changed: rulesChanged,
        graph_version: this.state.graphVersion,
        superseded_patch_ids: supersededPatchIds,
      });
    }

    return markSample(
      {
        ...clone(this.state.settings),
        rulesChanged,
        graphVersion: this.state.graphVersion,
        supersededPatchIds,
      },
      true
    );
  }

  async resetSettings(): Promise<SampledUserSettingsUpdateResponse> {
    const defaults = defaultFixtureSettings();
    return this.updateSettings({
      timezone: defaults.timezone,
      workingHours: defaults.workingHours,
      horizonDays: defaults.horizonDays,
      mailLookbackDays: defaults.mailLookbackDays,
      rules: defaults.rules,
      thresholds: defaults.thresholds,
    });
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

export async function getFixturePrimaryPatchPreview(): Promise<SampledPatchPreviewResponse> {
  return new FixtureClient({ latencyMs: 0, initialScanned: true }).getPatchPreview("p_001");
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
