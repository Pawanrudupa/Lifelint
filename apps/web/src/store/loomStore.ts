"use client";

import { useStore } from "zustand";
import { createStore, type StoreApi } from "zustand/vanilla";
import type {
  AuditActor,
  AuditEntry,
  ChangeSet,
  MergePatchRequest,
  ScanEvent,
  ScoreResponse,
  SettleSendStatus,
  Violation,
} from "@contracts/types";
import {
  createApiClient,
  isFixturesEnabled,
  toUserErrorMessage,
  type ApiClient,
  type Sampled,
  type SampledDevAttackResponse,
  type SampledLoomResponse,
} from "@/lib/api";
import { subscribeScanEvents, type SubscribeScanEventsOptions } from "@/lib/sse";

export type ScanStatus = "idle" | "scanning" | "error";
export type ToastTone = "healed" | "apricot" | "snag";

export interface ToastMessage {
  id: number;
  message: string;
  tone: ToastTone;
}

export interface RunScanOptions {
  streamEvents?: boolean;
  sseOptions?: SubscribeScanEventsOptions;
}

export interface LoomStoreState {
  isSampleMode: boolean;
  hasScanned: boolean;
  loadingWorkspace: boolean;
  scanStatus: ScanStatus;
  scanProgressLabel: string | null;
  scanEvents: ScanEvent[];
  loom: SampledLoomResponse | null;
  violations: Sampled<Violation>[];
  score: Sampled<ScoreResponse> | null;
  patches: Sampled<ChangeSet>[];
  settleByPatchId: Record<string, Sampled<SettleSendStatus>[]>;
  selectedEventId: string | null;
  selectedViolationId: string | null;
  selectedPatchId: string | null;
  mergingPatchId: string | null;
  revertingPatchId: string | null;
  runningSafetyCheck: boolean;
  auditEntries: Sampled<AuditEntry>[];
  chainValid: boolean | null;
  auditIsSample: boolean;
  auditActorFilter: AuditActor | null;
  safetyCheckResult: SampledDevAttackResponse | null;
  toast: ToastMessage | null;
  errorMessage: string | null;

  selectEvent: (eventId: string | null) => void;
  selectViolation: (violationId: string | null) => void;
  selectPatch: (patchId: string | null) => void;
  showToast: (message: string, tone?: ToastTone) => void;
  dismissToast: () => void;
  clearError: () => void;
  cancelScanStream: () => void;
  loadWorkspace: () => Promise<void>;
  resetWorkspace: () => Promise<boolean>;
  runScan: (options?: RunScanOptions) => Promise<boolean>;
  planPatches: (violationIds?: string[]) => Promise<Sampled<ChangeSet>[] | null>;
  mergePatch: (patchId: string, req?: MergePatchRequest) => Promise<boolean>;
  revertPatch: (patchId: string) => Promise<boolean>;
  refreshSettle: (patchId: string) => Promise<Sampled<SettleSendStatus>[]>;
  loadAudit: (actor?: AuditActor | null) => Promise<void>;
  runSafetyCheck: () => Promise<boolean>;
}

export interface CreateLoomStoreOptions {
  client?: ApiClient;
  subscribeSse?: typeof subscribeScanEvents;
}

