"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import Link from "next/link";
import clsx from "clsx";
import type { SettleSendStatus } from "@contracts/types";
import { CareLabel } from "@/components/CareLabel";
import { SnagKnotMark } from "@/components/RisoIllustrations";
import { ErrorState, StaleBanner } from "@/components/app/states";
import { Button } from "@/components/ui/Button";
import {
  SETTLE_SENT_MESSAGE,
  getSettleProgressScale,
  getSettleWindowSeconds,
  remaining,
} from "@/lib/settle";
import { PLAIN_SETTLE_CHECK_ERROR_MESSAGE, describePlainError } from "@/lib/view-state";

function getMonotonicNow(): number {
  return typeof performance !== "undefined" && typeof performance.now === "function"
    ? performance.now()
    : Date.now();
}

export interface SettleCountdownProps {
  patchId: string;
  settle: SettleSendStatus | null;
  settleError?: unknown | null;
  receivedAtMonotonic?: number | null;
  outcomeMessage?: string | null;
  isCancelling?: boolean;
  onRefreshSettle?: (patchId: string) => Promise<unknown>;
  onCancelSend?: (patchId: string) => Promise<boolean>;
  reviewHref?: string;
  showAuditLink?: boolean;
  variant?: "panel" | "card";
}

export function SettleCountdown({
  patchId,
  settle,
  settleError = null,
  receivedAtMonotonic = null,
  outcomeMessage = null,
  isCancelling = false,
  onRefreshSettle,
  onCancelSend,
  reviewHref,
  showAuditLink = true,
  variant = "panel",
}: SettleCountdownProps) {
  const [fallbackReceiptMs, setFallbackReceiptMs] = useState<number>(() => getMonotonicNow());
  const [nowMono, setNowMono] = useState<number>(() => getMonotonicNow());
  const [announcement, setAnnouncement] = useState("");

  const onRefreshRef = useRef(onRefreshSettle);
  onRefreshRef.current = onRefreshSettle;

  const refreshInFlightRef = useRef(false);
  const zeroPolledKeyRef = useRef<string | null>(null);
  const cancelPendingRef = useRef(false);

  const announcedStartForSendRef = useRef<string | null>(null);
  const announcedFiveForSendRef = useRef<string | null>(null);
  const announcedFinalForSendRef = useRef<string | null>(null);
  const prevRemainingRef = useRef<{ sendId: string; value: number } | null>(null);

  const triggerRefresh = useCallback(() => {
    if (!onRefreshRef.current || refreshInFlightRef.current) return;
    refreshInFlightRef.current = true;
    void Promise.resolve(onRefreshRef.current(patchId)).finally(() => {
      refreshInFlightRef.current = false;
    });
  }, [patchId]);

  useEffect(() => {
    const now = getMonotonicNow();
    setFallbackReceiptMs(now);
    setNowMono(now);
  }, [patchId, settle?.sendId, settle?.serverNow, receivedAtMonotonic]);

  // Poll server once on mount / reload so countdown and state reflect server truth.
  useEffect(() => {
    zeroPolledKeyRef.current = null;
    triggerRefresh();
  }, [patchId, triggerRefresh]);

  useEffect(() => {
    if (settle?.state !== "scheduled") return;
    const syncNow = () => setNowMono(getMonotonicNow());
    syncNow();
    const intervalId = window.setInterval(syncNow, 200);
    const handleVisibility = () => syncNow();
    document.addEventListener("visibilitychange", handleVisibility);
    window.addEventListener("focus", syncNow);
    return () => {
      window.clearInterval(intervalId);
      document.removeEventListener("visibilitychange", handleVisibility);
      window.removeEventListener("focus", syncNow);
    };
  }, [settle?.state, settle?.sendId, settle?.dueAt]);

  const effectiveReceiptMs =
    typeof receivedAtMonotonic === "number" && Number.isFinite(receivedAtMonotonic)
      ? receivedAtMonotonic
      : fallbackReceiptMs;
  const windowSeconds = settle ? getSettleWindowSeconds(settle) : 0;
  const remainingSecs =
    settle && settle.state === "scheduled"
      ? remaining(settle.dueAt, settle.serverNow, effectiveReceiptMs, nowMono)
      : 0;
  const progressScale = getSettleProgressScale(remainingSecs, windowSeconds);

  // Poll server once right after countdown hits 0 so server finalizes & confirms "sent".
  // Never auto-poll when the previous read failed; require explicit user Retry.
  useEffect(() => {
    if (!settle || settle.state !== "scheduled" || settleError) {
      zeroPolledKeyRef.current = null;
      return;
    }
    if (remainingSecs > 0) {
      zeroPolledKeyRef.current = null;
      return;
    }
    const key = `${settle.sendId}:${settle.serverNow}`;
    if (zeroPolledKeyRef.current === key) {
      return;
    }
    zeroPolledKeyRef.current = key;
    triggerRefresh();
  }, [remainingSecs, settle, settleError, triggerRefresh]);

  // Announce ONLY at start, crossing remaining === 5, and finalization.
  useEffect(() => {
    if (!settle) return;

    if (settle.state === "sent") {
      const finalMsg = outcomeMessage?.trim() ? outcomeMessage : SETTLE_SENT_MESSAGE;
      const finalKey = `${settle.sendId}:${finalMsg}`;
      if (announcedFinalForSendRef.current !== finalKey) {
        announcedFinalForSendRef.current = finalKey;
        setAnnouncement(finalMsg);
      }
      prevRemainingRef.current = { sendId: settle.sendId, value: 0 };
      return;
    }

    if (
      settle.state === "cancelled" ||
      settle.state === "expired" ||
      settle.state === "uncertain" ||
      settle.state === "sending"
    ) {
      prevRemainingRef.current = { sendId: settle.sendId, value: 0 };
      return;
    }

    const prev =
      prevRemainingRef.current?.sendId === settle.sendId ? prevRemainingRef.current.value : null;

    if (remainingSecs > 0 && announcedStartForSendRef.current !== settle.sendId) {
      announcedStartForSendRef.current = settle.sendId;
      setAnnouncement(`Sending in ${windowSeconds} s. Cancel before the countdown finishes.`);
    } else if (
      prev !== null &&
      prev > 5 &&
      remainingSecs <= 5 &&
      remainingSecs > 0 &&
      announcedFiveForSendRef.current !== settle.sendId
    ) {
      announcedFiveForSendRef.current = settle.sendId;
      setAnnouncement("5 seconds left before send.");
    }

    prevRemainingRef.current = { sendId: settle.sendId, value: remainingSecs };
  }, [outcomeMessage, remainingSecs, settle, windowSeconds]);

  async function handleCancelClick() {
    if (cancelPendingRef.current || isCancelling || !onCancelSend) return;
    cancelPendingRef.current = true;
    try {
      await onCancelSend(patchId);
    } finally {
      cancelPendingRef.current = false;
    }
  }

  const liveRegion = (
    <span
      role="status"
      aria-live="polite"
      aria-atomic="true"
      data-testid="settle-live-announcement"
      className="sr-only"
    >
      {announcement}
    </span>
  );

  if (!settle && settleError) {
    return (
      <div
        data-testid={`settle-countdown-${patchId}`}
        data-settle-patch={patchId}
        data-settle-state="error"
        className={variant === "panel" ? "mt-3" : "mt-2"}
      >
        <ErrorState
          compact
          announce={false}
          testId={`settle-error-${patchId}`}
          retryTestId="settle-retry-button"
          label="Send status unavailable"
          message={PLAIN_SETTLE_CHECK_ERROR_MESSAGE}
          developerDetail={describePlainError(settleError).developerDetail}
          onRetry={triggerRefresh}
          secondaryHref={reviewHref}
          secondaryLabel={reviewHref ? "Review fix" : undefined}
        />
        {liveRegion}
      </div>
    );
  }

  if (!settle) {
    return (
      <div
        data-testid={`settle-countdown-${patchId}`}
        data-settle-patch={patchId}
        data-settle-state="loading"
        aria-busy="true"
        className={clsx(
          "rounded-lg border border-ink/25 bg-paper p-3.5 text-ink",
          variant === "panel" ? "mt-3" : "mt-2"
        )}
      >
        <p className="text-[15px] text-ink/85">Checking send status...</p>
        {reviewHref ? (
          <div className="mt-2.5">
            <Link href={reviewHref} className="stitched-link text-[15px] font-semibold">
              Review
            </Link>
          </div>
        ) : null}
        {liveRegion}
      </div>
    );
  }

  if (settle.state === "sent") {
    const finalMessage = outcomeMessage?.trim() ? outcomeMessage : SETTLE_SENT_MESSAGE;

    return (
      <div
        data-testid={`settle-countdown-${patchId}`}
        data-settle-patch={patchId}
        data-settle-state="sent"
        className={clsx(
          "rounded-lg border-2 border-healed/60 bg-paper p-3.5 text-ink",
          variant === "panel" ? "mt-3" : "mt-2"
        )}
      >
        {variant === "card" ? (
          <div className="mb-2 flex flex-wrap items-center gap-2">
            <CareLabel tone="healed">Sent</CareLabel>
          </div>
        ) : null}

        <p data-testid="settle-outcome-text" className="text-[15px] font-semibold text-ink">
          {finalMessage}
        </p>

        {settleError ? (
          <StaleBanner
            compact
            testId={`settle-stale-${patchId}`}
            retryTestId="settle-retry-button"
            message={PLAIN_SETTLE_CHECK_ERROR_MESSAGE}
            onRetry={triggerRefresh}
            className="mt-2.5"
          />
        ) : null}

        {settle.simulated ? (
          <span
            data-testid="settle-simulated-note"
            className="mt-2 inline-block rounded border border-ink/30 bg-cotton px-2.5 py-0.5 font-mono text-xs font-medium text-ink"
          >
            Sandbox: no real message is sent
          </span>
        ) : null}

        {reviewHref || showAuditLink ? (
          <div className="mt-3 flex flex-wrap items-center gap-4">
            {reviewHref ? (
              <Link
                href={reviewHref}
                data-testid={`send-review-link-${patchId}`}
                className="stitched-link text-[15px] font-semibold"
              >
                Review fix
              </Link>
            ) : null}
            {showAuditLink ? (
              <Link
                href={`/app/audit?patch=${encodeURIComponent(patchId)}`}
                data-testid="settle-audit-link"
                className="stitched-link text-[15px] font-semibold"
              >
                View audit trail
              </Link>
            ) : null}
          </div>
        ) : null}

        {liveRegion}
      </div>
    );
  }

  if (settle.state === "expired") {
    return (
      <div
        data-testid={`settle-countdown-${patchId}`}
        data-settle-patch={patchId}
        data-settle-state="expired"
        className={clsx(
          "rounded-lg border-2 border-ink/40 bg-paper p-3.5 text-ink",
          variant === "panel" ? "mt-3" : "mt-2"
        )}
      >
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <CareLabel tone="apricot">EXPIRED</CareLabel>
        </div>
        <p data-testid="settle-outcome-text" className="text-[15px] font-semibold text-ink">
          The send window expired before this message could go out. Nothing was sent. Prepare to
          send again if you still want to send it.
        </p>
        {reviewHref || showAuditLink ? (
          <div className="mt-3 flex flex-wrap items-center gap-4">
            {reviewHref ? (
              <Link href={reviewHref} className="stitched-link text-[15px] font-semibold">
                Review fix
              </Link>
            ) : null}
            {showAuditLink ? (
              <Link
                href={`/app/audit?patch=${encodeURIComponent(patchId)}`}
                data-testid="settle-audit-link"
                className="stitched-link text-[15px] font-semibold"
              >
                View audit trail
              </Link>
            ) : null}
          </div>
        ) : null}
        {liveRegion}
      </div>
    );
  }

  if (settle.state === "sending") {
    return (
      <div
        data-testid={`settle-countdown-${patchId}`}
        data-settle-patch={patchId}
        data-settle-state="sending"
        aria-busy="true"
        className={clsx(
          "rounded-lg border-2 border-ink bg-paper p-3.5 text-ink",
          variant === "panel" ? "mt-3" : "mt-2"
        )}
      >
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <CareLabel tone="apricot">SENDING</CareLabel>
        </div>
        <p data-testid="settle-outcome-text" className="text-[15px] font-semibold text-ink">
          Sending this message now...
        </p>
        {liveRegion}
      </div>
    );
  }

  if (settle.state === "uncertain") {
    return (
      <div
        data-testid={`settle-countdown-${patchId}`}
        data-settle-patch={patchId}
        data-settle-state="uncertain"
        className={clsx(
          "rounded-lg border-2 border-snag bg-apricot-wash/60 p-3.5 text-ink",
          variant === "panel" ? "mt-3" : "mt-2"
        )}
      >
        <div className="mb-2 flex flex-wrap items-center gap-2">
          <CareLabel tone="snag">NEEDS CHECK</CareLabel>
          <span className="inline-flex items-center gap-1.5 font-mono text-xs font-semibold text-snag">
            <SnagKnotMark className="h-4 w-4 shrink-0" />
            <span>Unconfirmed delivery</span>
          </span>
        </div>
        <p
          role="alert"
          data-testid="settle-outcome-text"
          className="text-[15px] font-semibold text-ink"
        >
          We couldn&apos;t confirm whether this message was sent. Check your Sent folder before
          trying again.
        </p>
        {reviewHref || showAuditLink ? (
          <div className="mt-3 flex flex-wrap items-center gap-4">
            {reviewHref ? (
              <Link href={reviewHref} className="stitched-link text-[15px] font-semibold">
                Review fix
              </Link>
            ) : null}
            {showAuditLink ? (
              <Link
                href={`/app/audit?patch=${encodeURIComponent(patchId)}`}
                data-testid="settle-audit-link"
                className="stitched-link text-[15px] font-semibold"
              >
                View audit trail
              </Link>
            ) : null}
          </div>
        ) : null}
        {liveRegion}
      </div>
    );
  }

  if (settle.state === "cancelled") {
    return (
      <div
        data-testid={`settle-countdown-${patchId}`}
        data-settle-patch={patchId}
        data-settle-state="cancelled"
        className={clsx(
          "rounded-lg border border-ink/30 bg-paper p-3.5 text-ink",
          variant === "panel" ? "mt-3" : "mt-2"
        )}
      >
        {variant === "card" ? (
          <div className="mb-2">
            <CareLabel tone="apricot">Cancelled</CareLabel>
          </div>
        ) : null}
        <p data-testid="settle-outcome-text" className="text-[15px] font-semibold text-ink">
          Cancelled before sending. Nothing was sent.
        </p>
        {reviewHref || showAuditLink ? (
          <div className="mt-3 flex flex-wrap items-center gap-4">
            {reviewHref ? (
              <Link href={reviewHref} className="stitched-link text-[15px] font-semibold">
                Review fix
              </Link>
            ) : null}
            {showAuditLink ? (
              <Link
                href={`/app/audit?patch=${encodeURIComponent(patchId)}`}
                data-testid="settle-audit-link"
                className="stitched-link text-[15px] font-semibold"
              >
                View audit trail
              </Link>
            ) : null}
          </div>
        ) : null}
        {liveRegion}
      </div>
    );
  }

  // settle.state === "scheduled"
  return (
    <div
      data-testid={`settle-countdown-${patchId}`}
      data-settle-patch={patchId}
      data-settle-state="scheduled"
      className={clsx(
        "rounded-lg border-2 border-ink bg-paper p-3.5 text-ink",
        variant === "panel" ? "mt-3" : "mt-2"
      )}
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span
          role="timer"
          data-testid="settle-timer"
          className="font-mono text-sm font-semibold text-ink"
        >
          Sends in {remainingSecs} s
        </span>

        {settle.simulated ? (
          <span
            data-testid="settle-simulated-note"
            className="rounded border border-ink/35 bg-apricot-wash px-2.5 py-0.5 font-mono text-xs font-semibold text-ink"
          >
            Sandbox: no real message is sent
          </span>
        ) : null}
      </div>

      <div
        aria-hidden="true"
        className="mt-2.5 h-2.5 w-full overflow-hidden rounded-full border border-ink/30 bg-cotton"
      >
        <div
          data-testid="settle-progress-bar"
          className="h-full w-full origin-left bg-apricot-deep transition-transform duration-200 ease-linear motion-reduce:transition-none"
          style={{ transform: `scaleX(${progressScale})` }}
        />
      </div>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-3">
          <Button
            type="button"
            tone="paper"
            size="sm"
            data-testid="settle-cancel-button"
            disabled={Boolean(isCancelling)}
            aria-busy={Boolean(isCancelling)}
            onClick={() => void handleCancelClick()}
          >
            {isCancelling ? "Cancelling..." : "Cancel"}
          </Button>
          {reviewHref ? (
            <Link
              href={reviewHref}
              data-testid={`send-review-link-${patchId}`}
              className="stitched-link text-[15px] font-semibold"
            >
              Review
            </Link>
          ) : null}
        </div>
      </div>

      {liveRegion}
    </div>
  );
}
