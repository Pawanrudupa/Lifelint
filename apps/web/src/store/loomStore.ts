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
import {
  SCAN_ACTIVE_STATUS_LABEL,
  SCAN_STEPS,
  advanceScanMachine,
  buildScanCounts,
  completeScanMachine,
  createIdleScanMachine,
  failScanMachine,
  mapEventToStepIndex,
  markResponseReady,
  startScanMachine,
  type ScanCounts,
  type ScanMachineState,
  type ScanPhase,
} from "@/lib/scan-machine";

export type ScanStatus = ScanPhase;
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
  scanStepIndex: number | null;
  scanSummary: ScanCounts | null;
  scanMachine: ScanMachineState;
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
  let scanRunSeq = 0;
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
      scanStepIndex: null,
      scanSummary: null,
      scanMachine: createIdleScanMachine(),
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
          const unsub = activeScanUnsubscribe;
          activeScanUnsubscribe = null;
          unsub();
        }
        if (get().scanStatus === "scanning") {
          set({
            scanStatus: "idle",
            scanStepIndex: null,
            scanProgressLabel: null,
            scanMachine: createIdleScanMachine(),
          });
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
            scanStepIndex: null,
            scanSummary: null,
            scanMachine: createIdleScanMachine(),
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
        if (get().scanStatus === "scanning") {
          return false;
        }

        const api = getClient();
        if (activeScanUnsubscribe) {
          const prevUnsub = activeScanUnsubscribe;
          activeScanUnsubscribe = null;
          prevUnsub();
        }

        scanRunSeq += 1;
        const runId = scanRunSeq;
        const collectedEvents: ScanEvent[] = [];

        let cancelled = false;
        let streamClosed = false;
        let sseUnsub: (() => void) | null = null;
        let resolveStream!: () => void;
        const streamPromise = new Promise<void>((resolve) => {
          resolveStream = resolve;
        });

        const closeStream = () => {
          streamClosed = true;
          if (sseUnsub) {
            const fn = sseUnsub;
            sseUnsub = null;
            fn();
          }
          resolveStream();
        };

        activeScanUnsubscribe = () => {
          cancelled = true;
          closeStream();
        };

        set({
          scanStatus: "scanning",
          scanStepIndex: 0,
          scanMachine: startScanMachine(),
          scanProgressLabel: SCAN_ACTIVE_STATUS_LABEL,
          scanEvents: [],
          errorMessage: null,
        });

        if (scanOpts.streamEvents === false) {
          closeStream();
        } else {
          const rawUnsub = subscribeSse(
            (event) => {
              if (cancelled || runId !== scanRunSeq) return;
              collectedEvents.push(event);
              set((state) => ({
                scanEvents: [...state.scanEvents, event],
                scanMachine: advanceScanMachine(state.scanMachine, event.type),
                scanStepIndex: mapEventToStepIndex(event.type, state.scanStepIndex ?? 0),
              }));
              if (event.type === "done") {
                closeStream();
              }
            },
            () => {
              // Event stream errors do not overwrite scan response failures or block completion.
              closeStream();
            },
            {
              useFixtures: api.isSampleMode,
              ...(scanOpts.sseOptions ?? {}),
            }
          );

          if (streamClosed || cancelled || runId !== scanRunSeq) {
            rawUnsub();
          } else {
            sseUnsub = rawUnsub;
          }
        }

        try {
          const scanResult = await api.runScan();
          if (cancelled || runId !== scanRunSeq) {
            closeStream();
            return false;
          }

          const filter = get().auditActorFilter ?? undefined;
          const [loom, score, plannedPatches, audit] = await Promise.all([
            api.getLoom(),
            api.getScore(),
            api.planPatches(),
            api.getAudit(filter),
          ]);

          if (cancelled || runId !== scanRunSeq) {
            closeStream();
            return false;
          }

          set((state) => ({
            scanMachine: markResponseReady(state.scanMachine),
          }));

          await streamPromise;

          if (cancelled || runId !== scanRunSeq) {
            closeStream();
            return false;
          }

          closeStream();
          if (runId === scanRunSeq) {
            activeScanUnsubscribe = null;
          }
          scanDoneObserved = true;

          const counts = buildScanCounts(scanResult, collectedEvents);
          const doneMachine = completeScanMachine(counts);
          const syncedLoom: SampledLoomResponse = {
            ...loom,
            violations: scanResult.violations,
            score: score.score,
          };

          set({
            isSampleMode: api.isSampleMode || loom.isSample,
            hasScanned: true,
            loom: syncedLoom,
            violations: scanResult.violations,
            score,
            patches: plannedPatches,
            auditEntries: audit.entries,
            chainValid: audit.chainValid,
            auditIsSample: audit.isSample,
            selectedViolationId: null,
            scanStatus: "done",
            scanStepIndex: SCAN_STEPS.length - 1,
            scanSummary: counts,
            scanMachine: doneMachine,
            scanProgressLabel: doneMachine.announcement,
          });
          get().showToast("Inspection complete.", "apricot");
          return true;
        } catch (error) {
          closeStream();
          if (runId === scanRunSeq) {
            activeScanUnsubscribe = null;
          }
          if (cancelled || runId !== scanRunSeq) {
            return false;
          }
          const msg = toUserErrorMessage(error);
          // Evaluate error state explicitly, then return to idle so user can retry without losing old data.
          failScanMachine(msg);
          toastSeq += 1;
          set({
            scanStatus: "idle",
            scanStepIndex: null,
            scanProgressLabel: null,
            scanMachine: createIdleScanMachine(),
            errorMessage: msg,
            toast: { id: toastSeq, message: msg, tone: "snag" },
          });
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
