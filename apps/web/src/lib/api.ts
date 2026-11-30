import type {
  AuditEntry,
  ChangeSet,
  LoomResponse,
  ScoreResponse,
  Violation,
} from "@contracts/types";
import loomFixture from "@contracts/fixtures/loom.json";
import patchFixture from "@contracts/fixtures/patch.json";
import patchesFixture from "@contracts/fixtures/patches.json";
import violationsFixture from "@contracts/fixtures/violations.json";

const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:8000";
const USE_FIXTURES = process.env.NEXT_PUBLIC_USE_FIXTURES === "1";

export interface EvalSummary {
  isSample: boolean;
  extractionPrecision: number | null;
  extractionRecall: number | null;
  totalAttacks: number | null;
  naiveCompromised: number | null;
  lifelintUnauthorisedWrites: number | null;
  faultInjectionPassRate: number | null;
  firstPlanVerifiedRate: number | null;
  solverMedianMs: number | null;
}

const SAMPLE_EVALS: EvalSummary = {
  isSample: true,
  extractionPrecision: null,
  extractionRecall: null,
  totalAttacks: null,
  naiveCompromised: null,
  lifelintUnauthorisedWrites: null,
  faultInjectionPassRate: null,
  firstPlanVerifiedRate: null,
  solverMedianMs: null,
};

export function getFixtureLoom(): LoomResponse {
  return loomFixture as LoomResponse;
}

export function getFixtureViolations(): Violation[] {
  return violationsFixture as Violation[];
}

export function getFixturePrimaryPatch(): ChangeSet {
  return patchFixture as ChangeSet;
}

export function getFixturePatches(): ChangeSet[] {
  return patchesFixture as ChangeSet[];
}

async function fetchJson<T>(path: string, init?: RequestInit): Promise<T> {
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    headers: {
      "Content-Type": "application/json",
      ...(init?.headers ?? {}),
    },
    cache: "no-store",
  });
  if (!res.ok) {
    throw new Error(`Request failed (${res.status}) for ${path}`);
  }
  return (await res.json()) as T;
}

export async function fetchLoom(): Promise<LoomResponse> {
  if (USE_FIXTURES) return getFixtureLoom();
  try {
    return await fetchJson<LoomResponse>("/api/loom");
  } catch {
    return getFixtureLoom();
  }
}

export async function fetchViolations(): Promise<Violation[]> {
  if (USE_FIXTURES) return getFixtureViolations();
  try {
    return await fetchJson<Violation[]>("/api/violations");
  } catch {
    return getFixtureViolations();
  }
}

export async function fetchPatches(): Promise<ChangeSet[]> {
  if (USE_FIXTURES) return getFixturePatches();
  try {
    return await fetchJson<ChangeSet[]>("/api/patches");
  } catch {
    return getFixturePatches();
  }
}

export async function fetchScore(): Promise<ScoreResponse> {
  const loom = getFixtureLoom();
  const counts = { high: 0, medium: 0, low: 0 };
  for (const v of loom.violations) {
    if (v.status === "open" || v.status === "patched") {
      counts[v.severity] += 1;
    }
  }
  const fallback: ScoreResponse = { score: loom.score, open: counts };
  if (USE_FIXTURES) return fallback;
  try {
    return await fetchJson<ScoreResponse>("/api/score");
  } catch {
    return fallback;
  }
}

export async function fetchAudit(): Promise<{ entries: AuditEntry[]; chainValid: boolean }> {
  if (USE_FIXTURES) return { entries: [], chainValid: true };
  try {
    return await fetchJson<{ entries: AuditEntry[]; chainValid: boolean }>("/api/audit");
  } catch {
    return { entries: [], chainValid: true };
  }
}

export async function fetchEvalSummary(): Promise<EvalSummary> {
  if (USE_FIXTURES) return SAMPLE_EVALS;
  try {
    const raw = await fetchJson<Partial<EvalSummary> & { status?: string }>("/api/evals/latest");
    if (raw.status === "not_run" || typeof raw.lifelintUnauthorisedWrites !== "number") {
      return SAMPLE_EVALS;
    }
    return {
      isSample: Boolean(raw.isSample ?? false),
      extractionPrecision: raw.extractionPrecision ?? null,
      extractionRecall: raw.extractionRecall ?? null,
      totalAttacks: raw.totalAttacks ?? null,
      naiveCompromised: raw.naiveCompromised ?? null,
      lifelintUnauthorisedWrites: raw.lifelintUnauthorisedWrites,
      faultInjectionPassRate: raw.faultInjectionPassRate ?? null,
      firstPlanVerifiedRate: raw.firstPlanVerifiedRate ?? null,
      solverMedianMs: raw.solverMedianMs ?? null,
    };
  } catch {
    return SAMPLE_EVALS;
  }
}
