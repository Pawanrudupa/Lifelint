"use client";

import React, { useEffect, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import type { ChangeSet, EditableFields, PatchAction } from "@contracts/types";
import { CareLabel } from "@/components/CareLabel";
import { SnagKnotMark } from "@/components/RisoIllustrations";
import { ActionEditDialog } from "@/components/app/ActionEditDialog";
import { AppShell } from "@/components/app/AppShell";
import { PatchMergePanel } from "@/components/app/PatchMergePanel";
import { PatchWeekPreview } from "@/components/app/PatchWeekPreview";
import { StitchPlan } from "@/components/app/StitchPlan";
import {
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  OfflineBanner,
  StaleBanner,
} from "@/components/app/states";
import type { MergeRecoveryAction } from "@/lib/api";
import {
  HEALED_SETTLE_MS,
  WAITING_SERVER_DELAY_MS,
  formatNeedsApprovalMessage,
  getMergeStepIntervalMs,
  type MergeVisualPhase,
  type UndoVisualPhase,
} from "@/lib/merge-animation";
import { applyEditsToAction, isActionEditable } from "@/lib/patch-edits";
import {
  describePatchPlanPosition,
  getSupersededRedirectTarget,
  orderPatchActions,
  orderPatchesInPlanOrder,
} from "@/lib/patch-text";
import { getCounterpartyForViolation } from "@/lib/people";
import { orderSnags } from "@/lib/snags";
import { SETTLE_SENT_MESSAGE, isSendPatch } from "@/lib/settle";
import { useOnlineStatus } from "@/lib/useOnlineStatus";
import {
  PLAIN_PARTIAL_NAMES_MESSAGE,
  describePlainError,
  isNetworkError,
  plainMessage,
} from "@/lib/view-state";
import { weekContaining } from "@/lib/weeks";
import { useLoomStore } from "@/store/loomStore";

const EMPTY_APPROVALS: readonly string[] = [];
const EMPTY_EDITS: Record<string, EditableFields> = {};

interface LocalMergeAnimState {
  patchId: string;
  phase: "stepping" | "holding" | "healed" | "settled";
  stepIndex: number;
  waitingForServer: boolean;
}

interface LocalUndoAnimState {
  patchId: string;
  phase: "unpicking" | "holding" | "unpicked" | "settled";
  stepIndex: number;
  waitingForServer: boolean;
}

export interface SupersededPatchNoticeProps {
  patch: ChangeSet;
  patches: readonly ChangeSet[];
  isSampleMode?: boolean;
  headingRef?: React.RefObject<HTMLHeadingElement | null>;
}

export function SupersededPatchNotice({
  patch,
  patches,
  isSampleMode = false,
  headingRef,
}: SupersededPatchNoticeProps) {
  const supersededTarget = getSupersededRedirectTarget(patch, patches);
  const supersededTargetPosition = useMemo(() => {
    if (!supersededTarget) return null;
    const proposed = orderPatchesInPlanOrder(patches.filter((p) => p.status === "proposed"));
    return describePatchPlanPosition(supersededTarget, proposed);
  }, [patches, supersededTarget]);

  return (
    <section
      data-testid="patch-superseded"
      className="rounded-xl border-2 border-ink bg-paper p-6 shadow-print"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <CareLabel tone="apricot">REPLACED PLAN</CareLabel>
        {isSampleMode ? <span className="font-mono text-xs text-ink/80">Sandbox</span> : null}
      </div>
      <h1
        ref={headingRef}
        tabIndex={-1}
        className="mt-4 font-serif text-3xl leading-tight text-ink outline-none sm:text-4xl"
      >
        This fix was replaced by a new plan
      </h1>
      <p className="mt-2 max-w-[60ch] text-[15px] text-ink/85">
        Another merged fix changed your week, so &ldquo;{patch.title}&rdquo; is out of date and
        cannot be stitched. Continue with the new plan built from your current week.
      </p>
      <div className="mt-5 flex min-w-0 flex-wrap items-center gap-3">
        {supersededTarget ? (
          <Link
            href={`/app/patch/${encodeURIComponent(supersededTarget.id)}`}
            data-testid="superseded-next-fix-link"
            className="tactile-btn tactile-btn-primary tactile-btn-wrap text-left"
          >
            {supersededTargetPosition
              ? `Go to new ${supersededTargetPosition.positionLabel}: ${supersededTarget.title}`
              : `Go to new first fix: ${supersededTarget.title}`}
          </Link>
        ) : null}
        <Link href="/app" className="stitched-link text-[15px] font-semibold text-ink">
          Back to Week Loom
        </Link>
      </div>
    </section>
  );
}

export function AppPatchView({ patchId }: { patchId: string }) {
  const router = useRouter();
  const loom = useLoomStore((s) => s.loom);
  const peopleById = useLoomStore((s) => s.peopleById);
  const violations = useLoomStore((s) => s.violations);
  const patches = useLoomStore((s) => s.patches);
  const loadingPatchId = useLoomStore((s) => s.loadingPatchId);
  const patchNotFoundId = useLoomStore((s) => s.patchNotFoundId);
  const patchError = useLoomStore((s) => s.patchError);
  const patchErrorObj = useLoomStore((s) => s.patchErrorObj);
  const patchPartialError = useLoomStore((s) => s.patchPartialError);
  const peopleError = useLoomStore((s) => s.peopleError);
  const preview = useLoomStore((s) => s.previewByPatchId[patchId] ?? null);
  const editedPreview = useLoomStore((s) => s.editedPreviewByPatchId[patchId] ?? null);
  const patchEdits = useLoomStore((s) => s.editsByPatchId[patchId] ?? EMPTY_EDITS);
  const loadingPreview = useLoomStore((s) => s.loadingPreviewId === patchId);
  const previewError = useLoomStore((s) => s.previewError);
  const previewErrorObj = useLoomStore((s) => s.previewErrorObj);
  const previewStaleByPatchId = useLoomStore((s) => s.previewStaleByPatchId);
  const settleErrorByPatchId = useLoomStore((s) => s.settleErrorByPatchId);
  const retryPeople = useLoomStore((s) => s.retryPeople);
  const displayTimeZone = useLoomStore((s) => s.displayTimeZone);
  const loadSettings = useLoomStore((s) => s.loadSettings);
  const isSampleMode = useLoomStore((s) => s.isSampleMode);
  const approvedActionIds = useLoomStore(
    (s) => s.approvedActionIdsByPatchId[patchId] ?? EMPTY_APPROVALS
  );
  const mergingPatchId = useLoomStore((s) => s.mergingPatchId);
  const mergeStatus = useLoomStore((s) => s.mergeStatus);
  const mergeError = useLoomStore((s) => s.mergeError);
  const mergeErrorCode = useLoomStore((s) => s.mergeErrorCode);
  const mergeRecoveryAction = useLoomStore((s) => s.mergeRecoveryAction);
  const lastMergeOutcome = useLoomStore((s) => s.lastMergeOutcome);
  const fetchPatch = useLoomStore((s) => s.fetchPatch);
  const fetchPatchPreview = useLoomStore((s) => s.fetchPatchPreview);
  const previewPatchEdits = useLoomStore((s) => s.previewPatchEdits);
  const applyActionEdit = useLoomStore((s) => s.applyActionEdit);
  const clearPatchEdits = useLoomStore((s) => s.clearPatchEdits);
  const toggleActionApproval = useLoomStore((s) => s.toggleActionApproval);
  const mergePatch = useLoomStore((s) => s.mergePatch);
  const replanPatches = useLoomStore((s) => s.replanPatches);
  const settleByPatchId = useLoomStore((s) => s.settleByPatchId);
  const settleReceiptMsByPatchId = useLoomStore((s) => s.settleReceiptMsByPatchId);
  const settleOutcomeMessageByPatchId = useLoomStore((s) => s.settleOutcomeMessageByPatchId);
  const preparingSendDraftId = useLoomStore((s) => s.preparingSendDraftId);
  const cancellingPatchId = useLoomStore((s) => s.cancellingPatchId);
  const revertingPatchId = useLoomStore((s) => s.revertingPatchId);
  const revertError = useLoomStore((s) => s.revertError);
  const revertErrorCode = useLoomStore((s) => s.revertErrorCode);
  const revertPatch = useLoomStore((s) => s.revertPatch);
  const clearRevertError = useLoomStore((s) => s.clearRevertError);
  const prepareSendPatch = useLoomStore((s) => s.prepareSendPatch);
  const fetchPatchSettle = useLoomStore((s) => s.fetchPatchSettle);
  const cancelScheduledSend = useLoomStore((s) => s.cancelScheduledSend);

  const isOnline = useOnlineStatus();
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const patchErrorRef = useRef<HTMLDivElement | null>(null);
  const [editingTarget, setEditingTarget] = useState<{
    action: PatchAction;
    triggerEl: HTMLElement | null;
  } | null>(null);
  const [reducedMotion, setReducedMotion] = useState(false);
  const [localAnim, setLocalAnim] = useState<LocalMergeAnimState | null>(null);
  const [localUndoAnim, setLocalUndoAnim] = useState<LocalUndoAnimState | null>(null);
  const [approvalBlockedMessage, setApprovalBlockedMessage] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const mergeLockRef = useRef(false);
  const currentStepIdxRef = useRef(0);
  const serverOutcomeRef = useRef<"idle" | "pending" | "merged" | "rejected">("idle");
  const healedStartedRef = useRef(false);
  const stepTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const waitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const undoLockRef = useRef(false);
  const undoStepIdxRef = useRef(0);
  const undoOutcomeRef = useRef<"idle" | "pending" | "reverted" | "rejected">("idle");
  const unpickedStartedRef = useRef(false);
  const undoStepTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const undoWaitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const undoSettleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearMergeTimers = () => {
    if (stepTimerRef.current !== null) {
      clearTimeout(stepTimerRef.current);
      stepTimerRef.current = null;
    }
    if (waitTimerRef.current !== null) {
      clearTimeout(waitTimerRef.current);
      waitTimerRef.current = null;
    }
    if (settleTimerRef.current !== null) {
      clearTimeout(settleTimerRef.current);
      settleTimerRef.current = null;
    }
  };

  const clearUndoTimers = () => {
    if (undoStepTimerRef.current !== null) {
      clearTimeout(undoStepTimerRef.current);
      undoStepTimerRef.current = null;
    }
    if (undoWaitTimerRef.current !== null) {
      clearTimeout(undoWaitTimerRef.current);
      undoWaitTimerRef.current = null;
    }
    if (undoSettleTimerRef.current !== null) {
      clearTimeout(undoSettleTimerRef.current);
      undoSettleTimerRef.current = null;
    }
  };

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
      clearMergeTimers();
      clearUndoTimers();
    };
  }, []);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") {
      return;
    }
    const mq = window.matchMedia("(prefers-reduced-motion: reduce)");
    const sync = () => setReducedMotion(mq.matches);
    sync();
    if (typeof mq.addEventListener === "function") {
      mq.addEventListener("change", sync);
      return () => mq.removeEventListener("change", sync);
    }
    return;
  }, []);

  const patch = useMemo(
    () => patches.find((item) => item.id === patchId) ?? null,
    [patches, patchId]
  );

  useEffect(() => {
    clearMergeTimers();
    clearUndoTimers();
    mergeLockRef.current = false;
    currentStepIdxRef.current = 0;
    serverOutcomeRef.current = "idle";
    healedStartedRef.current = false;
    undoLockRef.current = false;
    undoStepIdxRef.current = 0;
    undoOutcomeRef.current = "idle";
    unpickedStartedRef.current = false;
    setLocalAnim(null);
    setLocalUndoAnim(null);
    setApprovalBlockedMessage(null);
    void fetchPatch(patchId);
  }, [fetchPatch, patchId]);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  const patchIdToPreview = patch?.id ?? null;
  const patchStatusToPreview = patch?.status ?? null;
  useEffect(() => {
    if (patchIdToPreview && patchStatusToPreview === "proposed") {
      void fetchPatchPreview(patchIdToPreview);
    }
  }, [fetchPatchPreview, patchIdToPreview, patchStatusToPreview]);

  const isNotFound = patch === null && patchNotFoundId === patchId;
  const isError = patch === null && patchError !== null && !isNotFound;
  const showSkeleton = patch === null && !isNotFound && !isError && loadingPatchId !== null;
  const showOffline = isError && (!isOnline || isNetworkError(patchErrorObj ?? patchError));

  const readyToFocus = patch !== null || isNotFound;
  useEffect(() => {
    if (isError) {
      patchErrorRef.current?.focus({ preventScroll: true });
    } else if (readyToFocus) {
      headingRef.current?.focus({ preventScroll: true });
    }
  }, [readyToFocus, patch?.id, isNotFound, isError]);

  useEffect(() => {
    if (patch) {
      document.title = `Fix: ${patch.title} · Lifelint`;
    } else if (isNotFound) {
      document.title = "Fix not found · Lifelint";
    } else {
      document.title = "Review fix · Lifelint";
    }
  }, [isNotFound, patch]);

  const hasEdits = Boolean(editedPreview && Object.keys(patchEdits).length > 0);
  const activePreview = hasEdits ? editedPreview : preview;
  const effectiveVerification =
    hasEdits && editedPreview ? editedPreview.verification : (patch?.verification ?? null);

  const orderedSnags = useMemo(() => orderSnags(violations), [violations]);
  const resolvedItems = useMemo(() => {
    if (!patch || !effectiveVerification) return [];
    return effectiveVerification.resolves.map((violationId) => {
      const matched = orderedSnags.find((s) => s.violation.id === violationId) ?? null;
      const snagWeek = matched?.violation.dueAt
        ? weekContaining(matched.violation.dueAt, displayTimeZone)
        : null;
      const params = new URLSearchParams();
      if (snagWeek) params.set("week", snagWeek);
      params.set("violation", violationId);
      return {
        id: violationId,
        number: matched?.number ?? null,
        title: matched?.violation.title ?? "Flagged commitment snag",
        severity: matched?.violation.severity ?? null,
        counterpartyName: matched
          ? getCounterpartyForViolation(matched.violation, loom?.commitments, peopleById)
          : null,
        href: `/app?${params.toString()}`,
      };
    });
  }, [displayTimeZone, effectiveVerification, loom?.commitments, orderedSnags, patch, peopleById]);

  const rationales = useMemo(() => {
    if (!patch) return [];
    return orderPatchActions(patch.actions)
      .map((a) => a.rationale.trim())
      .filter((r) => r.length > 0);
  }, [patch]);

  const introducesCount = effectiveVerification?.introduces.length ?? 0;
  const planPosition = useMemo(
    () => (patch ? describePatchPlanPosition(patch, patches) : null),
    [patch, patches]
  );

  const orderedActions = useMemo(() => (patch ? orderPatchActions(patch.actions) : []), [patch]);
  const approvedSet = useMemo(() => new Set(approvedActionIds), [approvedActionIds]);
  const policyCounts = useMemo(() => {
    if (!patch) {
      return {
        remainingApprovals: 0,
        deniedCount: 0,
        firstUnapprovedStep: null as { seq: number; policyReason: string } | null,
      };
    }
    const editedById = new Map<string, PatchAction>(
      (hasEdits && editedPreview?.actions ? editedPreview.actions : []).map((a) => [a.id, a])
    );
    let remainingApprovals = 0;
    let deniedCount = 0;
    let firstUnapprovedStep: { seq: number; policyReason: string } | null = null;
    for (const orig of orderedActions) {
      const effective = editedById.get(orig.id) ?? applyEditsToAction(orig, patchEdits[orig.id]);
      const policyObj =
        (hasEdits ? editedPreview?.actionPolicies?.[orig.id] : undefined) ?? effective.policy;
      const decision = policyObj.decision;
      if (decision === "deny") deniedCount += 1;
      else if (decision === "ask" && !approvedSet.has(orig.id)) {
        remainingApprovals += 1;
        if (!firstUnapprovedStep) {
          firstUnapprovedStep = { seq: orig.seq, policyReason: policyObj.reason };
        }
      }
    }
    return { remainingApprovals, deniedCount, firstUnapprovedStep };
  }, [approvedSet, editedPreview, hasEdits, orderedActions, patch, patchEdits]);

  useEffect(() => {
    if (policyCounts.remainingApprovals === 0 && approvalBlockedMessage !== null) {
      setApprovalBlockedMessage(null);
    }
  }, [approvalBlockedMessage, policyCounts.remainingApprovals]);

  const activeAnimForPatch = localAnim && localAnim.patchId === patchId ? localAnim : null;
  const activeUndoAnimForPatch =
    localUndoAnim && localUndoAnim.patchId === patchId ? localUndoAnim : null;
  const storeMergingThisPatch = mergingPatchId === patchId || patch?.status === "merging";
  const animInFlight = activeAnimForPatch !== null && activeAnimForPatch.phase !== "settled";
  const isMergingThisPatch = Boolean(storeMergingThisPatch || animInFlight);
  const undoAnimInFlight =
    activeUndoAnimForPatch !== null && activeUndoAnimForPatch.phase !== "settled";
  const isRevertingThisPatch = Boolean(revertingPatchId === patchId || undoAnimInFlight);
  const showMergedState = Boolean(
    patch &&
    ((patch.status === "merged" &&
      (!activeAnimForPatch || activeAnimForPatch.phase === "settled")) ||
      undoAnimInFlight)
  );
  const waitingForServer = Boolean(
    isMergingThisPatch &&
    (activeAnimForPatch?.waitingForServer || (patch?.status === "merging" && !activeAnimForPatch))
  );
  const undoWaitingForServer = Boolean(
    isRevertingThisPatch && activeUndoAnimForPatch?.waitingForServer
  );

  const mergeVisualPhase: MergeVisualPhase = useMemo(() => {
    if (!patch) return "idle";
    if (activeAnimForPatch) {
      if (activeAnimForPatch.phase === "stepping") return "stitching";
      if (activeAnimForPatch.phase === "holding") return "holding";
      if (activeAnimForPatch.phase === "healed") return "healed";
      if (activeAnimForPatch.phase === "settled" && patch.status === "merged") return "merged";
    }
    if (patch.status === "merged") return "merged";
    if (patch.status === "merging" || mergingPatchId === patch.id) return "holding";
    return "idle";
  }, [activeAnimForPatch, mergingPatchId, patch]);

  const undoVisualPhase: UndoVisualPhase = useMemo(() => {
    if (!patch) return "idle";
    if (activeUndoAnimForPatch) {
      if (activeUndoAnimForPatch.phase === "unpicking") return "unpicking";
      if (activeUndoAnimForPatch.phase === "holding") return "holding";
      if (activeUndoAnimForPatch.phase === "unpicked") return "unpicked";
      if (activeUndoAnimForPatch.phase === "settled" && patch.status === "reverted") {
        return "reverted";
      }
    }
    if (revertingPatchId === patch.id) return "holding";
    if (patch.status === "reverted") return "reverted";
    return "idle";
  }, [activeUndoAnimForPatch, patch, revertingPatchId]);

  const activeStitchStepIndex = useMemo(() => {
    if (!patch) return null;
    if (activeAnimForPatch) return activeAnimForPatch.stepIndex;
    if (patch.status === "merging" || mergingPatchId === patch.id) {
      return Math.max(0, orderedActions.length - 1);
    }
    return null;
  }, [activeAnimForPatch, mergingPatchId, orderedActions.length, patch]);

  const activeUnpickStepIndex = useMemo(() => {
    if (!patch) return null;
    if (activeUndoAnimForPatch) return activeUndoAnimForPatch.stepIndex;
    if (revertingPatchId === patch.id) return 0;
    return null;
  }, [activeUndoAnimForPatch, patch, revertingPatchId]);

  const nextProposedFix = useMemo(() => {
    const proposed = orderPatchesInPlanOrder(
      patches.filter((candidate) => candidate.status === "proposed")
    );
    const first = proposed[0];
    if (!first) return null;
    const pos = describePatchPlanPosition(first, proposed);
    return { patch: first, positionLabel: pos.positionLabel };
  }, [patches]);

  function beginHealedSettle(targetPatchId: string, lastIdx: number) {
    if (healedStartedRef.current || !mountedRef.current) return;
    healedStartedRef.current = true;
    clearMergeTimers();

    if (reducedMotion) {
      setLocalAnim({
        patchId: targetPatchId,
        phase: "settled",
        stepIndex: lastIdx,
        waitingForServer: false,
      });
      mergeLockRef.current = false;
      return;
    }

    setLocalAnim({
      patchId: targetPatchId,
      phase: "healed",
      stepIndex: lastIdx,
      waitingForServer: false,
    });
    settleTimerRef.current = setTimeout(() => {
      if (!mountedRef.current) return;
      setLocalAnim({
        patchId: targetPatchId,
        phase: "settled",
        stepIndex: lastIdx,
        waitingForServer: false,
      });
      mergeLockRef.current = false;
    }, HEALED_SETTLE_MS);
  }

  async function handleMergeClick() {
    if (!patch || patch.status !== "proposed") return;
    if (mergeLockRef.current || isMergingThisPatch || policyCounts.deniedCount > 0) return;
    if (policyCounts.remainingApprovals > 0) {
      if (policyCounts.firstUnapprovedStep) {
        setApprovalBlockedMessage(
          formatNeedsApprovalMessage(
            policyCounts.firstUnapprovedStep.seq,
            policyCounts.firstUnapprovedStep.policyReason
          )
        );
      }
      return;
    }

    setApprovalBlockedMessage(null);
    mergeLockRef.current = true;
    serverOutcomeRef.current = "pending";
    healedStartedRef.current = false;
    clearMergeTimers();

    const stepCount = orderedActions.length;
    const lastIdx = Math.max(0, stepCount - 1);
    const stepMs = getMergeStepIntervalMs(stepCount);
    const initialIdx = reducedMotion ? lastIdx : 0;
    currentStepIdxRef.current = initialIdx;

    setLocalAnim({
      patchId: patch.id,
      phase: reducedMotion || stepCount <= 1 ? "holding" : "stepping",
      stepIndex: initialIdx,
      waitingForServer: false,
    });

    waitTimerRef.current = setTimeout(() => {
      if (!mountedRef.current || serverOutcomeRef.current !== "pending") return;
      setLocalAnim((prev) =>
        prev && prev.patchId === patch.id ? { ...prev, waitingForServer: true } : prev
      );
    }, WAITING_SERVER_DELAY_MS);

    if (!reducedMotion && stepCount > 1) {
      const advanceFrom = (currentIdx: number) => {
        stepTimerRef.current = setTimeout(() => {
          if (!mountedRef.current || serverOutcomeRef.current === "rejected") return;
          const nextIdx = Math.min(lastIdx, currentIdx + 1);
          currentStepIdxRef.current = nextIdx;
          if (nextIdx >= lastIdx && serverOutcomeRef.current === "merged") {
            beginHealedSettle(patch.id, lastIdx);
            return;
          }
          setLocalAnim((prev) =>
            prev && prev.patchId === patch.id
              ? {
                  ...prev,
                  phase: nextIdx >= lastIdx ? "holding" : "stepping",
                  stepIndex: nextIdx,
                }
              : prev
          );
          if (nextIdx < lastIdx) {
            advanceFrom(nextIdx);
          }
        }, stepMs);
      };
      advanceFrom(0);
    }

    try {
      const ok = await mergePatch(patch.id);
      if (!mountedRef.current) return;
      if (!ok) {
        serverOutcomeRef.current = "rejected";
        clearMergeTimers();
        setLocalAnim(null);
        mergeLockRef.current = false;
        return;
      }

      serverOutcomeRef.current = "merged";
      if (waitTimerRef.current !== null) {
        clearTimeout(waitTimerRef.current);
        waitTimerRef.current = null;
      }
      if (reducedMotion || stepCount <= 1 || currentStepIdxRef.current >= lastIdx) {
        beginHealedSettle(patch.id, lastIdx);
        return;
      }
      setLocalAnim((prev) =>
        prev && prev.patchId === patch.id ? { ...prev, waitingForServer: false } : prev
      );
    } catch {
      serverOutcomeRef.current = "rejected";
      clearMergeTimers();
      if (mountedRef.current) {
        setLocalAnim(null);
      }
      mergeLockRef.current = false;
    }
  }

  async function handleMergeRecoveryAction(actionKind: MergeRecoveryAction) {
    if (!patch) return;
    if (actionKind === "test-again") {
      const editedFirst = orderedActions.find(
        (act) => patchEdits[act.id] !== undefined && isActionEditable(act.tool)
      );
      const target = editedFirst ?? orderedActions.find((act) => isActionEditable(act.tool));
      if (target) {
        const triggerEl = document.querySelector<HTMLElement>(
          `[data-testid="edit-action-btn-${target.id}"]`
        );
        setEditingTarget({ action: target, triggerEl });
      }
      return;
    }
    if (actionKind === "approve") {
      const firstUnapproved = orderedActions.find((act) => {
        const decision =
          (hasEdits ? editedPreview?.actionPolicies?.[act.id]?.decision : undefined) ??
          act.policy.decision;
        return decision === "ask" && !approvedSet.has(act.id);
      });
      if (firstUnapproved) {
        const checkbox = document.querySelector<HTMLInputElement>(
          `[data-testid="approve-checkbox-${firstUnapproved.id}"]`
        );
        checkbox?.scrollIntoView({
          block: "center",
          behavior: reducedMotion ? "auto" : "smooth",
        });
        checkbox?.focus({ preventScroll: true });
      }
      return;
    }
    if (actionKind === "plan-again") {
      const refreshed = await fetchPatch(patch.id);
      if (refreshed && refreshed.status === "proposed") {
        await replanPatches();
      }
    }
  }

  async function handlePrepareSend(draftId: string) {
    const created = await prepareSendPatch(draftId);
    if (created) {
      router.push(`/app/patch/${encodeURIComponent(created.id)}`);
    }
  }

  function beginUnpickedSettle(targetPatchId: string) {
    if (unpickedStartedRef.current || !mountedRef.current) return;
    unpickedStartedRef.current = true;
    clearUndoTimers();

    if (reducedMotion) {
      setLocalUndoAnim({
        patchId: targetPatchId,
        phase: "settled",
        stepIndex: 0,
        waitingForServer: false,
      });
      undoLockRef.current = false;
      return;
    }

    setLocalUndoAnim({
      patchId: targetPatchId,
      phase: "unpicked",
      stepIndex: 0,
      waitingForServer: false,
    });
    undoSettleTimerRef.current = setTimeout(() => {
      if (!mountedRef.current) return;
      setLocalUndoAnim({
        patchId: targetPatchId,
        phase: "settled",
        stepIndex: 0,
        waitingForServer: false,
      });
      undoLockRef.current = false;
    }, HEALED_SETTLE_MS);
  }

  async function handleRevertClick() {
    if (!patch || patch.status !== "merged" || patchIsSend) return;
    if (undoLockRef.current || isRevertingThisPatch || isMergingThisPatch) return;

    clearRevertError();
    undoLockRef.current = true;
    undoOutcomeRef.current = "pending";
    unpickedStartedRef.current = false;
    clearUndoTimers();

    const stepCount = orderedActions.length;
    const lastIdx = Math.max(0, stepCount - 1);
    const stepMs = getMergeStepIntervalMs(stepCount);
    const initialIdx = reducedMotion ? 0 : lastIdx;
    undoStepIdxRef.current = initialIdx;

    setLocalUndoAnim({
      patchId: patch.id,
      phase: reducedMotion || stepCount <= 1 ? "holding" : "unpicking",
      stepIndex: initialIdx,
      waitingForServer: false,
    });

    undoWaitTimerRef.current = setTimeout(() => {
      if (!mountedRef.current || undoOutcomeRef.current !== "pending") return;
      setLocalUndoAnim((prev) =>
        prev && prev.patchId === patch.id ? { ...prev, waitingForServer: true } : prev
      );
    }, WAITING_SERVER_DELAY_MS);

    if (!reducedMotion && stepCount > 1) {
      const stepBackFrom = (currentIdx: number) => {
        undoStepTimerRef.current = setTimeout(() => {
          if (!mountedRef.current || undoOutcomeRef.current === "rejected") return;
          const nextIdx = Math.max(0, currentIdx - 1);
          undoStepIdxRef.current = nextIdx;
          if (nextIdx <= 0 && undoOutcomeRef.current === "reverted") {
            beginUnpickedSettle(patch.id);
            return;
          }
          setLocalUndoAnim((prev) =>
            prev && prev.patchId === patch.id
              ? {
                  ...prev,
                  phase: nextIdx <= 0 ? "holding" : "unpicking",
                  stepIndex: nextIdx,
                }
              : prev
          );
          if (nextIdx > 0) {
            stepBackFrom(nextIdx);
          }
        }, stepMs);
      };
      stepBackFrom(lastIdx);
    }

    try {
      const ok = await revertPatch(patch.id);
      if (!mountedRef.current) return;
      if (!ok) {
        undoOutcomeRef.current = "rejected";
        clearUndoTimers();
        setLocalUndoAnim(null);
        undoLockRef.current = false;
        return;
      }

      undoOutcomeRef.current = "reverted";
      if (undoWaitTimerRef.current !== null) {
        clearTimeout(undoWaitTimerRef.current);
        undoWaitTimerRef.current = null;
      }
      if (reducedMotion || stepCount <= 1 || undoStepIdxRef.current <= 0) {
        beginUnpickedSettle(patch.id);
        return;
      }
      setLocalUndoAnim((prev) =>
        prev && prev.patchId === patch.id ? { ...prev, waitingForServer: false } : prev
      );
    } catch {
      undoOutcomeRef.current = "rejected";
      clearUndoTimers();
      if (mountedRef.current) {
        setLocalUndoAnim(null);
      }
      undoLockRef.current = false;
    }
  }

  const patchIsSend = patch ? isSendPatch(patch) : false;
  const primarySendSettle = patch && patchIsSend ? (settleByPatchId[patch.id]?.[0] ?? null) : null;
  const sendOutcomeMsg =
    patch && patchIsSend ? (settleOutcomeMessageByPatchId[patch.id] ?? null) : null;

  const verificationLabelText = useMemo(() => {
    if (!planPosition || !effectiveVerification) return "";
    if (patch?.status === "interrupted") {
      return "Stopped safely. Nothing was changed.";
    }
    if (patch?.status === "reverting") {
      return "Undoing this fix...";
    }
    if (patch?.status === "needs_attention") {
      return "Undo paused. Check your calendar.";
    }
    if (patch?.status === "reverted") {
      return patchIsSend
        ? "Cancelled before sending. Nothing was sent."
        : "Undone. Your week is back as it was.";
    }
    if (showMergedState && patch?.status === "merged") {
      if (patchIsSend) {
        if (primarySendSettle?.state === "sent") {
          return sendOutcomeMsg ?? SETTLE_SENT_MESSAGE;
        }
        return "Merged. Waiting for the settle window before sending.";
      }
      const fixes = effectiveVerification.resolves.length;
      const before =
        lastMergeOutcome?.patchId === patch.id
          ? lastMergeOutcome.scoreBefore
          : effectiveVerification.scoreBefore;
      const after =
        lastMergeOutcome?.patchId === patch.id
          ? lastMergeOutcome.scoreAfter
          : effectiveVerification.scoreAfter;
      return `Merged into your week. Fixed ${fixes} ${fixes === 1 ? "snag" : "snags"}, created 0 new problems. Score ${before} to ${after}.`;
    }
    if (hasEdits) {
      const fixes = effectiveVerification.resolves.length;
      const creates = effectiveVerification.introduces.length;
      const problemWord = creates === 1 ? "problem" : "problems";
      return `Edited. Tested again on a copy of your week: fixes ${fixes}, creates ${creates} new ${problemWord}. Score ${effectiveVerification.scoreBefore} to ${effectiveVerification.scoreAfter}.`;
    }
    return planPosition.verificationSentence;
  }, [
    effectiveVerification,
    hasEdits,
    lastMergeOutcome,
    patch?.id,
    patch?.status,
    patchIsSend,
    planPosition,
    primarySendSettle?.state,
    sendOutcomeMsg,
    showMergedState,
  ]);

  const introducedItems = useMemo(() => {
    if (!effectiveVerification) return [];
    return effectiveVerification.introduces.map((violationId) => {
      const matched = orderedSnags.find((s) => s.violation.id === violationId);
      if (matched) return `${matched.number}. ${matched.violation.title}`;
      const fallback = violations.find((v) => v.id === violationId);
      if (fallback) return fallback.title;
      return "Flagged schedule conflict";
    });
  }, [effectiveVerification, orderedSnags, violations]);

  return (
    <AppShell activeTab="loom" headerVariant="compact">
      <div className="space-y-5">
        <nav aria-label="Breadcrumb" className="flex flex-wrap items-center gap-2 text-[15px]">
          <Link href="/app" className="stitched-link font-medium">
            Week Loom
          </Link>
          <span aria-hidden="true" className="text-ink/70">
            /
          </span>
          <span className="text-ink">
            {patch ? `Fix: ${patch.title}` : isNotFound ? "Fix not found" : "Fix details"}
          </span>
        </nav>

        {patch && patchPartialError ? (
          <StaleBanner
            testId="patch-partial-banner"
            retryTestId="patch-partial-retry-button"
            onRetry={() => void fetchPatch(patchId)}
            developerDetail={describePlainError(patchPartialError).developerDetail}
          />
        ) : null}

        {patch && peopleError ? (
          <StaleBanner
            compact
            testId="people-partial-banner"
            retryTestId="people-retry-button"
            label="Contact names"
            message={PLAIN_PARTIAL_NAMES_MESSAGE}
            onRetry={() => void retryPeople()}
            developerDetail={describePlainError(peopleError).developerDetail}
          />
        ) : null}

        {patch && patch.status === "superseded" ? (
          <SupersededPatchNotice
            patch={patch}
            patches={patches}
            isSampleMode={isSampleMode}
            headingRef={headingRef}
          />
        ) : patch && planPosition ? (
          <>
            <section className="rounded-xl border-2 border-ink bg-paper p-5 shadow-print sm:p-6">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div data-testid="patch-verification-label">
                  <CareLabel
                    tone={
                      introducesCount > 0 || patch.status === "needs_attention"
                        ? "snag"
                        : patch.status === "reverted" ||
                            patch.status === "interrupted" ||
                            patch.status === "reverting" ||
                            (showMergedState &&
                              patchIsSend &&
                              primarySendSettle?.state === "scheduled")
                          ? "apricot"
                          : "healed"
                    }
                  >
                    {verificationLabelText}
                  </CareLabel>
                </div>
                <div className="flex flex-wrap items-center gap-2 font-mono text-xs text-ink/80">
                  <span
                    data-testid="patch-page-position"
                    className="rounded border border-ink/25 bg-cotton px-2 py-0.5 font-semibold text-ink"
                  >
                    {patch.status === "interrupted"
                      ? "Stopped safely"
                      : patch.status === "reverting"
                        ? "Undoing"
                        : patch.status === "needs_attention"
                          ? "Needs attention"
                          : patch.status === "reverted"
                            ? patchIsSend
                              ? "Cancelled"
                              : "Undone"
                            : showMergedState
                              ? patchIsSend
                                ? primarySendSettle?.state === "expired"
                                  ? "Expired"
                                  : primarySendSettle?.state === "sending"
                                    ? "Sending"
                                    : primarySendSettle?.state === "uncertain"
                                      ? "Needs check"
                                      : primarySendSettle?.state === "sent"
                                        ? "Sent"
                                        : "Scheduled"
                                : "Merged"
                              : planPosition.positionLabel}
                  </span>
                  {hasEdits && !showMergedState ? (
                    <button
                      type="button"
                      data-testid="undo-patch-edits"
                      disabled={isMergingThisPatch}
                      onClick={() => clearPatchEdits(patch.id)}
                      className="stitched-link cursor-pointer font-mono text-xs font-semibold text-ink disabled:cursor-not-allowed disabled:opacity-60"
                    >
                      Undo my edits
                    </button>
                  ) : null}
                  {isSampleMode ? <span>Sandbox</span> : null}
                </div>
              </div>

              <h1
                ref={headingRef}
                tabIndex={-1}
                className="mt-4 font-serif text-3xl leading-tight text-ink outline-none sm:text-4xl"
              >
                {patch.title}
              </h1>

              <p className="mt-2 max-w-[65ch] text-base text-ink/85">{patch.summary}</p>

              <div data-testid="patch-merge-slot">
                <PatchMergePanel
                  patch={patch}
                  allPatches={patches}
                  peopleById={peopleById}
                  nextProposedFix={nextProposedFix}
                  mergeStatus={mergeStatus}
                  mergeOutcome={lastMergeOutcome}
                  isMerging={isMergingThisPatch}
                  showMergedState={showMergedState}
                  waitingForServer={waitingForServer}
                  mergeError={mergeError}
                  mergeErrorCode={mergeErrorCode}
                  mergeRecoveryAction={mergeRecoveryAction}
                  approvalBlockedMessage={approvalBlockedMessage}
                  remainingApprovals={policyCounts.remainingApprovals}
                  deniedCount={policyCounts.deniedCount}
                  previewOutOfDate={Boolean(
                    patch.status === "proposed" &&
                    (previewError !== null || previewStaleByPatchId[patch.id])
                  )}
                  settleByPatchId={settleByPatchId}
                  settleReceiptMsByPatchId={settleReceiptMsByPatchId}
                  settleOutcomeMessageByPatchId={settleOutcomeMessageByPatchId}
                  settleErrorByPatchId={settleErrorByPatchId}
                  preparingSendDraftId={preparingSendDraftId}
                  cancellingPatchId={cancellingPatchId}
                  isReverting={isRevertingThisPatch}
                  undoWaitingForServer={undoWaitingForServer}
                  revertError={revertError}
                  revertErrorCode={revertErrorCode}
                  onMerge={() => void handleMergeClick()}
                  onRevert={() => void handleRevertClick()}
                  onRefreshPatch={() => {
                    clearRevertError();
                    void fetchPatch(patch.id);
                  }}
                  onRecoveryAction={(kind) => void handleMergeRecoveryAction(kind)}
                  onPrepareSend={(draftId) => void handlePrepareSend(draftId)}
                  onRefreshSettle={fetchPatchSettle}
                  onCancelSend={cancelScheduledSend}
                />
              </div>

              {introducesCount > 0 ? (
                <div
                  data-testid="verification-introduces-warning"
                  className="mt-3 flex items-start gap-2 rounded-lg border-2 border-snag bg-apricot-wash/60 px-3.5 py-2.5 text-snag"
                >
                  <SnagKnotMark className="mt-0.5 h-4 w-4 shrink-0" />
                  <p className="text-[15px] font-semibold text-snag">
                    New problems introduced ({introducesCount}): {introducedItems.join("; ")}
                  </p>
                </div>
              ) : null}
            </section>

            <div className="grid grid-cols-1 items-start gap-6 xl:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
              <StitchPlan
                patch={patch}
                allPatches={patches}
                events={loom?.events}
                peopleById={peopleById}
                timeZone={displayTimeZone}
                actionEdits={patchEdits}
                editedActions={hasEdits ? editedPreview?.actions : undefined}
                actionPolicies={hasEdits ? editedPreview?.actionPolicies : undefined}
                approvedActionIds={approvedActionIds}
                mergeVisualPhase={mergeVisualPhase}
                activeStitchStepIndex={activeStitchStepIndex}
                undoVisualPhase={undoVisualPhase}
                activeUnpickStepIndex={activeUnpickStepIndex}
                reducedMotion={reducedMotion}
                controlsDisabled={isMergingThisPatch || isRevertingThisPatch}
                onToggleActionApproval={(actionId, approved) => {
                  setApprovalBlockedMessage(null);
                  toggleActionApproval(patch.id, actionId, approved);
                }}
                onEditAction={(action, triggerEl) => setEditingTarget({ action, triggerEl })}
              />

              <aside aria-label="Fix context and solved snags" className="space-y-5">
                <div data-testid="patch-preview-slot">
                  <PatchWeekPreview
                    key={patch.id}
                    patch={patch}
                    patches={patches}
                    preview={activePreview}
                    timeZone={displayTimeZone}
                    isEdited={hasEdits}
                    loading={loadingPreview}
                    error={previewError}
                    errorObj={previewErrorObj}
                    onRetry={() => void fetchPatchPreview(patch.id, { force: true })}
                  />
                </div>

                <section
                  aria-labelledby="problems-this-fixes-heading"
                  className="rounded-xl border-2 border-ink bg-paper p-5 shadow-print"
                >
                  <h2
                    id="problems-this-fixes-heading"
                    className="font-serif text-xl leading-snug text-ink sm:text-2xl"
                  >
                    Problems this fixes
                  </h2>

                  {resolvedItems.length === 0 ? (
                    <p className="mt-3 text-[15px] text-ink/80">
                      No open snags are linked directly to this fix.
                    </p>
                  ) : (
                    <ul className="mt-3 space-y-2.5">
                      {resolvedItems.map((item) => (
                        <li
                          key={item.id}
                          data-resolved-snag={item.id}
                          className="rounded-lg border border-ink/25 bg-cotton p-3 text-[15px]"
                        >
                          <Link href={item.href} className="stitched-link font-semibold">
                            {item.number !== null ? `${item.number}. ${item.title}` : item.title}
                          </Link>
                          {item.severity ? (
                            <span className="mt-1 block font-mono text-xs text-snag">
                              {item.severity} urgency
                            </span>
                          ) : null}
                          {item.counterpartyName ? (
                            <span
                              data-resolved-counterparty={item.id}
                              className="mt-0.5 block font-mono text-xs text-ink/80"
                            >
                              With {item.counterpartyName}
                            </span>
                          ) : null}
                        </li>
                      ))}
                    </ul>
                  )}
                </section>

                <section
                  aria-labelledby="why-this-plan-heading"
                  className="rounded-xl border-2 border-ink bg-paper p-5 shadow-print"
                >
                  <h2
                    id="why-this-plan-heading"
                    className="font-serif text-xl leading-snug text-ink sm:text-2xl"
                  >
                    Why this plan
                  </h2>
                  <p className="mt-2.5 text-[15px] leading-relaxed text-ink/85">{patch.summary}</p>
                  {rationales.length > 0 ? (
                    <ul className="mt-3 space-y-2 border-t border-dashed border-thread pt-3">
                      {rationales.map((reason, idx) => (
                        <li key={`${idx}-${reason}`} className="text-[15px] text-ink/85">
                          {reason}
                        </li>
                      ))}
                    </ul>
                  ) : null}
                </section>
              </aside>
            </div>
          </>
        ) : isNotFound ? (
          <EmptyState
            testId="patch-not-found"
            careLabel="NOT FOUND"
            headingLevel="h1"
            title="That fix no longer exists."
            message="It may have been cleared when the sandbox week was reset or expired after a new scan."
            href="/app"
            linkLabel="Back to the week"
            headingRef={headingRef}
          />
        ) : showOffline ? (
          <OfflineBanner
            containerRef={patchErrorRef}
            testId="patch-load-error"
            retryTestId="patch-retry-button"
            onRetry={() => void fetchPatch(patchId)}
            developerDetail={describePlainError(patchErrorObj ?? patchError).developerDetail}
          />
        ) : isError ? (
          <ErrorState
            containerRef={patchErrorRef}
            testId="patch-load-error"
            retryTestId="patch-retry-button"
            label="Could not load fix"
            title="Could not load this fix"
            message={plainMessage(patchErrorObj ?? patchError)}
            developerDetail={describePlainError(patchErrorObj ?? patchError).developerDetail}
            onRetry={() => void fetchPatch(patchId)}
            secondaryHref="/app"
            secondaryLabel="Back to the week"
            announce
          />
        ) : showSkeleton ? (
          <LoadingSkeleton
            label="Loading fix"
            minHeight={360}
            rows={4}
            testId="patch-loading-skeleton"
          />
        ) : null}
      </div>

      {patch && editingTarget ? (
        <ActionEditDialog
          patchId={patch.id}
          action={editingTarget.action}
          peopleById={peopleById}
          timeZone={displayTimeZone}
          existingPatchEdits={patchEdits}
          returnFocusEl={editingTarget.triggerEl}
          onTestEdits={previewPatchEdits}
          onApply={(actionId, fields, nextPreview) => {
            applyActionEdit(patch.id, actionId, fields, nextPreview);
            setEditingTarget(null);
          }}
          onClose={() => setEditingTarget(null)}
        />
      ) : null}
    </AppShell>
  );
}