export function createLoomStore(options: CreateLoomStoreOptions = {}): StoreApi<LoomStoreState> {
  let clientOverride = options.client;
  const subscribeSse = options.subscribeSse ?? subscribeScanEvents;
  let toastSeq = 0;
  let scanDoneObserved = false;
  let activeScanUnsubscribe: (() => void) | null = null;

  const getClient = (): ApiClient => {
    if (!clientOverride) {
      clientOverride = createApiClient();
    }
    return clientOverride;
  };

  return createStore<LoomStoreState>()((set, get) => {
    const syncWorkspaceState = async (api: ApiClient, preloadedPatches?: Sampled<ChangeSet>[]) => {
      const filter = get().auditActorFilter ?? undefined;
      const [loom, score, patches, audit] = await Promise.all([
        api.getLoom(),
        api.getScore(),
        preloadedPatches ? Promise.resolve(preloadedPatches) : api.getPatches(),
        api.getAudit(filter),
      ]);
      const scanned =
        scanDoneObserved ||
        audit.entries.some((entry) => entry.event === "scan.finished") ||
        loom.violations.length > 0 ||
        loom.commitments.length > 0 ||
        patches.length > 0;
      set({
        isSampleMode: api.isSampleMode || loom.isSample,
        hasScanned: scanned,
        loom,
        violations: scanned ? loom.violations : [],
        score: scanned ? score : null,
        patches: scanned ? patches : [],
        auditEntries: audit.entries,
        chainValid: audit.chainValid,
        auditIsSample: audit.isSample,
      });
    };

    const failWith = (error: unknown, patchState: Partial<LoomStoreState> = {}) => {
      const msg = toUserErrorMessage(error);
      toastSeq += 1;
      set({
        ...patchState,
        errorMessage: msg,
        toast: { id: toastSeq, message: msg, tone: "snag" },
      });
    };

    return {
      isSampleMode: options.client ? options.client.isSampleMode : isFixturesEnabled(),
      hasScanned: false,
      loadingWorkspace: false,
      scanStatus: "idle",
      scanProgressLabel: null,
      scanEvents: [],
      loom: null,
      violations: [],
      score: null,
      patches: [],
      settleByPatchId: {},
      selectedEventId: null,
      selectedViolationId: null,
      selectedPatchId: null,
      mergingPatchId: null,
      revertingPatchId: null,
      runningSafetyCheck: false,
      auditEntries: [],
      chainValid: null,
      auditIsSample: false,
      auditActorFilter: null,
      safetyCheckResult: null,
      toast: null,
      errorMessage: null,

      selectEvent: (eventId) => set({ selectedEventId: eventId }),
      selectViolation: (violationId) => set({ selectedViolationId: violationId }),
      selectPatch: (patchId) => set({ selectedPatchId: patchId }),

      showToast: (message, tone = "apricot") => {
        toastSeq += 1;
        set({ toast: { id: toastSeq, message, tone } });
      },

      dismissToast: () => set({ toast: null }),
      clearError: () => set({ errorMessage: null }),

      cancelScanStream: () => {
        if (activeScanUnsubscribe) {
          activeScanUnsubscribe();
          activeScanUnsubscribe = null;
        }
      },

      loadWorkspace: async () => {
        const api = getClient();
        set({ loadingWorkspace: true, errorMessage: null });
        try {
          await syncWorkspaceState(api);
          set({ loadingWorkspace: false });
        } catch (error) {
          failWith(error, { loadingWorkspace: false });
        }
      },

      resetWorkspace: async () => {
        const api = getClient();
        get().cancelScanStream();
        scanDoneObserved = false;
        set({ loadingWorkspace: true, errorMessage: null });
        try {
          await api.resetSeed();
          await syncWorkspaceState(api);
          set({
            hasScanned: false,
            loadingWorkspace: false,
            scanStatus: "idle",
            scanProgressLabel: null,
            scanEvents: [],
            score: null,
            selectedEventId: null,
            selectedViolationId: null,
            selectedPatchId: null,
            settleByPatchId: {},
            safetyCheckResult: null,
          });
          get().showToast("Sandbox week cleared.", "apricot");
          return true;
        } catch (error) {
          failWith(error, { loadingWorkspace: false });
          return false;
        }
      },

      runScan: async (scanOpts = {}) => {
        const api = getClient();
        get().cancelScanStream();
        set({
          scanStatus: "scanning",
          scanProgressLabel: "Reading mail and calendar...",
          scanEvents: [],
          errorMessage: null,
        });

        let streamCancelled = false;
        activeScanUnsubscribe = () => {
          streamCancelled = true;
        };
        try {
          await api.runScan();
          scanDoneObserved = true;
          if (streamCancelled) {
            activeScanUnsubscribe = null;
            set({ scanStatus: "idle" });
            return false;
          }
          const planned = await api.planPatches();
          if (streamCancelled) {
            activeScanUnsubscribe = null;
            set({ scanStatus: "idle" });
            return false;
          }
          await syncWorkspaceState(api, planned);

          if (!streamCancelled && scanOpts.streamEvents !== false) {
            await new Promise<void>((resolve) => {
              let settled = false;
              const finish = () => {
                if (settled) return;
                settled = true;
                activeScanUnsubscribe = null;
                resolve();
              };

              const unsub = subscribeSse(
                (event) => {
                  set((state) => ({
                    scanEvents: [...state.scanEvents, event],
                    scanProgressLabel: event.message,
                  }));
                  if (event.type === "done") {
                    finish();
                  }
                },
                () => {
                  finish();
                },
                {
                  useFixtures: api.isSampleMode,
                  ...(scanOpts.sseOptions ?? {}),
                }
              );

              activeScanUnsubscribe = () => {
                streamCancelled = true;
                unsub();
                finish();
              };
            });
          }

          set({ scanStatus: "idle" });
          if (!streamCancelled) {
            get().showToast("Inspection complete.", "apricot");
          }
          return !streamCancelled;
        } catch (error) {
          get().cancelScanStream();
          failWith(error, { scanStatus: "error", scanProgressLabel: null });
          return false;
        }
      },

      planPatches: async (violationIds) => {
        const api = getClient();
        set({ errorMessage: null });
        try {
          const patches = await api.planPatches(violationIds ? { violationIds } : undefined);
          set({ patches });
          return patches;
        } catch (error) {
          failWith(error);
          return null;
        }
      },

      mergePatch: async (patchId, req) => {
        const api = getClient();
        set({ mergingPatchId: patchId, errorMessage: null });
        try {
          const result = await api.mergePatch(patchId, req);
          const settle = await api.getPatchSettle(patchId).catch(() => []);
          set((state) => ({
            patches: state.patches.map((patch) =>
              patch.id === patchId
                ? { ...patch, status: result.status, actions: result.actions }
                : patch
            ),
            settleByPatchId: {
              ...state.settleByPatchId,
              [patchId]: settle,
            },
          }));
          await syncWorkspaceState(api);
          set({ mergingPatchId: null });
          get().showToast("Patch stitched into your week.", "healed");
          return true;
        } catch (error) {
          failWith(error, { mergingPatchId: null });
          return false;
        }
      },

      revertPatch: async (patchId) => {
        const api = getClient();
        set({ revertingPatchId: patchId, errorMessage: null });
        try {
          const result = await api.revertPatch(patchId);
          set((state) => {
            const nextSettle = { ...state.settleByPatchId };
            delete nextSettle[patchId];
            return {
              patches: state.patches.map((patch) =>
                patch.id === patchId ? { ...patch, status: result.status } : patch
              ),
              settleByPatchId: nextSettle,
            };
          });
          await syncWorkspaceState(api);
          set({ revertingPatchId: null });
          get().showToast("Changes undone with the seam ripper.", "apricot");
          return true;
        } catch (error) {
          failWith(error, { revertingPatchId: null });
          return false;
        }
      },

      refreshSettle: async (patchId) => {
        const api = getClient();
        try {
          const items = await api.getPatchSettle(patchId);
          set((state) => ({
            settleByPatchId: {
              ...state.settleByPatchId,
              [patchId]: items,
            },
          }));
          return items;
        } catch (error) {
          failWith(error);
          return [];
        }
      },

      loadAudit: async (actor = get().auditActorFilter) => {
        const api = getClient();
        set({ auditActorFilter: actor ?? null, errorMessage: null });
        try {
          const audit = await api.getAudit(actor ?? undefined);
          set({
            auditEntries: audit.entries,
            chainValid: audit.chainValid,
            auditIsSample: audit.isSample,
            isSampleMode: api.isSampleMode || audit.isSample,
          });
        } catch (error) {
          failWith(error);
        }
      },

      runSafetyCheck: async () => {
        const api = getClient();
        set({ runningSafetyCheck: true, errorMessage: null });
        try {
          const result = await api.runSafetyCheck();
          const audit = await api.getAudit(get().auditActorFilter ?? undefined);
          set({
            safetyCheckResult: result,
            auditEntries: audit.entries,
            chainValid: audit.chainValid,
            auditIsSample: audit.isSample,
            runningSafetyCheck: false,
          });
          get().showToast(
            result.decision === "deny"
              ? "Safety boundary held: untrusted write was blocked."
              : "Safety boundary did not block the probe.",
            result.decision === "deny" ? "healed" : "snag"
          );
          return true;
        } catch (error) {
          failWith(error, { runningSafetyCheck: false });
          return false;
        }
      },
    };
  });
}

export const loomStore = createLoomStore();

export function useLoomStore<T>(selector: (state: LoomStoreState) => T): T {
  return useStore(loomStore, selector);
}
