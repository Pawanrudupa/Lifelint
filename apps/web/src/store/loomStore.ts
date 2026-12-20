"use client";

import { useStore } from "zustand";
import { createStore, type StoreApi } from "zustand/vanilla";
import type {
  AuditActor,
  AuditEntry,
  ChangeSet,
  EditableFields,
  MergePatchRequest,
  PeopleDisplayMap,
  ScanEvent,
  ScoreResponse,
  SettleSendStatus,
  UserSettingsPatch,
  Violation,
} from "@contracts/types";
import {
  ApiError,
  classifyMergeError,
  createApiClient,
  isFixturesEnabled,
  toUserErrorMessage,
  type ApiClient,
  type MergeRecoveryAction,
  type Sampled,
  type SampledAuditListResponse,
  type SampledDevAttackResponse,
  type SampledLoomResponse,
  type SampledPatchPreviewResponse,
  type SampledUserSettingsResponse,
  type SampledUserSettingsUpdateResponse,
} from "@/lib/api";
import { DISPLAY_TZ } from "@/lib/loom-layout";
import { orderPatches, orderPatchesInPlanOrder } from "@/lib/patch-text";
import { SETTLE_ALREADY_SENT_MESSAGE, isSendPatch, isSettleAlreadySentError } from "@/lib/settle";
import { isSandboxEmptyError } from "@/lib/view-state";
import { addWeeks, parseWeekKey, weekContaining, weekRange, type WeekKey } from "@/lib/weeks";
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
export type MergeStatus = "idle" | "merging" | "merged" | "rejected";
export type ToastTone = "healed" | "apricot" | "snag";

export interface MergeOutcomeSummary {
  patchId: string;
  status: ChangeSet["status"];
  scoreBefore: number;
  scoreAfter: number;
  snagsResolved: number;
  nextFixId: string | null;
  replannedCount: number;
  message: string;
}

export interface ToastMessage {
  id: number;
  message: string;
  tone: ToastTone;
}

export interface RunScanOptions {
  streamEvents?: boolean;
  sseOptions?: SubscribeScanEventsOptions;
}

/** Sandbox default week matching seeded `demo_now` (`2026-12-01`). */
export const DEFAULT_SANDBOX_WEEK: WeekKey = "2026-11-30";

/** Visual notification auto-dismiss duration (ms). */
export const TOAST_AUTO_DISMISS_MS = 6000;

