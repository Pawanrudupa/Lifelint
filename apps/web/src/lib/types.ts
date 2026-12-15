import type {
  AuditEntry,
  AuditListResponse,
  DevAttackResponse,
  EvalSummary,
  LoomResponse,
  MergePatchResponse,
  PatchPreviewResponse,
  PreviewWorldState,
  ScanResponse,
  TrustedPeopleResponse,
  UserSettingsResponse,
  UserSettingsUpdateResponse,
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

export type SampledMergePatchResponse = Omit<MergePatchResponse, "audit"> & {
  audit: Sampled<AuditEntry>[];
  isSample: boolean;
};

export type SampledDevAttackResponse = Omit<DevAttackResponse, "audit"> & {
  audit: Sampled<AuditEntry>;
  isSample: boolean;
};

export type SampledAuditListResponse = Omit<AuditListResponse, "entries"> & {
  entries: Sampled<AuditEntry>[];
  isSample: boolean;
};

export type SampledPreviewWorldState = Omit<PreviewWorldState, "violations"> & {
  violations: Sampled<Violation>[];
};

export type SampledPatchPreviewResponse = Omit<PatchPreviewResponse, "before" | "after"> & {
  before: SampledPreviewWorldState;
  after: SampledPreviewWorldState;
  isSample: boolean;
};

export type SampledEvalSummary = Sampled<EvalSummary>;
export type SampledTrustedPeopleResponse = Sampled<TrustedPeopleResponse>;
export type SampledUserSettingsResponse = Sampled<UserSettingsResponse>;
export type SampledUserSettingsUpdateResponse = Sampled<UserSettingsUpdateResponse>;

export function markSample<T extends object>(value: T, isSample: boolean): Sampled<T> {
  return { ...value, isSample };
}

export function markSampleList<T extends object>(
  items: readonly T[],
  isSample: boolean
): Sampled<T>[] {
  return items.map((item) => ({ ...item, isSample }));
}
