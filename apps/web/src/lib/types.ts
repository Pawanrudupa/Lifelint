import type {
  AuditEntry,
  AuditListResponse,
  EvalSummary,
  LoomResponse,
  ScanResponse,
  Violation,
} from "@contracts/types";

export type Sampled<T> = T & { isSample: boolean };

export type SampledLoomResponse = Omit<LoomResponse, "violations"> & {
  violations: Sampled<Violation>[];
  isSample: boolean;
};

export type SampledScanResponse = Omit<ScanResponse, "violations"> & {
  violations: Sampled<Violation>[];
  isSample: boolean;
};

export type SampledAuditListResponse = Omit<AuditListResponse, "entries"> & {
  entries: Sampled<AuditEntry>[];
  isSample: boolean;
};

export type SampledEvalSummary = Sampled<EvalSummary>;

export function markSample<T extends object>(value: T, isSample: boolean): Sampled<T> {
  return { ...value, isSample };
}

export function markSampleList<T extends object>(
  items: readonly T[],
  isSample: boolean
): Sampled<T>[] {
  return items.map((item) => ({ ...item, isSample }));
}