function monotonicNow(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

export interface LoomStoreState {
  isSampleMode: boolean;
  hasScanned: boolean;
  sandboxEmpty: boolean;
  loadingWorkspace: boolean;
  loadingWeek: boolean;
  selectedWeek: WeekKey;
  homeWeek: WeekKey;
  scanStatus: ScanStatus;
  scanStepIndex: number | null;
  scanSummary: ScanCounts | null;
  scanMachine: ScanMachineState;
  scanProgressLabel: string | null;
  scanEvents: ScanEvent[];
  loom: SampledLoomResponse | null;
  peopleById: PeopleDisplayMap;
  violations: Sampled<Violation>[];
  score: Sampled<ScoreResponse> | null;
  patches: Sampled<ChangeSet>[];
  planningPatches: boolean;
  replanningPatches: boolean;
  planAnnouncement: string;
  loadingPatchId: string | null;
  patchNotFoundId: string | null;
  patchError: string | null;
  approvedActionIdsByPatchId: Record<string, string[]>;
  editsByPatchId: Record<string, Record<string, EditableFields>>;
  editedPreviewByPatchId: Record<string, SampledPatchPreviewResponse>;
  previewByPatchId: Record<string, SampledPatchPreviewResponse>;
  loadingPreviewId: string | null;
  previewError: string | null;
  settleByPatchId: Record<string, Sampled<SettleSendStatus>[]>;
  settleReceiptMsByPatchId: Record<string, number>;
  preparingSendDraftId: string | null;
  cancellingPatchId: string | null;
  settleOutcomeMessageByPatchId: Record<string, string>;
  selectedEventId: string | null;
  selectedViolationId: string | null;
  selectedPatchId: string | null;
  mergingPatchId: string | null;
  mergeStatus: MergeStatus;
  mergeError: string | null;
  mergeErrorStatus: number | null;
  mergeErrorCode: string | null;
  mergeRecoveryAction: MergeRecoveryAction | null;
  lastMergeOutcome: MergeOutcomeSummary | null;
  revertingPatchId: string | null;
  revertError: string | null;
  revertErrorCode: string | null;
  runningSafetyCheck: boolean;
  auditEntries: Sampled<AuditEntry>[];
  chainValid: boolean | null;
  firstBrokenSeq: number | null;
  auditIsSample: boolean;
  auditActorFilter: AuditActor | null;
  loadingAudit: boolean;
  auditError: string | null;
  auditErrorObj: unknown | null;
  auditPartialError: unknown | null;
  workspaceError: unknown | null;
  weekError: unknown | null;
  peopleError: unknown | null;
  scanError: unknown | null;
  planError: unknown | null;
  prepareSendError: { draftId: string; error: unknown } | null;
  settleErrorByPatchId: Record<string, unknown>;
  patchErrorObj: unknown | null;
  patchPartialError: unknown | null;
  previewErrorObj: unknown | null;
  previewStaleByPatchId: Record<string, boolean>;
  revertFailedPatchId: string | null;
  safetyCheckResult: SampledDevAttackResponse | null;
  settings: SampledUserSettingsResponse | null;
  displayTimeZone: string;
  loadingSettings: boolean;
  savingSettings: boolean;
  settingsStale: boolean;
  settingsErrorObj: unknown | null;
  settingsNeedsRescan: boolean;
  toast: ToastMessage | null;
  activeRoute: string | null;
  toastRoute: string | null;
  errorMessage: string | null;

  selectEvent: (eventId: string | null) => void;
  selectViolation: (violationId: string | null) => void;
  selectPatch: (patchId: string | null) => void;
  setActiveRoute: (pathname: string) => void;
  showToast: (message: string, tone?: ToastTone) => void;
  dismissToast: () => void;
  clearError: () => void;
  cancelScanStream: () => void;
  loadWorkspace: (
    weekKey?: string,
    options?: { selectViolationId?: string | null }
  ) => Promise<void>;
  selectWeek: (
    weekKey: string,
    options?: { selectViolationId?: string | null }
  ) => Promise<boolean>;
  goToPreviousWeek: () => Promise<boolean>;
  goToNextWeek: () => Promise<boolean>;
  goToThisWeek: () => Promise<boolean>;
  goToWeekContaining: (
    dueAt: string,
    options?: { selectViolationId?: string | null }
  ) => Promise<boolean>;
  resetWorkspace: () => Promise<boolean>;
  runScan: (options?: RunScanOptions) => Promise<boolean>;
  planFixes: (violationIds?: string[]) => Promise<Sampled<ChangeSet>[] | null>;
  planPatches: (violationIds?: string[]) => Promise<Sampled<ChangeSet>[] | null>;
  replanPatches: (violationIds?: string[]) => Promise<Sampled<ChangeSet>[] | null>;
  clearMergeError: () => void;
  clearMergeOutcome: () => void;
  clearRevertError: () => void;
  fetchPatch: (patchId: string) => Promise<Sampled<ChangeSet> | null>;
  fetchPatchPreview: (
    patchId: string,
    options?: { force?: boolean }
  ) => Promise<SampledPatchPreviewResponse | null>;
  previewPatchEdits: (
    patchId: string,
    edits: Record<string, EditableFields>
  ) => Promise<SampledPatchPreviewResponse>;
  applyActionEdit: (
    patchId: string,
    actionId: string,
    fields: EditableFields,
    preview: SampledPatchPreviewResponse
  ) => void;
  clearPatchEdits: (patchId: string) => void;
  toggleActionApproval: (patchId: string, actionId: string, approved?: boolean) => void;
  mergePatch: (patchId: string, req?: MergePatchRequest) => Promise<boolean>;
  revertPatch: (patchId: string) => Promise<boolean>;
  prepareSendPatch: (draftId: string) => Promise<Sampled<ChangeSet> | null>;
  fetchPatchSettle: (patchId: string) => Promise<Sampled<SettleSendStatus>[]>;
  cancelScheduledSend: (patchId: string) => Promise<boolean>;
  refreshSettle: (patchId: string) => Promise<Sampled<SettleSendStatus>[]>;
  loadAudit: (actor?: AuditActor | null) => Promise<void>;
  retryPeople: () => Promise<boolean>;
  clearScanError: () => void;
  clearPlanError: () => void;
  clearPrepareSendError: () => void;
  loadSettings: (options?: { force?: boolean }) => Promise<SampledUserSettingsResponse | null>;
  saveSettings: (patch: UserSettingsPatch) => Promise<SampledUserSettingsUpdateResponse>;
  resetSettingsToDefaults: () => Promise<SampledUserSettingsUpdateResponse>;
  clearSettingsNeedsRescan: () => void;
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
  let toastTimer: ReturnType<typeof setTimeout> | null = null;
  let scanRunSeq = 0;
  let weekRequestSeq = 0;
  let patchFetchSeq = 0;
  let previewRequestSeq = 0;
  let mergeRequestSeq = 0;
  let auditRequestSeq = 0;
  let lastCommittedWeek: WeekKey = DEFAULT_SANDBOX_WEEK;
  let scanDoneObserved = false;
  let activeScanUnsubscribe: (() => void) | null = null;

  const clearToastTimer = () => {
    if (toastTimer !== null) {
      clearTimeout(toastTimer);
      toastTimer = null;
    }
  };

  const getClient = (): ApiClient => {
    if (!clientOverride) {
      clientOverride = createApiClient();
    }
    return clientOverride;
  };

  const orderSampledPatches = (
    list: readonly Sampled<ChangeSet>[],
    violations: readonly Pick<Violation, "id" | "severity">[]
  ): Sampled<ChangeSet>[] => {
    const byId = new Map<string, Sampled<ChangeSet>>();
    for (const item of list) {
      byId.set(item.id, item);
    }
    return orderPatches(list, violations).map((item) => byId.get(item.id)!);
  };

  const pruneEditsForPatches = (
    patches: readonly ChangeSet[],
    prevEdits: Readonly<Record<string, Record<string, EditableFields>>>,
    prevEditedPreviews: Readonly<Record<string, SampledPatchPreviewResponse>>
  ): {
    editsByPatchId: Record<string, Record<string, EditableFields>>;
    editedPreviewByPatchId: Record<string, SampledPatchPreviewResponse>;
  } => {
    const byId = new Map<string, ChangeSet>();
    for (const patch of patches) {
      byId.set(patch.id, patch);
    }
    const editsByPatchId: Record<string, Record<string, EditableFields>> = {};
    const editedPreviewByPatchId: Record<string, SampledPatchPreviewResponse> = {};
    for (const [patchId, actionEdits] of Object.entries(prevEdits)) {
      const livePatch = byId.get(patchId);
      const cachedPreview = prevEditedPreviews[patchId];
      if (
        livePatch &&
        livePatch.status === "proposed" &&
        (!cachedPreview || cachedPreview.graphVersion === livePatch.graphVersion)
      ) {
        editsByPatchId[patchId] = actionEdits;
        if (cachedPreview) {
          editedPreviewByPatchId[patchId] = cachedPreview;
        }
      }
    }
    return { editsByPatchId, editedPreviewByPatchId };
  };

  return createStore<LoomStoreState>()((set, get) => {
    const fetchSettleSnapshotForPatches = async (
      api: ApiClient,
      patches: readonly ChangeSet[],
      options?: {
        includePatchIds?: ReadonlySet<string>;
        skipPatchIds?: ReadonlySet<string>;
      }
    ): Promise<{
      settleByPatchId: Record<string, Sampled<SettleSendStatus>[]>;
      receiptMsByPatchId: Record<string, number>;
      finalizedSendIds: string[];
    }> => {
      const targets = patches.filter((patch) => {
        if (options?.skipPatchIds?.has(patch.id)) return false;
        if (options?.includePatchIds?.has(patch.id)) {
          return isSendPatch(patch) && (patch.status === "merged" || patch.status === "reverted");
        }
        return patch.status === "merged" && isSendPatch(patch);
      });
      if (targets.length === 0) {
        return { settleByPatchId: {}, receiptMsByPatchId: {}, finalizedSendIds: [] };
      }
      const settledEntries = await Promise.all(
        targets.map(async (patch) => {
          const items = await api.getPatchSettle(patch.id).catch(() => null);
          return items ? { patchId: patch.id, items, receiptMs: monotonicNow() } : null;
        })
      );
      const settleByPatchId: Record<string, Sampled<SettleSendStatus>[]> = {};
      const receiptMsByPatchId: Record<string, number> = {};
      const finalizedSendIds: string[] = [];
      for (const entry of settledEntries) {
        if (!entry) continue;
        settleByPatchId[entry.patchId] = entry.items;
        receiptMsByPatchId[entry.patchId] = entry.receiptMs;
        for (const item of entry.items) {
          if (item.state === "sent") {
            finalizedSendIds.push(item.sendId);
          }
        }
      }
      return { settleByPatchId, receiptMsByPatchId, finalizedSendIds };
    };

    const hasMissingSentAudit = (
      audit: SampledAuditListResponse,
      sentIds: readonly string[]
    ): boolean => {
      if (sentIds.length === 0) return false;
      const recordedSentIds = new Set(
        audit.entries
          .filter((entry) => entry.event === "settle.sent")
          .map((entry) => String(entry.payload?.send_id ?? ""))
      );
      return sentIds.some((id) => !recordedSentIds.has(id));
    };

    const syncWorkspaceState = async (
      api: ApiClient,
      preloadedPatches?: Sampled<ChangeSet>[],
      explicitWeek?: WeekKey,
      options?: { skipSettlePatchIds?: ReadonlySet<string> }
    ) => {
      const targetWeek = explicitWeek ?? get().selectedWeek;
      const range = weekRange(targetWeek);
      const filter = get().auditActorFilter ?? undefined;
      const [loom, score, patches, rawAudit, peopleRes] = await Promise.all([
        api.getLoom({ from: range.from, to: range.to }),
        api.getScore(),
        preloadedPatches ? Promise.resolve(preloadedPatches) : api.getPatches(),
        api.getAudit(filter),
        api.getPeople().catch(() => null),
      ]);
      lastCommittedWeek = targetWeek;
      const nextHomeWeek = weekContaining(loom.now) ?? get().homeWeek;
      const scanned =
        scanDoneObserved ||
        rawAudit.entries.some((entry) => entry.event === "scan.finished") ||
        loom.violations.length > 0 ||
        loom.commitments.length > 0 ||
        patches.length > 0;
      const isSandboxEmpty =
        !scanned &&
        targetWeek === nextHomeWeek &&
        loom.events.length === 0 &&
        rawAudit.entries.length === 0;
      const nextPatches = scanned ? patches : [];
      const settleSnap = scanned
        ? await fetchSettleSnapshotForPatches(api, nextPatches, {
            skipPatchIds: options?.skipSettlePatchIds,
          })
        : { settleByPatchId: {}, receiptMsByPatchId: {}, finalizedSendIds: [] };
      const audit = hasMissingSentAudit(rawAudit, settleSnap.finalizedSendIds)
        ? await api.getAudit(filter).catch(() => rawAudit)
        : rawAudit;
      const pruned = pruneEditsForPatches(
        nextPatches,
        get().editsByPatchId,
        get().editedPreviewByPatchId
      );
      set((state) => ({
        isSampleMode: api.isSampleMode || loom.isSample,
        hasScanned: scanned,
        sandboxEmpty: isSandboxEmpty,
        homeWeek: nextHomeWeek,
        selectedWeek: targetWeek,
        loom: { ...loom, days: range.days },
        peopleById: peopleRes?.people ?? state.peopleById,
        violations: scanned ? loom.violations : [],
        score: scanned ? score : null,
        patches: nextPatches,
        editsByPatchId: pruned.editsByPatchId,
        editedPreviewByPatchId: pruned.editedPreviewByPatchId,
        settleByPatchId: scanned ? { ...state.settleByPatchId, ...settleSnap.settleByPatchId } : {},
        settleReceiptMsByPatchId: scanned
          ? { ...state.settleReceiptMsByPatchId, ...settleSnap.receiptMsByPatchId }
          : {},
        auditEntries: audit.entries,
        chainValid: audit.chainValid,
        firstBrokenSeq: audit.firstBrokenSeq ?? null,
        auditIsSample: audit.isSample,
        loadingAudit: false,
        auditError: null,
      }));
    };

    const buildToastFields = (
      message: string,
      tone: ToastTone
    ): { toast: ToastMessage; toastRoute: string | null } => {
      clearToastTimer();
      toastSeq += 1;
      const currentId = toastSeq;
      toastTimer = setTimeout(() => {
        toastTimer = null;
        if (get().toast?.id === currentId) {
          set({ toast: null, toastRoute: null });
        }
      }, TOAST_AUTO_DISMISS_MS);
      return {
        toast: { id: currentId, message, tone },
        toastRoute: get().activeRoute,
      };
    };

    const failWith = (error: unknown, patchState: Partial<LoomStoreState> = {}) => {
      const msg = toUserErrorMessage(error);
      set({
        ...patchState,
        errorMessage: msg,
        ...buildToastFields(msg, "snag"),
      });
    };

    return {
      isSampleMode: options.client ? options.client.isSampleMode : isFixturesEnabled(),
      hasScanned: false,
      sandboxEmpty: false,
      loadingWorkspace: false,
      loadingWeek: false,
      selectedWeek: DEFAULT_SANDBOX_WEEK,
      homeWeek: DEFAULT_SANDBOX_WEEK,
      scanStatus: "idle",
      scanStepIndex: null,
      scanSummary: null,
      scanMachine: createIdleScanMachine(),
      scanProgressLabel: null,
      scanEvents: [],
      loom: null,
      peopleById: {},
      violations: [],
      score: null,
      patches: [],
      planningPatches: false,
      replanningPatches: false,
      planAnnouncement: "",
      loadingPatchId: null,
      patchNotFoundId: null,
      patchError: null,
      approvedActionIdsByPatchId: {},
      editsByPatchId: {},
      editedPreviewByPatchId: {},
      previewByPatchId: {},
      loadingPreviewId: null,
      previewError: null,
      settleByPatchId: {},
      settleReceiptMsByPatchId: {},
      preparingSendDraftId: null,
      cancellingPatchId: null,
      settleOutcomeMessageByPatchId: {},
      selectedEventId: null,
      selectedViolationId: null,
      selectedPatchId: null,
      mergingPatchId: null,
      mergeStatus: "idle",
      mergeError: null,
      mergeErrorStatus: null,
      mergeErrorCode: null,
      mergeRecoveryAction: null,
      lastMergeOutcome: null,
      revertingPatchId: null,
      revertError: null,
      revertErrorCode: null,
      runningSafetyCheck: false,
      auditEntries: [],
      chainValid: null,
      firstBrokenSeq: null,
      auditIsSample: false,
      auditActorFilter: null,
      loadingAudit: false,
      auditError: null,
      auditErrorObj: null,
      auditPartialError: null,
      workspaceError: null,
      weekError: null,
      peopleError: null,
      scanError: null,
      planError: null,
      prepareSendError: null,
      settleErrorByPatchId: {},
      patchErrorObj: null,
      patchPartialError: null,
      previewErrorObj: null,
      previewStaleByPatchId: {},
      revertFailedPatchId: null,
      safetyCheckResult: null,
      settings: null,
      displayTimeZone: DISPLAY_TZ,
      loadingSettings: false,
      savingSettings: false,
      settingsStale: false,
      settingsErrorObj: null,
      settingsNeedsRescan: false,
      toast: null,
      activeRoute: null,
      toastRoute: null,
      errorMessage: null,

      selectEvent: (eventId) => set({ selectedEventId: eventId }),
      selectViolation: (violationId) => set({ selectedViolationId: violationId }),
      selectPatch: (patchId) => set({ selectedPatchId: patchId }),

      setActiveRoute: (pathname) => {
        const prev = get().activeRoute;
        const currentToast = get().toast;
        if (
          prev !== null &&
          prev !== pathname &&
          currentToast !== null &&
          get().toastRoute !== pathname
        ) {
          clearToastTimer();
          set({ activeRoute: pathname, toast: null, toastRoute: null });
          return;
        }
        if (prev !== pathname) {
          set({ activeRoute: pathname });
        }
      },

      showToast: (message, tone = "apricot") => {
        set(buildToastFields(message, tone));
      },

      dismissToast: () => {
        clearToastTimer();
        set({ toast: null, toastRoute: null });
      },
      clearError: () => set({ errorMessage: null }),
      clearScanError: () => set({ scanError: null }),
      clearPlanError: () => set({ planError: null }),
      clearPrepareSendError: () => set({ prepareSendError: null }),
      clearMergeError: () =>
        set({
          mergeError: null,
          mergeErrorStatus: null,
          mergeErrorCode: null,
          mergeRecoveryAction: null,
          mergeStatus: get().mergingPatchId ? "merging" : "idle",
        }),
      clearMergeOutcome: () => set({ lastMergeOutcome: null }),
      clearRevertError: () =>
        set({ revertError: null, revertErrorCode: null, revertFailedPatchId: null }),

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

      loadWorkspace: async (weekKey?: string, weekOpts?: { selectViolationId?: string | null }) => {
        const api = getClient();
        const targetWeek = (weekKey ? parseWeekKey(weekKey) : null) ?? get().selectedWeek;
        const prevWeek = lastCommittedWeek;
        const activeTz = get().displayTimeZone;
        const range = weekRange(targetWeek, activeTz);
        const filter = get().auditActorFilter ?? undefined;
        weekRequestSeq += 1;
        const reqId = weekRequestSeq;
        set({
          selectedWeek: targetWeek,
          loadingWorkspace: true,
          workspaceError: null,
          weekError: null,
          errorMessage: null,
        });
        try {
          let peopleFetchError: unknown | null = null;
          let settingsFetchError: unknown | null = null;
          const [loom, score, patches, rawAudit, peopleRes, settingsRes] = await Promise.all([
            api.getLoom({ from: range.from, to: range.to }),
            api.getScore(),
            api.getPatches(),
            api.getAudit(filter),
            Object.keys(get().peopleById).length === 0
              ? api.getPeople().catch((err) => {
                  peopleFetchError = err;
                  return null;
                })
              : Promise.resolve(null),
            get().settings === null && typeof api.getSettings === "function"
              ? api.getSettings().catch((err) => {
                  settingsFetchError = err;
                  return null;
                })
              : Promise.resolve(null),
          ]);
          if (reqId !== weekRequestSeq || get().selectedWeek !== targetWeek) {
            return;
          }
          lastCommittedWeek = targetWeek;
          const resolvedTz = settingsRes?.timezone ?? get().displayTimeZone;
          const resolvedRange = resolvedTz === activeTz ? range : weekRange(targetWeek, resolvedTz);
          const nextHomeWeek = weekContaining(loom.now, resolvedTz) ?? get().homeWeek;
          const scanned =
            scanDoneObserved ||
            rawAudit.entries.some((entry) => entry.event === "scan.finished") ||
            loom.violations.length > 0 ||
            loom.commitments.length > 0 ||
            patches.length > 0;
          const isSandboxEmpty =
            !scanned &&
            targetWeek === nextHomeWeek &&
            loom.events.length === 0 &&
            rawAudit.entries.length === 0;
          const orderedPatches = scanned ? orderSampledPatches(patches, loom.violations) : [];
          const settleSnap = scanned
            ? await fetchSettleSnapshotForPatches(api, orderedPatches)
            : { settleByPatchId: {}, receiptMsByPatchId: {}, finalizedSendIds: [] };
          if (reqId !== weekRequestSeq || get().selectedWeek !== targetWeek) {
            return;
          }
          const audit = hasMissingSentAudit(rawAudit, settleSnap.finalizedSendIds)
            ? await api.getAudit(filter).catch(() => rawAudit)
            : rawAudit;
          if (reqId !== weekRequestSeq || get().selectedWeek !== targetWeek) {
            return;
          }
          set((state) => {
            const pruned = pruneEditsForPatches(
              orderedPatches,
              state.editsByPatchId,
              state.editedPreviewByPatchId
            );
            return {
              isSampleMode: api.isSampleMode || loom.isSample,
              hasScanned: scanned,
              sandboxEmpty: isSandboxEmpty,
              homeWeek: nextHomeWeek,
              selectedWeek: targetWeek,
              loom: { ...loom, days: resolvedRange.days },
              peopleById: peopleRes?.people ?? state.peopleById,
              settings: settingsRes ?? state.settings,
              displayTimeZone: resolvedTz,
              settingsStale:
                settingsFetchError !== null ? true : settingsRes ? false : state.settingsStale,
              settingsErrorObj:
                settingsFetchError !== null
                  ? settingsFetchError
                  : settingsRes
                    ? null
                    : state.settingsErrorObj,
              violations: scanned ? loom.violations : [],
              score: scanned ? score : null,
              patches: orderedPatches,
              editsByPatchId: pruned.editsByPatchId,
              editedPreviewByPatchId: pruned.editedPreviewByPatchId,
              settleByPatchId: scanned
                ? { ...state.settleByPatchId, ...settleSnap.settleByPatchId }
                : {},
              settleReceiptMsByPatchId: scanned
                ? { ...state.settleReceiptMsByPatchId, ...settleSnap.receiptMsByPatchId }
                : {},
              selectedViolationId:
                weekOpts?.selectViolationId !== undefined
                  ? weekOpts.selectViolationId
                  : state.selectedViolationId,
              auditEntries: audit.entries,
              chainValid: audit.chainValid,
              firstBrokenSeq: audit.firstBrokenSeq ?? null,
              auditIsSample: audit.isSample,
              loadingAudit: false,
              auditError: null,
              auditErrorObj: null,
              auditPartialError: null,
              workspaceError: null,
              weekError: null,
              peopleError: peopleRes ? null : (peopleFetchError ?? state.peopleError),
              loadingWorkspace: false,
            };
          });
        } catch (error) {
          if (reqId !== weekRequestSeq || get().selectedWeek !== targetWeek) {
            return;
          }
          failWith(error, {
            selectedWeek: get().loom ? prevWeek : targetWeek,
            loadingWorkspace: false,
            workspaceError: error,
          });
        }
      },

      selectWeek: async (rawWeekKey, weekOpts) => {
        const activeTz = get().displayTimeZone;
        const targetWeek = parseWeekKey(rawWeekKey) ?? weekContaining(rawWeekKey, activeTz);
        if (!targetWeek) {
          return false;
        }
        const api = getClient();
        const prevWeek = lastCommittedWeek;
        const range = weekRange(targetWeek, activeTz);
        weekRequestSeq += 1;
        const reqId = weekRequestSeq;
        set({
          selectedWeek: targetWeek,
          loadingWeek: true,
          weekError: null,
          errorMessage: null,
        });
        try {
          const loom = await api.getLoom({ from: range.from, to: range.to });
          if (reqId !== weekRequestSeq || get().selectedWeek !== targetWeek) {
            return false;
          }
          lastCommittedWeek = targetWeek;
          const nextHomeWeek = weekContaining(loom.now, activeTz) ?? get().homeWeek;
          const scanned =
            get().hasScanned ||
            scanDoneObserved ||
            loom.violations.length > 0 ||
            loom.commitments.length > 0;
          set((state) => ({
            isSampleMode: api.isSampleMode || loom.isSample,
            hasScanned: scanned,
            homeWeek: nextHomeWeek,
            selectedWeek: targetWeek,
            loom: { ...loom, days: range.days },
            violations: scanned ? loom.violations : state.violations,
            selectedEventId: null,
            selectedViolationId:
              weekOpts?.selectViolationId !== undefined
                ? weekOpts.selectViolationId
                : state.selectedViolationId,
            loadingWeek: false,
            weekError: null,
            workspaceError: null,
          }));
          return true;
        } catch (error) {
          if (reqId !== weekRequestSeq || get().selectedWeek !== targetWeek) {
            return false;
          }
          failWith(error, {
            selectedWeek: prevWeek,
            loadingWeek: false,
            weekError: error,
          });
          return false;
        }
      },

      goToPreviousWeek: async () => {
        const target = addWeeks(get().selectedWeek, -1);
        return get().selectWeek(target);
      },

      goToNextWeek: async () => {
        const target = addWeeks(get().selectedWeek, 1);
        return get().selectWeek(target);
      },

      goToThisWeek: async () => {
        const target = weekContaining(get().loom?.now, get().displayTimeZone) ?? get().homeWeek;
        return get().selectWeek(target);
      },

      goToWeekContaining: async (dueAt, weekOpts) => {
        const target = weekContaining(dueAt, get().displayTimeZone);
        if (!target) return false;
        return get().selectWeek(target, weekOpts);
      },

      resetWorkspace: async () => {
        const api = getClient();
        const wasSandboxEmpty = get().sandboxEmpty;
        get().cancelScanStream();
        scanDoneObserved = false;
        weekRequestSeq += 1;
        patchFetchSeq += 1;
        previewRequestSeq += 1;
        mergeRequestSeq += 1;
        auditRequestSeq += 1;
        const targetWeek = get().homeWeek;
        set({
          selectedWeek: targetWeek,
          loadingWorkspace: true,
          loadingWeek: false,
          loadingAudit: false,
          auditError: null,
          errorMessage: null,
        });
        try {
          await api.resetSeed();
          await syncWorkspaceState(api, undefined, targetWeek);
          set({
            hasScanned: false,
            sandboxEmpty: false,
            loadingWorkspace: false,
            loadingWeek: false,
            planningPatches: false,
            replanningPatches: false,
            loadingPatchId: null,
            patchNotFoundId: null,
            patchError: null,
            approvedActionIdsByPatchId: {},
            editsByPatchId: {},
            editedPreviewByPatchId: {},
            previewByPatchId: {},
            loadingPreviewId: null,
            previewError: null,
            settleByPatchId: {},
            settleReceiptMsByPatchId: {},
            preparingSendDraftId: null,
            cancellingPatchId: null,
            settleOutcomeMessageByPatchId: {},
            mergingPatchId: null,
            mergeStatus: "idle",
            mergeError: null,
            mergeErrorStatus: null,
            mergeErrorCode: null,
            mergeRecoveryAction: null,
            lastMergeOutcome: null,
            revertingPatchId: null,
            revertError: null,
            revertErrorCode: null,
            revertFailedPatchId: null,
            loadingAudit: false,
            auditError: null,
            auditErrorObj: null,
            auditPartialError: null,
            workspaceError: null,
            weekError: null,
            peopleError: null,
            scanError: null,
            planError: null,
            prepareSendError: null,
            settleErrorByPatchId: {},
            patchErrorObj: null,
            patchPartialError: null,
            previewErrorObj: null,
            previewStaleByPatchId: {},
            scanStatus: "idle",
            scanStepIndex: null,
            scanSummary: null,
            scanMachine: createIdleScanMachine(),
            scanProgressLabel: null,
            scanEvents: [],
            score: null,
            patches: [],
            planAnnouncement: "",
            selectedEventId: null,
            selectedViolationId: null,
            selectedPatchId: null,
            safetyCheckResult: null,
          });
          get().showToast(
            wasSandboxEmpty
              ? "Sample week loaded. Scan to check your week."
              : "Sandbox week cleared.",
            "apricot"
          );
          return true;
        } catch (error) {
          failWith(error, { loadingWorkspace: false, loadingWeek: false });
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
          scanError: null,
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
          const scanWeek = get().selectedWeek;
          const scanRange = weekRange(scanWeek);
          const [loom, score, currentPatches, audit, peopleRes] = await Promise.all([
            api.getLoom({ from: scanRange.from, to: scanRange.to }),
            api.getScore(),
            api.getPatches(),
            api.getAudit(filter),
            api.getPeople().catch(() => null),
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

          const activeWeek = get().selectedWeek;
          const activeTz = get().displayTimeZone;
          const activeRange = weekRange(activeWeek, activeTz);
          const counts = buildScanCounts(scanResult, collectedEvents);
          const doneMachine = completeScanMachine(counts);
          const syncedLoom: SampledLoomResponse = {
            ...loom,
            days:
              activeWeek === scanWeek ? activeRange.days : (get().loom?.days ?? activeRange.days),
            events: activeWeek === scanWeek ? loom.events : (get().loom?.events ?? loom.events),
            violations: scanResult.violations,
            score: score.score,
          };

          set({
            isSampleMode: api.isSampleMode || loom.isSample,
            hasScanned: true,
            sandboxEmpty: false,
            settingsNeedsRescan: false,
            homeWeek: weekContaining(loom.now, activeTz) ?? get().homeWeek,
            loom: syncedLoom,
            peopleById: peopleRes?.people ?? get().peopleById,
            violations: scanResult.violations,
            score,
            patches: orderSampledPatches(currentPatches, scanResult.violations),
            planningPatches: false,
            replanningPatches: false,
            planAnnouncement: "",
            selectedPatchId: null,
            patchNotFoundId: null,
            patchError: null,
            approvedActionIdsByPatchId: {},
            editsByPatchId: {},
            editedPreviewByPatchId: {},
            previewByPatchId: {},
            loadingPreviewId: null,
            previewError: null,
            settleByPatchId: {},
            settleReceiptMsByPatchId: {},
            preparingSendDraftId: null,
            cancellingPatchId: null,
            settleOutcomeMessageByPatchId: {},
            mergingPatchId: null,
            mergeStatus: "idle",
            mergeError: null,
            mergeErrorStatus: null,
            mergeErrorCode: null,
            mergeRecoveryAction: null,
            lastMergeOutcome: null,
            auditEntries: audit.entries,
            chainValid: audit.chainValid,
            firstBrokenSeq: audit.firstBrokenSeq ?? null,
            auditIsSample: audit.isSample,
            loadingAudit: false,
            auditError: null,
            selectedViolationId: null,
            scanStatus: "done",
            scanStepIndex: SCAN_STEPS.length - 1,
            scanSummary: counts,
            scanMachine: doneMachine,
            scanProgressLabel: doneMachine.announcement,
          });
          get().showToast("Scan finished.", "apricot");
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
          set({
            sandboxEmpty: isSandboxEmptyError(error) ? true : get().sandboxEmpty,
            scanStatus: "idle",
            scanStepIndex: null,
            scanProgressLabel: null,
            scanMachine: createIdleScanMachine(),
            scanError: error,
            errorMessage: msg,
            ...buildToastFields(msg, "snag"),
          });
          return false;
        }
      },

      planFixes: async (violationIds) => {
        if (get().planningPatches || get().scanStatus === "scanning") {
          return null;
        }
        const api = getClient();
        set({ planningPatches: true, planAnnouncement: "", planError: null, errorMessage: null });
        try {
          const filter = get().auditActorFilter ?? undefined;
          const [planned, audit] = await Promise.all([
            api.planPatches(violationIds ? { violationIds } : undefined),
            api.getAudit(filter),
          ]);
          const ordered = orderSampledPatches(planned, get().violations);
          const prevApprovals = get().approvedActionIdsByPatchId;
          const nextApprovals: Record<string, string[]> = {};
          for (const patch of ordered) {
            const validIds = new Set(patch.actions.map((a) => a.id));
            const existing = prevApprovals[patch.id];
            if (existing && existing.length > 0) {
              const retained = existing.filter((id) => validIds.has(id));
              if (retained.length > 0) {
                nextApprovals[patch.id] = retained;
              }
            }
          }
          const planSummary = `Planned ${ordered.length} ${ordered.length === 1 ? "fix" : "fixes"} ready to review.`;
          set({
            patches: ordered,
            approvedActionIdsByPatchId: nextApprovals,
            editsByPatchId: {},
            editedPreviewByPatchId: {},
            previewByPatchId: {},
            loadingPreviewId: null,
            previewError: null,
            auditEntries: audit.entries,
            chainValid: audit.chainValid,
            firstBrokenSeq: audit.firstBrokenSeq ?? null,
            auditIsSample: audit.isSample,
            loadingAudit: false,
            auditError: null,
            planningPatches: false,
            planAnnouncement: planSummary,
          });
          get().showToast(planSummary, "apricot");
          return ordered;
        } catch (error) {
          failWith(error, { planningPatches: false, planError: error });
          return null;
        }
      },

      planPatches: async (violationIds) => {
        return get().planFixes(violationIds);
      },

      replanPatches: async (violationIds) => {
        if (get().replanningPatches || get().scanStatus === "scanning") {
          return null;
        }
        const api = getClient();
        previewRequestSeq += 1;
        set({
          replanningPatches: true,
          planningPatches: true,
          planAnnouncement: "",
          errorMessage: null,
          mergeError: null,
          mergeErrorStatus: null,
          mergeErrorCode: null,
          mergeRecoveryAction: null,
        });
        try {
          const replanned = await api.replanPatches(violationIds ? { violationIds } : undefined);
          await syncWorkspaceState(api);
          const ordered = orderSampledPatches(replanned, get().violations);
          const planSummary = `Planned ${ordered.length} ${ordered.length === 1 ? "fix" : "fixes"} ready to review.`;
          set({
            replanningPatches: false,
            planningPatches: false,
            editsByPatchId: {},
            editedPreviewByPatchId: {},
            previewByPatchId: {},
            loadingPreviewId: null,
            previewError: null,
            mergeStatus: "idle",
            planAnnouncement: planSummary,
          });
          return ordered;
        } catch (error) {
          failWith(error, { replanningPatches: false, planningPatches: false });
          return null;
        }
      },

      fetchPatch: async (patchId) => {
        const api = getClient();
        patchFetchSeq += 1;
        const reqId = patchFetchSeq;
        const existing = get().patches.find((p) => p.id === patchId);
        const switchedPatch = get().selectedPatchId !== patchId;

        set((state) => ({
          selectedPatchId: patchId,
          loadingPatchId: existing ? null : patchId,
          patchNotFoundId: null,
          patchError: null,
          revertError: switchedPatch ? null : state.revertError,
          revertErrorCode: switchedPatch ? null : state.revertErrorCode,
          errorMessage: null,
          mergeError: switchedPatch ? null : state.mergeError,
          mergeErrorStatus: switchedPatch ? null : state.mergeErrorStatus,
          mergeErrorCode: switchedPatch ? null : state.mergeErrorCode,
          mergeRecoveryAction: switchedPatch ? null : state.mergeRecoveryAction,
          mergeStatus: switchedPatch
            ? existing?.status === "merging"
              ? "merging"
              : existing?.status === "merged"
                ? "merged"
                : "idle"
            : state.mergeStatus,
        }));

        let siblingFetchError: unknown | null = null;
        let patchPeopleError: unknown | null = null;
        try {
          const range = weekRange(get().selectedWeek);
          const filter = get().auditActorFilter ?? undefined;
          const [patchResult, workspaceResult, peopleRes] = await Promise.all([
            api.getPatch(patchId),
            Promise.all([
              api.getLoom({ from: range.from, to: range.to }),
              api.getScore(),
              api.getPatches(),
              api.getAudit(filter),
            ]).catch((err) => {
              siblingFetchError = err;
              return null;
            }),
            Object.keys(get().peopleById).length === 0
              ? api.getPeople().catch((err) => {
                  patchPeopleError = err;
                  return null;
                })
              : Promise.resolve(null),
          ]);

          if (reqId !== patchFetchSeq) {
            return null;
          }

          const rawAudit = workspaceResult?.[3] ?? null;
          const fetchedList = workspaceResult?.[2] ?? get().patches;
          const mergedMapForSettle = new Map<string, Sampled<ChangeSet>>();
          for (const item of fetchedList) mergedMapForSettle.set(item.id, item);
          mergedMapForSettle.set(patchResult.id, patchResult);
          const settleSnap = await fetchSettleSnapshotForPatches(
            api,
            Array.from(mergedMapForSettle.values()),
            { includePatchIds: new Set([patchResult.id]) }
          );
          if (reqId !== patchFetchSeq) {
            return null;
          }
          const refreshedAudit =
            rawAudit && hasMissingSentAudit(rawAudit, settleSnap.finalizedSendIds)
              ? await api.getAudit(filter).catch(() => rawAudit)
              : rawAudit;
          if (reqId !== patchFetchSeq) {
            return null;
          }

          set((state) => {
            const loom = workspaceResult?.[0] ?? state.loom;
            const score = workspaceResult?.[1] ?? state.score;
            const audit = refreshedAudit ?? undefined;
            const violations =
              loom && loom.violations.length > 0 ? loom.violations : state.violations;
            const mergedMap = new Map<string, Sampled<ChangeSet>>();
            for (const item of workspaceResult?.[2] ?? state.patches) mergedMap.set(item.id, item);
            mergedMap.set(patchResult.id, patchResult);
            const ordered = orderSampledPatches(Array.from(mergedMap.values()), violations);
            const pruned = pruneEditsForPatches(
              ordered,
              state.editsByPatchId,
              state.editedPreviewByPatchId
            );
            const nextOutcome = { ...state.settleOutcomeMessageByPatchId };
            if (patchResult.status === "reverted") {
              delete nextOutcome[patchResult.id];
            }
            const serverIsMerging = patchResult.status === "merging";
            const nextMergingId = serverIsMerging
              ? patchResult.id
              : state.mergingPatchId === patchResult.id
                ? null
                : state.mergingPatchId;
            const nextMergeStatus: MergeStatus = serverIsMerging
              ? "merging"
              : patchResult.status === "merged"
                ? "merged"
                : state.mergeStatus === "rejected" && state.selectedPatchId === patchId
                  ? "rejected"
                  : "idle";
            return {
              isSampleMode: api.isSampleMode || patchResult.isSample,
              hasScanned: true,
              loom: loom ? { ...loom, days: range.days } : state.loom,
              peopleById: peopleRes?.people ?? state.peopleById,
              violations,
              score,
              patches: ordered,
              editsByPatchId: pruned.editsByPatchId,
              editedPreviewByPatchId: pruned.editedPreviewByPatchId,
              settleByPatchId: {
                ...state.settleByPatchId,
                ...settleSnap.settleByPatchId,
              },
              settleReceiptMsByPatchId: {
                ...state.settleReceiptMsByPatchId,
                ...settleSnap.receiptMsByPatchId,
              },
              settleOutcomeMessageByPatchId: nextOutcome,
              auditEntries: audit ? audit.entries : state.auditEntries,
              chainValid: audit ? audit.chainValid : state.chainValid,
              firstBrokenSeq: audit ? (audit.firstBrokenSeq ?? null) : state.firstBrokenSeq,
              auditIsSample: audit ? audit.isSample : state.auditIsSample,
              loadingPatchId: null,
              patchNotFoundId: null,
              patchError: null,
              patchErrorObj: null,
              patchPartialError: siblingFetchError,
              peopleError: peopleRes ? null : (patchPeopleError ?? state.peopleError),
              mergingPatchId: nextMergingId,
              mergeStatus: nextMergeStatus,
            };
          });
          return patchResult;
        } catch (error) {
          if (reqId !== patchFetchSeq) {
            return null;
          }
          if (error instanceof ApiError && error.status === 404) {
            set({
              loadingPatchId: null,
              patchNotFoundId: patchId,
              patchError: null,
            });
            return null;
          }
          const msg = toUserErrorMessage(error);
          set({
            loadingPatchId: null,
            patchNotFoundId: null,
            patchError: msg,
            patchErrorObj: error,
            errorMessage: msg,
          });
          return null;
        }
      },

      fetchPatchPreview: async (patchId, previewOpts) => {
        const api = getClient();
        const cached = get().previewByPatchId[patchId];
        if (!previewOpts?.force && cached) {
          set({ loadingPreviewId: null, previewError: null });
          return cached;
        }
        previewRequestSeq += 1;
        const reqId = previewRequestSeq;
        set({ loadingPreviewId: patchId, previewError: null, previewErrorObj: null });
        try {
          const preview = await api.getPatchPreview(patchId);
          if (reqId !== previewRequestSeq) {
            return null;
          }
          set((state) => {
            const nextStale = { ...state.previewStaleByPatchId };
            delete nextStale[patchId];
            return {
              previewByPatchId: {
                ...state.previewByPatchId,
                [patchId]: preview,
              },
              previewStaleByPatchId: nextStale,
              loadingPreviewId: state.loadingPreviewId === patchId ? null : state.loadingPreviewId,
              previewError: null,
              previewErrorObj: null,
            };
          });
          return preview;
        } catch (error) {
          if (reqId !== previewRequestSeq) {
            return null;
          }
          const msg = toUserErrorMessage(error);
          set((state) => {
            const nextStale = { ...state.previewStaleByPatchId, [patchId]: true };
            if (error instanceof ApiError && error.status === 409) {
              const nextEdits = { ...state.editsByPatchId };
              const nextEditedPreviews = { ...state.editedPreviewByPatchId };
              delete nextEdits[patchId];
              delete nextEditedPreviews[patchId];
              return {
                editsByPatchId: nextEdits,
                editedPreviewByPatchId: nextEditedPreviews,
                previewStaleByPatchId: nextStale,
                loadingPreviewId:
                  state.loadingPreviewId === patchId ? null : state.loadingPreviewId,
                previewError: msg,
                previewErrorObj: error,
              };
            }
            return {
              previewStaleByPatchId: nextStale,
              loadingPreviewId: state.loadingPreviewId === patchId ? null : state.loadingPreviewId,
              previewError: msg,
              previewErrorObj: error,
            };
          });
          return null;
        }
      },

      previewPatchEdits: async (patchId, edits) => {
        const api = getClient();
        try {
          return await api.previewPatchEdits(patchId, { edits });
        } catch (error) {
          if (error instanceof ApiError && error.status === 409) {
            set((state) => {
              const nextEdits = { ...state.editsByPatchId };
              const nextEditedPreviews = { ...state.editedPreviewByPatchId };
              delete nextEdits[patchId];
              delete nextEditedPreviews[patchId];
              return {
                editsByPatchId: nextEdits,
                editedPreviewByPatchId: nextEditedPreviews,
              };
            });
          }
          throw error;
        }
      },

      applyActionEdit: (patchId, actionId, fields, preview) => {
        set((state) => {
          const prevPatchEdits = { ...(state.editsByPatchId[patchId] ?? {}) };
          if (Object.keys(fields).length > 0) {
            prevPatchEdits[actionId] = { ...fields };
          } else {
            delete prevPatchEdits[actionId];
          }

          const nextEditsByPatchId = { ...state.editsByPatchId };
          const nextEditedPreviewByPatchId = { ...state.editedPreviewByPatchId };
          if (Object.keys(prevPatchEdits).length === 0) {
            delete nextEditsByPatchId[patchId];
            delete nextEditedPreviewByPatchId[patchId];
          } else {
            nextEditsByPatchId[patchId] = prevPatchEdits;
            nextEditedPreviewByPatchId[patchId] = preview;
          }

          const currentApprovals = state.approvedActionIdsByPatchId[patchId] ?? [];
          const filteredApprovals = currentApprovals.filter((id) => id !== actionId);
          const nextApprovals = { ...state.approvedActionIdsByPatchId };
          if (filteredApprovals.length > 0) {
            nextApprovals[patchId] = filteredApprovals;
          } else {
            delete nextApprovals[patchId];
          }

          return {
            editsByPatchId: nextEditsByPatchId,
            editedPreviewByPatchId: nextEditedPreviewByPatchId,
            approvedActionIdsByPatchId: nextApprovals,
            ...(state.mergeStatus === "rejected"
              ? {
                  mergeStatus: "idle" as MergeStatus,
                  mergeError: null,
                  mergeErrorStatus: null,
                  mergeErrorCode: null,
                  mergeRecoveryAction: null,
                }
              : {}),
          };
        });
      },

      clearPatchEdits: (patchId) => {
        set((state) => {
          const editedActionIds = new Set(Object.keys(state.editsByPatchId[patchId] ?? {}));
          const nextEditsByPatchId = { ...state.editsByPatchId };
          const nextEditedPreviewByPatchId = { ...state.editedPreviewByPatchId };
          delete nextEditsByPatchId[patchId];
          delete nextEditedPreviewByPatchId[patchId];

          const nextApprovals = { ...state.approvedActionIdsByPatchId };
          if (editedActionIds.size > 0 && nextApprovals[patchId]) {
            const retained = nextApprovals[patchId]!.filter((id) => !editedActionIds.has(id));
            if (retained.length > 0) {
              nextApprovals[patchId] = retained;
            } else {
              delete nextApprovals[patchId];
            }
          }

          return {
            editsByPatchId: nextEditsByPatchId,
            editedPreviewByPatchId: nextEditedPreviewByPatchId,
            approvedActionIdsByPatchId: nextApprovals,
            ...(state.mergeStatus === "rejected"
              ? {
                  mergeStatus: "idle" as MergeStatus,
                  mergeError: null,
                  mergeErrorStatus: null,
                  mergeErrorCode: null,
                  mergeRecoveryAction: null,
                }
              : {}),
          };
        });
      },

      toggleActionApproval: (patchId, actionId, approved) => {
        set((state) => {
          const current = state.approvedActionIdsByPatchId[patchId] ?? [];
          const hasIt = current.includes(actionId);
          const shouldApprove = approved !== undefined ? approved : !hasIt;
          if (shouldApprove === hasIt) {
            return state;
          }
          const nextList = shouldApprove
            ? [...current, actionId]
            : current.filter((id) => id !== actionId);
          return {
            approvedActionIdsByPatchId: {
              ...state.approvedActionIdsByPatchId,
              [patchId]: nextList,
            },
            ...(state.mergeStatus === "rejected"
              ? {
                  mergeStatus: "idle" as MergeStatus,
                  mergeError: null,
                  mergeErrorStatus: null,
                  mergeErrorCode: null,
                  mergeRecoveryAction: null,
                }
              : {}),
          };
        });
      },

      mergePatch: async (patchId, req) => {
        if (get().mergingPatchId !== null) {
          return false;
        }
        const api = getClient();
        mergeRequestSeq += 1;
        const reqSeq = mergeRequestSeq;
        previewRequestSeq += 1;

        const targetPatch = get().patches.find((p) => p.id === patchId);
        const scoreBefore =
          get().score?.score ??
          get().editedPreviewByPatchId[patchId]?.verification.scoreBefore ??
          targetPatch?.verification.scoreBefore ??
          43;
        const prevOpenCount = get().violations.filter(
          (v) => v.status === "open" || v.status === "patched"
        ).length;

        const effectiveApprovals =
          req?.approvedActionIds ?? get().approvedActionIdsByPatchId[patchId] ?? [];
        const storedEdits = get().editsByPatchId[patchId];
        const effectiveEdits =
          req?.edits !== undefined
            ? req.edits
            : storedEdits && Object.keys(storedEdits).length > 0
              ? storedEdits
              : undefined;
        const payload: MergePatchRequest =
          effectiveEdits !== undefined
            ? { approvedActionIds: [...effectiveApprovals], edits: effectiveEdits }
            : { approvedActionIds: [...effectiveApprovals] };

        clearToastTimer();
        set({
          mergingPatchId: patchId,
          mergeStatus: "merging",
          mergeError: null,
          mergeErrorStatus: null,
          mergeErrorCode: null,
          mergeRecoveryAction: null,
          revertError: null,
          revertErrorCode: null,
          errorMessage: null,
          toast: null,
          toastRoute: null,
        });

        try {
          const result = await api.mergePatch(patchId, payload);
          if (reqSeq !== mergeRequestSeq) {
            return false;
          }

          if (result.status !== "merged") {
            await syncWorkspaceState(api).catch(() => undefined);
            if (reqSeq !== mergeRequestSeq) {
              return false;
            }
            const failMsg =
              "Merge failed and changes were undone automatically. Nothing was changed.";
            clearToastTimer();
            set({
              mergingPatchId: null,
              mergeStatus: "rejected",
              mergeError: failMsg,
              mergeErrorStatus: null,
              mergeErrorCode: "MERGE_FAILED",
              mergeRecoveryAction: "plan-again",
              errorMessage: failMsg,
              toast: null,
              toastRoute: null,
            });
            return false;
          }

          // Clear pending edits, approvals, and stale previews for other patches before replanning,
          // while preserving this patch's merged "After" preview for the merged summary view.
          set((state) => {
            const mergedPreviewSnapshot =
              state.editedPreviewByPatchId[patchId] ?? state.previewByPatchId[patchId] ?? null;
            const nextEdits = { ...state.editsByPatchId };
            const nextEditedPreviews = { ...state.editedPreviewByPatchId };
            const nextApprovals = { ...state.approvedActionIdsByPatchId };
            delete nextEdits[patchId];
            delete nextEditedPreviews[patchId];
            delete nextApprovals[patchId];
            return {
              patches: state.patches.map((patch) =>
                patch.id === patchId
                  ? { ...patch, status: result.status, actions: result.actions }
                  : patch
              ),
              editsByPatchId: nextEdits,
              editedPreviewByPatchId: nextEditedPreviews,
              approvedActionIdsByPatchId: nextApprovals,
              previewByPatchId: mergedPreviewSnapshot ? { [patchId]: mergedPreviewSnapshot } : {},
              loadingPreviewId: null,
              previewError: null,
            };
          });

          const replanned = await api.replanPatches().catch(() => null);
          if (reqSeq !== mergeRequestSeq) {
            return false;
          }

          const [settleResult] = await Promise.all([
            api
              .getPatchSettle(patchId)
              .then((items) => ({ items, receiptMs: monotonicNow() }))
              .catch(() => ({
                items: [] as Sampled<SettleSendStatus>[],
                receiptMs: monotonicNow(),
              })),
            syncWorkspaceState(api, undefined, undefined, {
              skipSettlePatchIds: new Set([patchId]),
            }),
          ]);
          if (reqSeq !== mergeRequestSeq) {
            return false;
          }

          const liveScore = get().score?.score ?? scoreBefore;
          const nextOpenCount = get().violations.filter(
            (v) => v.status === "open" || v.status === "patched"
          ).length;
          const snagsResolved =
            prevOpenCount > 0
              ? Math.max(0, prevOpenCount - nextOpenCount)
              : (targetPatch?.verification.resolves.length ?? 0);

          const proposedPool = (
            replanned ?? get().patches.filter((p) => p.status === "proposed")
          ).filter((p) => p.status === "proposed");
          const orderedNext = orderPatchesInPlanOrder(proposedPool);
          const nextFixId = orderedNext[0]?.id ?? null;
          const snagNoun = snagsResolved === 1 ? "fewer snag" : "fewer snags";
          const outcomeMessage = `Merged. Your week now has ${snagsResolved} ${snagNoun}. Score ${scoreBefore} to ${liveScore}.`;

          clearToastTimer();
          set((state) => {
            const nextOutcome = { ...state.settleOutcomeMessageByPatchId };
            delete nextOutcome[patchId];
            return {
              mergingPatchId: null,
              mergeStatus: "merged",
              mergeError: null,
              mergeErrorStatus: null,
              mergeErrorCode: null,
              mergeRecoveryAction: null,
              toast: null,
              toastRoute: null,
              settleByPatchId: {
                ...state.settleByPatchId,
                [patchId]: settleResult.items,
              },
              settleReceiptMsByPatchId: {
                ...state.settleReceiptMsByPatchId,
                [patchId]: settleResult.receiptMs,
              },
              settleOutcomeMessageByPatchId: nextOutcome,
              lastMergeOutcome: {
                patchId,
                status: result.status,
                scoreBefore,
                scoreAfter: liveScore,
                snagsResolved,
                nextFixId,
                replannedCount: orderedNext.length,
                message: outcomeMessage,
              },
            };
          });
          return true;
        } catch (error) {
          if (reqSeq !== mergeRequestSeq) {
            return false;
          }
          const classified = classifyMergeError(error);
          clearToastTimer();
          set({
            mergingPatchId: null,
            mergeStatus: "rejected",
            mergeError: classified.message,
            mergeErrorStatus: classified.status,
            mergeErrorCode: classified.code,
            mergeRecoveryAction: classified.recovery,
            errorMessage: classified.message,
            toast: null,
            toastRoute: null,
          });
          return false;
        }
      },

      revertPatch: async (patchId) => {
        if (get().revertingPatchId !== null || get().cancellingPatchId !== null) {
          return false;
        }
        const api = getClient();
        clearToastTimer();
        set({
          revertingPatchId: patchId,
          revertError: null,
          revertErrorCode: null,
          errorMessage: null,
          toast: null,
          toastRoute: null,
        });
        try {
          const result = await api.revertPatch(patchId);
          set((state) => {
            const nextSettle = { ...state.settleByPatchId };
            const nextReceipt = { ...state.settleReceiptMsByPatchId };
            const nextOutcome = { ...state.settleOutcomeMessageByPatchId };
            delete nextSettle[patchId];
            delete nextReceipt[patchId];
            delete nextOutcome[patchId];
            return {
              patches: state.patches.map((patch) =>
                patch.id === patchId ? { ...patch, status: result.status } : patch
              ),
              settleByPatchId: nextSettle,
              settleReceiptMsByPatchId: nextReceipt,
              settleOutcomeMessageByPatchId: nextOutcome,
            };
          });
          await api.replanPatches().catch(() => null);
          await syncWorkspaceState(api, undefined, undefined, {
            skipSettlePatchIds: new Set([patchId]),
          });
          const onPatchRoute = get().activeRoute?.startsWith("/app/patch/") ?? false;
          set((state) => ({
            revertingPatchId: null,
            revertError: null,
            revertErrorCode: null,
            mergeStatus:
              state.selectedPatchId === patchId || state.lastMergeOutcome?.patchId === patchId
                ? "idle"
                : state.mergeStatus,
            lastMergeOutcome:
              state.lastMergeOutcome?.patchId === patchId ? null : state.lastMergeOutcome,
            editsByPatchId: {},
            editedPreviewByPatchId: {},
            previewByPatchId: {},
            loadingPreviewId: null,
            previewError: null,
          }));
          if (!onPatchRoute) {
            get().showToast("Changes undone with the seam ripper.", "apricot");
          }
          return true;
        } catch (error) {
          if (isSettleAlreadySentError(error)) {
            const [freshSettle] = await Promise.all([
              api.getPatchSettle(patchId).catch(() => null),
              syncWorkspaceState(api).catch(() => null),
            ]);
            const receiptMs = monotonicNow();
            set((state) => {
              const existingSettle = state.settleByPatchId[patchId] ?? [];
              const nextSettleForPatch =
                freshSettle && freshSettle.length > 0
                  ? freshSettle
                  : existingSettle.map((item) => ({
                      ...item,
                      state: "sent" as const,
                      remainingSeconds: 0,
                    }));
              return {
                settleByPatchId: {
                  ...state.settleByPatchId,
                  [patchId]: nextSettleForPatch,
                },
                settleReceiptMsByPatchId: {
                  ...state.settleReceiptMsByPatchId,
                  [patchId]: receiptMs,
                },
                settleOutcomeMessageByPatchId: {
                  ...state.settleOutcomeMessageByPatchId,
                  [patchId]: SETTLE_ALREADY_SENT_MESSAGE,
                },
                revertingPatchId: null,
                revertError: SETTLE_ALREADY_SENT_MESSAGE,
                revertErrorCode: "SETTLE_ALREADY_SENT",
                errorMessage: null,
              };
            });
            return false;
          }
          const msg = toUserErrorMessage(error);
          const code = error instanceof ApiError ? error.code : null;
          failWith(error, {
            revertingPatchId: null,
            revertError: msg,
            revertErrorCode: code,
            revertFailedPatchId: patchId,
          });
          return false;
        }
      },

      prepareSendPatch: async (draftId) => {
        if (get().preparingSendDraftId !== null) {
          return null;
        }
        const api = getClient();
        set({ preparingSendDraftId: draftId, prepareSendError: null, errorMessage: null });
        try {
          const created = await api.createSendPatch(draftId);
          const filter = get().auditActorFilter ?? undefined;
          const [fetchedPatches, audit] = await Promise.all([
            api.getPatches().catch(() => null),
            api.getAudit(filter).catch(() => null),
          ]);
          set((state) => {
            const baseList = fetchedPatches ?? state.patches;
            const byId = new Map<string, Sampled<ChangeSet>>();
            for (const item of baseList) byId.set(item.id, item);
            byId.set(created.id, created);
            const ordered = orderSampledPatches(Array.from(byId.values()), state.violations);
            return {
              patches: ordered,
              preparingSendDraftId: null,
              ...(audit
                ? {
                    auditEntries: audit.entries,
                    chainValid: audit.chainValid,
                    firstBrokenSeq: audit.firstBrokenSeq ?? null,
                    auditIsSample: audit.isSample,
                  }
                : {}),
            };
          });
          return created;
        } catch (error) {
          failWith(error, {
            preparingSendDraftId: null,
            prepareSendError: { draftId, error },
          });
          return null;
        }
      },

      fetchPatchSettle: async (patchId) => {
        const api = getClient();
        try {
          const items = await api.getPatchSettle(patchId);
          const receiptMs = monotonicNow();
          const hadSent =
            get().settleByPatchId[patchId]?.some((item) => item.state === "sent") ?? false;
          const hasSentNow = items.some((item) => item.state === "sent");
          const audit =
            hasSentNow && !hadSent
              ? await api.getAudit(get().auditActorFilter ?? undefined).catch(() => null)
              : null;
          set((state) => {
            const nextSettleErrors = { ...state.settleErrorByPatchId };
            delete nextSettleErrors[patchId];
            return {
              settleByPatchId: {
                ...state.settleByPatchId,
                [patchId]: items,
              },
              settleReceiptMsByPatchId: {
                ...state.settleReceiptMsByPatchId,
                [patchId]: receiptMs,
              },
              settleErrorByPatchId: nextSettleErrors,
              ...(audit
                ? {
                    auditEntries: audit.entries,
                    chainValid: audit.chainValid,
                    firstBrokenSeq: audit.firstBrokenSeq ?? null,
                    auditIsSample: audit.isSample,
                  }
                : {}),
            };
          });
          return items;
        } catch (error) {
          set((state) => ({
            settleErrorByPatchId: {
              ...state.settleErrorByPatchId,
              [patchId]: error,
            },
          }));
          failWith(error);
          return [];
        }
      },

      cancelScheduledSend: async (patchId) => {
        if (get().cancellingPatchId !== null || get().revertingPatchId !== null) {
          return false;
        }
        const api = getClient();
        set({ cancellingPatchId: patchId, errorMessage: null });
        try {
          const result = await api.revertPatch(patchId);
          const [freshSettle] = await Promise.all([
            api.getPatchSettle(patchId).catch(() => null),
            syncWorkspaceState(api, undefined, undefined, {
              skipSettlePatchIds: new Set([patchId]),
            }),
          ]);
          const receiptMs = monotonicNow();
          set((state) => {
            const existingSettle = state.settleByPatchId[patchId] ?? [];
            const nextSettleForPatch =
              freshSettle && freshSettle.length > 0
                ? freshSettle
                : existingSettle.map((item) => ({
                    ...item,
                    state: "cancelled" as const,
                    remainingSeconds: 0,
                  }));
            const nextOutcome = { ...state.settleOutcomeMessageByPatchId };
            delete nextOutcome[patchId];
            return {
              patches: state.patches.map((patch) =>
                patch.id === patchId ? { ...patch, status: result.status } : patch
              ),
              settleByPatchId: {
                ...state.settleByPatchId,
                [patchId]: nextSettleForPatch,
              },
              settleReceiptMsByPatchId: {
                ...state.settleReceiptMsByPatchId,
                [patchId]: receiptMs,
              },
              settleOutcomeMessageByPatchId: nextOutcome,
              cancellingPatchId: null,
              errorMessage: null,
              editsByPatchId: {},
              editedPreviewByPatchId: {},
              previewByPatchId: {},
              loadingPreviewId: null,
              previewError: null,
            };
          });
          return true;
        } catch (error) {
          if (isSettleAlreadySentError(error)) {
            const [freshSettle] = await Promise.all([
              api.getPatchSettle(patchId).catch(() => null),
              syncWorkspaceState(api, undefined, undefined, {
                skipSettlePatchIds: new Set([patchId]),
              }).catch(() => null),
            ]);
            const receiptMs = monotonicNow();
            set((state) => {
              const existingSettle = state.settleByPatchId[patchId] ?? [];
              const nextSettleForPatch =
                freshSettle && freshSettle.length > 0
                  ? freshSettle
                  : existingSettle.map((item) => ({
                      ...item,
                      state: "sent" as const,
                      remainingSeconds: 0,
                    }));
              return {
                settleByPatchId: {
                  ...state.settleByPatchId,
                  [patchId]: nextSettleForPatch,
                },
                settleReceiptMsByPatchId: {
                  ...state.settleReceiptMsByPatchId,
                  [patchId]: receiptMs,
                },
                settleOutcomeMessageByPatchId: {
                  ...state.settleOutcomeMessageByPatchId,
                  [patchId]: SETTLE_ALREADY_SENT_MESSAGE,
                },
                cancellingPatchId: null,
                errorMessage: null,
              };
            });
            return false;
          }
          failWith(error, { cancellingPatchId: null });
          return false;
        }
      },

      refreshSettle: async (patchId) => {
        return get().fetchPatchSettle(patchId);
      },

      loadAudit: async (actor = get().auditActorFilter) => {
        const api = getClient();
        auditRequestSeq += 1;
        const reqId = auditRequestSeq;
        set({
          auditActorFilter: actor ?? null,
          loadingAudit: true,
          auditError: null,
          auditErrorObj: null,
          auditPartialError: null,
          errorMessage: null,
        });
        try {
          let auditPeopleError: unknown | null = null;
          let auditSiblingError: unknown | null = null;
          const range = weekRange(get().selectedWeek);
          const [audit, peopleRes, patchesRes, loomRes, scoreRes] = await Promise.all([
            api.getAudit(actor ?? undefined),
            Object.keys(get().peopleById).length === 0
              ? api.getPeople().catch((err) => {
                  auditPeopleError = err;
                  return null;
                })
              : Promise.resolve(null),
            get().patches.length === 0
              ? api.getPatches().catch((err) => {
                  auditSiblingError = auditSiblingError ?? err;
                  return null;
                })
              : Promise.resolve(null),
            get().violations.length === 0
              ? api.getLoom({ from: range.from, to: range.to }).catch((err) => {
                  auditSiblingError = auditSiblingError ?? err;
                  return null;
                })
              : Promise.resolve(null),
            get().score === null
              ? api.getScore().catch((err) => {
                  auditSiblingError = auditSiblingError ?? err;
                  return null;
                })
              : Promise.resolve(null),
          ]);
          if (reqId !== auditRequestSeq) {
            return;
          }
          const currentViolations =
            loomRes && (loomRes.violations.length > 0 || loomRes.commitments.length > 0)
              ? loomRes.violations
              : get().violations;
          const nextPatches = patchesRes
            ? orderSampledPatches(patchesRes, currentViolations)
            : get().patches;
          const settleSnap =
            Object.keys(get().settleByPatchId).length === 0 && nextPatches.length > 0
              ? await fetchSettleSnapshotForPatches(api, nextPatches).catch(() => null)
              : null;
          if (reqId !== auditRequestSeq) {
            return;
          }
          set((state) => ({
            auditEntries: audit.entries,
            chainValid: audit.chainValid,
            firstBrokenSeq: audit.firstBrokenSeq ?? null,
            auditIsSample: audit.isSample,
            isSampleMode: api.isSampleMode || audit.isSample,
            peopleById: peopleRes?.people ?? state.peopleById,
            peopleError: peopleRes ? null : (auditPeopleError ?? state.peopleError),
            violations: currentViolations,
            patches: nextPatches,
            score: scoreRes ?? state.score,
            loom: loomRes ? { ...loomRes, days: range.days } : state.loom,
            settleByPatchId: settleSnap
              ? { ...state.settleByPatchId, ...settleSnap.settleByPatchId }
              : state.settleByPatchId,
            settleReceiptMsByPatchId: settleSnap
              ? { ...state.settleReceiptMsByPatchId, ...settleSnap.receiptMsByPatchId }
              : state.settleReceiptMsByPatchId,
            loadingAudit: false,
            auditError: null,
            auditErrorObj: null,
            auditPartialError: auditSiblingError,
          }));
        } catch (error) {
          if (reqId !== auditRequestSeq) {
            return;
          }
          set({
            loadingAudit: false,
            auditError: toUserErrorMessage(error),
            auditErrorObj: error,
          });
        }
      },

      retryPeople: async () => {
        const api = getClient();
        try {
          const peopleRes = await api.getPeople();
          set({
            peopleById: peopleRes.people,
            peopleError: null,
          });
          return true;
        } catch (error) {
          set({ peopleError: error });
          return false;
        }
      },

      loadSettings: async (options) => {
        const api = getClient();
        if (!options?.force && get().settings !== null && !get().settingsStale) {
          return get().settings;
        }
        set({ loadingSettings: true, settingsErrorObj: null });
        try {
          const loaded = await api.getSettings();
          set({
            settings: loaded,
            displayTimeZone: loaded.timezone || DISPLAY_TZ,
            isSampleMode: api.isSampleMode || loaded.isSample,
            loadingSettings: false,
            settingsStale: false,
            settingsErrorObj: null,
          });
          return loaded;
        } catch (error) {
          set((state) => ({
            loadingSettings: false,
            displayTimeZone: state.settings?.timezone ?? DISPLAY_TZ,
            settingsStale: true,
            settingsErrorObj: error,
          }));
          return null;
        }
      },

      saveSettings: async (patch) => {
        const api = getClient();
        set({ savingSettings: true, settingsErrorObj: null });
        try {
          const updated = await api.updateSettings(patch);
          set((state) => {
            const supersededSet = new Set(updated.supersededPatchIds);
            const nextPatches =
              supersededSet.size > 0
                ? state.patches.map((p) =>
                    supersededSet.has(p.id) ? { ...p, status: "superseded" as const } : p
                  )
                : state.patches;
            const nextHomeWeek = state.loom?.now
              ? (weekContaining(state.loom.now, updated.timezone) ?? state.homeWeek)
              : state.homeWeek;
            return {
              settings: updated,
              displayTimeZone: updated.timezone || DISPLAY_TZ,
              homeWeek: nextHomeWeek,
              patches: nextPatches,
              savingSettings: false,
              settingsStale: false,
              settingsErrorObj: null,
              settingsNeedsRescan: updated.rulesChanged ? true : state.settingsNeedsRescan,
            };
          });
          return updated;
        } catch (error) {
          set({ savingSettings: false, settingsErrorObj: error });
          throw error;
        }
      },

      resetSettingsToDefaults: async () => {
        const api = getClient();
        set({ savingSettings: true, settingsErrorObj: null });
        try {
          const reset = await api.resetSettings();
          set((state) => {
            const supersededSet = new Set(reset.supersededPatchIds);
            const nextPatches =
              supersededSet.size > 0
                ? state.patches.map((p) =>
                    supersededSet.has(p.id) ? { ...p, status: "superseded" as const } : p
                  )
                : state.patches;
            const nextHomeWeek = state.loom?.now
              ? (weekContaining(state.loom.now, reset.timezone) ?? state.homeWeek)
              : state.homeWeek;
            return {
              settings: reset,
              displayTimeZone: reset.timezone || DISPLAY_TZ,
              homeWeek: nextHomeWeek,
              patches: nextPatches,
              savingSettings: false,
              settingsStale: false,
              settingsErrorObj: null,
              settingsNeedsRescan: reset.rulesChanged ? true : state.settingsNeedsRescan,
            };
          });
          return reset;
        } catch (error) {
          set({ savingSettings: false, settingsErrorObj: error });
          throw error;
        }
      },

      clearSettingsNeedsRescan: () => set({ settingsNeedsRescan: false }),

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
            firstBrokenSeq: audit.firstBrokenSeq ?? null,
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
