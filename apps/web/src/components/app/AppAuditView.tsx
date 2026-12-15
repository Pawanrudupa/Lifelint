"use client";

import React, { useEffect, useId, useMemo, useRef, useState } from "react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import clsx from "clsx";
import type { AuditEntry } from "@contracts/types";
import { CareLabel } from "@/components/CareLabel";
import { SnagKnotMark } from "@/components/RisoIllustrations";
import { AppShell } from "@/components/app/AppShell";
import {
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  OfflineBanner,
  StaleBanner,
} from "@/components/app/states";
import { Button } from "@/components/ui/Button";
import {
  AUDIT_ACTOR_FILTERS,
  AUDIT_PAGE_SIZE,
  computeChainStatus,
  countByActor,
  describeAuditEntry,
  filterAuditEntries,
  isNeedsAttentionAuditEvent,
  paginateAuditEntries,
  shortHash,
  type AuditEntryCategory,
  type AuditEntryDescription,
  type AuditFilterActor,
} from "@/lib/audit-text";
import { describePatchPlanPosition } from "@/lib/patch-text";
import { useOnlineStatus } from "@/lib/useOnlineStatus";
import {
  PLAIN_PARTIAL_NAMES_MESSAGE,
  deriveViewState,
  describePlainError,
  plainMessage,
} from "@/lib/view-state";
import { useLoomStore } from "@/store/loomStore";

const SEARCH_DEBOUNCE_MS = 180;

function VerifiedCheckIcon({ className = "h-4 w-4 shrink-0" }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
      <circle cx="10" cy="10" r="8" fill="var(--paper)" stroke="currentColor" strokeWidth="1.8" />
      <path
        d="M6.4 10.2 L8.9 12.7 L13.8 7.5"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}

function SampleTagIcon({ className = "h-4 w-4 shrink-0" }: { className?: string }) {
  return (
    <svg viewBox="0 0 20 20" fill="none" className={className} aria-hidden="true">
      <rect
        x="3.5"
        y="4.5"
        width="13"
        height="11"
        rx="2"
        fill="var(--cotton)"
        stroke="currentColor"
        strokeWidth="1.7"
      />
      <circle cx="7.5" cy="10" r="1.4" fill="currentColor" />
      <path
        d="M10.5 8.5 H14 M10.5 11.5 H13"
        stroke="currentColor"
        strokeWidth="1.6"
        strokeLinecap="round"
      />
    </svg>
  );
}

function ChangeStitchIcon({ className = "h-3.5 w-3.5 shrink-0" }: { className?: string }) {
  return (
    <svg viewBox="0 0 18 18" fill="none" className={className} aria-hidden="true">
      <path
        d="M3 13 L13 3 M5 5 L13 13"
        stroke="currentColor"
        strokeWidth="1.8"
        strokeLinecap="round"
        strokeDasharray="2.5 2.5"
      />
      <circle cx="9" cy="9" r="2.2" fill="var(--apricot)" stroke="currentColor" strokeWidth="1.4" />
    </svg>
  );
}

function SystemLedgerIcon({ className = "h-3.5 w-3.5 shrink-0" }: { className?: string }) {
  return (
    <svg viewBox="0 0 18 18" fill="none" className={className} aria-hidden="true">
      <rect
        x="3"
        y="3.5"
        width="12"
        height="11"
        rx="1.5"
        fill="var(--cotton)"
        stroke="currentColor"
        strokeWidth="1.5"
      />
      <path
        d="M6 7.5 H12 M6 10.5 H10"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

const CATEGORY_BADGE_CLASS: Record<AuditEntryCategory, string> = {
  safe: "border-healed/65 bg-cotton text-healed",
  change: "border-ink/45 bg-apricot-wash text-ink",
  blocked: "border-snag bg-paper text-snag",
  system: "border-ink/35 bg-cotton text-ink",
};

function CategoryIcon({ category }: { category: AuditEntryCategory }) {
  switch (category) {
    case "safe":
      return <VerifiedCheckIcon className="h-3.5 w-3.5 shrink-0" />;
    case "change":
      return <ChangeStitchIcon className="h-3.5 w-3.5 shrink-0" />;
    case "blocked":
      return <SnagKnotMark className="h-3.5 w-3.5 shrink-0" />;
    case "system":
      return <SystemLedgerIcon className="h-3.5 w-3.5 shrink-0" />;
  }
}

function AuditSkeletonRows() {
  return (
    <LoadingSkeleton
      label="Loading audit trail"
      minHeight={320}
      rows={4}
      testId="audit-loading-skeleton"
      className="mt-6"
    />
  );
}

export function AppAuditLoadingShell() {
  return (
    <AppShell activeTab="audit">
      <section className="rounded-xl border-2 border-ink bg-paper p-5 shadow-print sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <CareLabel tone="apricot">AUDIT TRAIL</CareLabel>
        </div>
        <h1 className="mt-5 font-serif text-3xl leading-tight text-ink sm:text-4xl">Audit trail</h1>
        <AuditSkeletonRows />
      </section>
    </AppShell>
  );
}

interface HangtagCardProps {
  entry: AuditEntry;
  desc: AuditEntryDescription;
  expanded: boolean;
  onToggleDetails: (seq: number) => void;
  setEntryRef: (el: HTMLLIElement | null) => void;
}

function AuditHangtagCard({
  entry,
  desc,
  expanded,
  onToggleDetails,
  setEntryRef,
}: HangtagCardProps) {
  const detailsId = useId();
  const isBlocked = desc.category === "blocked" || desc.needsAttention;
  const badgeClass = CATEGORY_BADGE_CLASS[desc.category];
  const fingerprint = shortHash(entry.hash) || "unavailable";
  const prevFingerprint = shortHash(entry.prevHash) || "unavailable";

  const tagLabel =
    desc.category === "blocked"
      ? `Blocked — ${desc.actorLabel}`
      : isBlocked
        ? `Needs attention — ${desc.actorLabel}`
        : desc.actorLabel;

  return (
    <li
      ref={setEntryRef}
      tabIndex={-1}
      data-audit-seq={entry.seq}
      data-audit-event={entry.event}
      data-audit-category={desc.category}
      className={clsx(
        "audit-hangtag px-4 py-4 pl-9 text-ink outline-none focus-visible:ring-2 focus-visible:ring-ink sm:px-5 sm:pl-10",
        isBlocked && "audit-hangtag-blocked"
      )}
    >
      <div className="flex flex-wrap items-center gap-2">
        <span
          data-testid="audit-entry-tag"
          className={clsx(
            "inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 font-mono text-xs font-semibold",
            badgeClass
          )}
        >
          <CategoryIcon category={desc.category} />
          <span>{tagLabel}</span>
        </span>
      </div>

      <h2 className="mt-2.5 text-base font-semibold leading-snug text-ink sm:text-[17px]">
        {desc.title}
      </h2>

      <p className="mt-1.5 break-words text-[15px] leading-relaxed text-ink/85">{desc.detail}</p>

      <div className="mt-3 flex flex-wrap items-center justify-between gap-3">
        <div className="min-w-0">
          {desc.linkTarget ? (
            <Link
              href={desc.linkTarget.href}
              data-testid={`audit-entry-link-${entry.seq}`}
              className="stitched-link inline-block max-w-full break-words text-[15px]"
            >
              {desc.linkTarget.label}
            </Link>
          ) : null}
        </div>

        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={detailsId}
          data-testid={`audit-tech-toggle-${entry.seq}`}
          onClick={() => onToggleDetails(entry.seq)}
          className="inline-flex min-h-[36px] items-center rounded-md border border-ink/35 bg-paper px-3 py-1.5 font-mono text-xs font-semibold text-ink transition-colors hover:border-ink hover:bg-cotton focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
        >
          {expanded ? "Hide technical details" : "Technical details"}
        </button>
      </div>

      {expanded ? (
        <dl
          id={detailsId}
          data-testid={`audit-tech-panel-${entry.seq}`}
          className="mt-3 grid grid-cols-1 gap-2 rounded-lg border border-ink/25 bg-cotton/80 p-3 font-mono text-xs text-ink sm:grid-cols-2"
        >
          <div>
            <dt className="text-ink/70">Entry fingerprint</dt>
            <dd className="mt-0.5 break-all font-semibold text-ink">{fingerprint}</dd>
          </div>
          <div>
            <dt className="text-ink/70">Previous fingerprint</dt>
            <dd className="mt-0.5 break-all font-semibold text-ink">{prevFingerprint}</dd>
          </div>
          <div>
            <dt className="text-ink/70">Entry number</dt>
            <dd className="mt-0.5 font-semibold text-ink">#{entry.seq}</dd>
          </div>
          <div>
            <dt className="text-ink/70">Recorded event</dt>
            <dd className="mt-0.5 break-all font-semibold text-ink">{entry.event}</dd>
          </div>
        </dl>
      ) : null}
    </li>
  );
}

export function AppAuditView({ isSandbox = true }: { isSandbox?: boolean } = {}) {
  const router = useRouter();
  const searchParams = useSearchParams();

  const auditEntries = useLoomStore((s) => s.auditEntries);
  const chainValid = useLoomStore((s) => s.chainValid);
  const firstBrokenSeq = useLoomStore((s) => s.firstBrokenSeq);
  const auditIsSample = useLoomStore((s) => s.auditIsSample);
  const isSampleMode = useLoomStore((s) => s.isSampleMode);
  const loadingAudit = useLoomStore((s) => s.loadingAudit);
  const auditError = useLoomStore((s) => s.auditError);
  const auditErrorObj = useLoomStore((s) => s.auditErrorObj);
  const auditPartialError = useLoomStore((s) => s.auditPartialError);
  const peopleError = useLoomStore((s) => s.peopleError);
  const loadAudit = useLoomStore((s) => s.loadAudit);
  const retryPeople = useLoomStore((s) => s.retryPeople);
  const peopleById = useLoomStore((s) => s.peopleById);
  const displayTimeZone = useLoomStore((s) => s.displayTimeZone);
  const loadSettings = useLoomStore((s) => s.loadSettings);
  const patches = useLoomStore((s) => s.patches);
  const violations = useLoomStore((s) => s.violations);
  const settleByPatchId = useLoomStore((s) => s.settleByPatchId);

  const isOnline = useOnlineStatus();
  const headingRef = useRef<HTMLHeadingElement | null>(null);
  const auditErrorRef = useRef<HTMLDivElement | null>(null);
  const hadAuditErrorRef = useRef(false);

  const searchInputId = useId();
  const radioRefs = useRef<Partial<Record<AuditFilterActor, HTMLButtonElement | null>>>({});
  const entryRefs = useRef<Map<number, HTMLLIElement>>(new Map());
  const pendingFocusIndexRef = useRef<number | null>(null);

  const patchFromUrl = searchParams.get("patch")?.trim() || null;
  const [patchFilterId, setPatchFilterId] = useState<string | null>(patchFromUrl);
  const [selectedActor, setSelectedActor] = useState<AuditFilterActor>("all");
  const [searchInput, setSearchInput] = useState("");
  const [debouncedSearch, setDebouncedSearch] = useState("");
  const [needsAttentionOnly, setNeedsAttentionOnly] = useState(false);
  const [page, setPage] = useState(1);
  const [expandedSeqs, setExpandedSeqs] = useState<Record<number, boolean>>({});

  useEffect(() => {
    setPatchFilterId(patchFromUrl);
    setPage(1);
  }, [patchFromUrl]);

  useEffect(() => {
    void loadAudit(null);
  }, [loadAudit]);

  useEffect(() => {
    void loadSettings();
  }, [loadSettings]);

  useEffect(() => {
    if (searchInput === "") {
      setDebouncedSearch("");
      setPage(1);
      return;
    }
    const timer = setTimeout(() => {
      setDebouncedSearch(searchInput);
      setPage(1);
    }, SEARCH_DEBOUNCE_MS);
    return () => clearTimeout(timer);
  }, [searchInput]);

  const effectiveIsSample = auditIsSample || isSampleMode;

  const describeContext = useMemo(
    () => ({
      peopleById,
      patches,
      violations,
      settleByPatchId,
      timeZone: displayTimeZone,
    }),
    [peopleById, patches, violations, settleByPatchId, displayTimeZone]
  );

  const patchScopedEntries = useMemo(
    () =>
      patchFilterId
        ? filterAuditEntries(auditEntries, { patchId: patchFilterId }, describeContext)
        : auditEntries,
    [auditEntries, patchFilterId, describeContext]
  );

  const actorCounts = useMemo(() => countByActor(patchScopedEntries), [patchScopedEntries]);

  const attentionCount = useMemo(
    () => patchScopedEntries.filter((entry) => isNeedsAttentionAuditEvent(entry)).length,
    [patchScopedEntries]
  );

  const filteredEntries = useMemo(
    () =>
      filterAuditEntries(
        auditEntries,
        {
          patchId: patchFilterId,
          actor: selectedActor,
          needsAttentionOnly,
          search: debouncedSearch,
        },
        describeContext
      ),
    [
      auditEntries,
      patchFilterId,
      selectedActor,
      needsAttentionOnly,
      debouncedSearch,
      describeContext,
    ]
  );

  const paginated = useMemo(
    () => paginateAuditEntries(filteredEntries, page, AUDIT_PAGE_SIZE),
    [filteredEntries, page]
  );

  const describedItems = useMemo(
    () =>
      paginated.items.map((entry) => ({
        entry,
        desc: describeAuditEntry(entry, describeContext),
      })),
    [paginated.items, describeContext]
  );

  useEffect(() => {
    const targetIdx = pendingFocusIndexRef.current;
    if (targetIdx === null) return;
    const targetEntry = paginated.items[targetIdx];
    if (!targetEntry) return;
    pendingFocusIndexRef.current = null;
    const el = entryRefs.current.get(targetEntry.seq);
    if (el) {
      el.focus();
    }
  }, [paginated.items]);

  const chainStatus = useMemo(
    () =>
      computeChainStatus(auditEntries, {
        isSample: effectiveIsSample,
        chainValid,
        firstBrokenSeq,
      }),
    [auditEntries, effectiveIsSample, chainValid, firstBrokenSeq]
  );

  const activePatchLabel = useMemo(() => {
    if (!patchFilterId) return null;
    const matched = patches.find((item) => item.id === patchFilterId);
    if (!matched) return "Selected fix";
    if (matched.status === "proposed") {
      const pos = describePatchPlanPosition(matched, patches);
      return `${pos.positionLabel}: ${matched.title}`;
    }
    return matched.title;
  }, [patchFilterId, patches]);

  const hasActiveFilters =
    Boolean(patchFilterId) ||
    selectedActor !== "all" ||
    needsAttentionOnly ||
    debouncedSearch.trim().length > 0;

  const handleClearPatchFilter = () => {
    setPatchFilterId(null);
    setPage(1);
    if (patchFromUrl) {
      router.replace("/app/audit", { scroll: false });
    }
  };

  const handleResetAllFilters = () => {
    setSelectedActor("all");
    setNeedsAttentionOnly(false);
    setSearchInput("");
    setDebouncedSearch("");
    setPage(1);
    if (patchFilterId || patchFromUrl) {
      setPatchFilterId(null);
      router.replace("/app/audit", { scroll: false });
    }
  };

  const handleActorSelect = (actor: AuditFilterActor) => {
    setSelectedActor(actor);
    setPage(1);
  };

  const handleActorKeyDown = (
    event: React.KeyboardEvent<HTMLButtonElement>,
    currentIndex: number
  ) => {
    const count = AUDIT_ACTOR_FILTERS.length;
    let nextIndex: number | null = null;
    if (event.key === "ArrowRight" || event.key === "ArrowDown") {
      nextIndex = (currentIndex + 1) % count;
    } else if (event.key === "ArrowLeft" || event.key === "ArrowUp") {
      nextIndex = (currentIndex - 1 + count) % count;
    } else if (event.key === "Home") {
      nextIndex = 0;
    } else if (event.key === "End") {
      nextIndex = count - 1;
    }
    if (nextIndex === null) return;
    event.preventDefault();
    const target = AUDIT_ACTOR_FILTERS[nextIndex];
    if (!target) return;
    handleActorSelect(target.id);
    radioRefs.current[target.id]?.focus();
  };

  const handleToggleDetails = (seq: number) => {
    setExpandedSeqs((prev) => ({
      ...prev,
      [seq]: !prev[seq],
    }));
  };

  const handleShowOlder = () => {
    pendingFocusIndexRef.current = paginated.visibleCount;
    setPage((prev) => prev + 1);
  };

  const auditViewState = deriveViewState({
    loading: loadingAudit,
    error: auditErrorObj ?? auditError,
    data: auditEntries,
    isEmpty: auditEntries.length === 0,
    stale: Boolean(auditEntries.length > 0 && (auditError || auditPartialError)),
    offline: !isOnline,
  });

  useEffect(() => {
    if ((auditViewState === "error" || auditViewState === "offline") && auditEntries.length === 0) {
      hadAuditErrorRef.current = true;
      auditErrorRef.current?.focus({ preventScroll: true });
    } else if (
      hadAuditErrorRef.current &&
      (auditViewState === "ready" || auditViewState === "empty")
    ) {
      hadAuditErrorRef.current = false;
      headingRef.current?.focus({ preventScroll: true });
    }
  }, [auditEntries.length, auditViewState]);

  const showInitialSkeleton = auditViewState === "loading" && auditEntries.length === 0;
  const showFullOffline = auditViewState === "offline" && auditEntries.length === 0;
  const showFullError = auditViewState === "error" && auditEntries.length === 0;
  const showEmpty = auditViewState === "empty" && auditEntries.length === 0;

  return (
    <AppShell activeTab="audit" isSandbox={isSandbox}>
      <section className="rounded-xl border-2 border-ink bg-paper p-4 shadow-print sm:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <CareLabel tone="apricot">AUDIT TRAIL</CareLabel>
          {effectiveIsSample ? (
            <span className="rounded border border-ink bg-apricot-wash px-2.5 py-1 font-mono text-xs font-semibold text-ink">
              Sample data
            </span>
          ) : null}
        </div>

        <h1
          ref={headingRef}
          tabIndex={-1}
          className="mt-5 font-serif text-3xl leading-tight text-ink outline-none sm:text-4xl"
        >
          Audit trail
        </h1>

        {/* Honest chain status banner */}
        <div
          data-testid="audit-chain-banner"
          data-chain-status={chainStatus.kind}
          className={clsx(
            "mt-4 rounded-xl border-2 px-4 py-3.5",
            chainStatus.kind === "verified" && "border-healed bg-cotton text-healed",
            chainStatus.kind === "broken" && "border-snag bg-apricot-wash text-snag",
            (chainStatus.kind === "sample" || chainStatus.kind === "unchecked") &&
              "border-ink/40 bg-cotton text-ink"
          )}
        >
          <div className="flex flex-wrap items-center gap-2.5">
            {chainStatus.kind === "verified" ? (
              <VerifiedCheckIcon className="h-5 w-5 shrink-0 text-healed" />
            ) : chainStatus.kind === "broken" ? (
              <SnagKnotMark className="h-5 w-5 shrink-0" />
            ) : (
              <SampleTagIcon className="h-5 w-5 shrink-0 text-ink" />
            )}
            <p
              data-testid="audit-chain-summary"
              className={clsx(
                "text-base font-semibold leading-snug",
                chainStatus.kind === "verified" && "text-healed",
                chainStatus.kind === "broken" && "text-snag",
                (chainStatus.kind === "sample" || chainStatus.kind === "unchecked") && "text-ink"
              )}
            >
              {chainStatus.headline}
            </p>
          </div>

          {effectiveIsSample || isSandbox ? (
            <p className="mt-1.5 text-[15px] leading-snug text-ink/85">
              Sandbox: nothing real is changed or sent.
            </p>
          ) : null}
        </div>

        {showInitialSkeleton ? <AuditSkeletonRows /> : null}

        {showFullOffline ? (
          <OfflineBanner
            containerRef={auditErrorRef}
            testId="audit-error-state"
            retryTestId="audit-retry-button"
            onRetry={() => void loadAudit(null)}
            developerDetail={describePlainError(auditErrorObj ?? auditError).developerDetail}
            className="mt-6"
          />
        ) : null}

        {showFullError ? (
          <ErrorState
            containerRef={auditErrorRef}
            testId="audit-error-state"
            retryTestId="audit-retry-button"
            label="Could not load trail"
            title="We could not read the audit trail right now."
            message={plainMessage(auditErrorObj ?? auditError)}
            developerDetail={describePlainError(auditErrorObj ?? auditError).developerDetail}
            onRetry={() => void loadAudit(null)}
            secondaryHref="/app"
            secondaryLabel="Back to the week"
            announce
            className="mt-6"
          />
        ) : null}

        {(auditError || auditPartialError) && auditEntries.length > 0 ? (
          <StaleBanner
            testId="audit-refresh-error"
            retryTestId="audit-retry-button"
            onRetry={() => void loadAudit(null)}
            developerDetail={
              describePlainError(auditErrorObj ?? auditError ?? auditPartialError).developerDetail
            }
            className="mt-4"
          />
        ) : null}

        {peopleError && auditEntries.length > 0 ? (
          <StaleBanner
            compact
            testId="people-partial-banner"
            retryTestId="people-retry-button"
            label="Contact names"
            message={PLAIN_PARTIAL_NAMES_MESSAGE}
            onRetry={() => void retryPeople()}
            developerDetail={describePlainError(peopleError).developerDetail}
            className="mt-4"
          />
        ) : null}

        {showEmpty ? (
          <EmptyState
            testId="audit-empty-state"
            message="Nothing has happened yet. Scan your week to start the trail."
            href="/app"
            linkLabel="Go to Week Loom"
            className="mt-6"
          />
        ) : null}

        {auditEntries.length > 0 ? (
          <div className="mt-6">
            {/* Active deep-link patch filter chip */}
            {patchFilterId ? (
              <div
                data-testid="audit-patch-filter-bar"
                className="mb-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border-2 border-ink bg-apricot-wash/75 px-3.5 py-2.5 text-ink"
              >
                <p className="min-w-0 break-words text-[15px] font-medium text-ink">
                  Showing entries for <span className="font-semibold">{activePatchLabel}</span>
                </p>
                <button
                  type="button"
                  data-testid="audit-clear-patch-filter"
                  onClick={handleClearPatchFilter}
                  className="inline-flex min-h-[36px] items-center rounded-full border border-ink bg-paper px-3 py-1 font-mono text-xs font-semibold text-ink transition-colors hover:bg-cotton focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
                >
                  Clear filter
                </button>
              </div>
            ) : null}

            {/* Filter controls */}
            <div className="rounded-xl border border-ink/30 bg-cotton/75 p-3.5 sm:p-4">
              <div
                role="radiogroup"
                aria-label="Filter audit entries by actor"
                data-testid="audit-actor-radiogroup"
                className="flex flex-wrap items-center gap-2"
              >
                {AUDIT_ACTOR_FILTERS.map((chip, idx) => {
                  const selected = selectedActor === chip.id;
                  const count = actorCounts[chip.id];
                  return (
                    <button
                      key={chip.id}
                      ref={(el) => {
                        radioRefs.current[chip.id] = el;
                      }}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      tabIndex={selected ? 0 : -1}
                      data-testid={`audit-actor-chip-${chip.id}`}
                      onClick={() => handleActorSelect(chip.id)}
                      onKeyDown={(e) => handleActorKeyDown(e, idx)}
                      className={clsx(
                        "inline-flex min-h-[38px] items-center gap-1.5 rounded-full border px-3.5 py-1.5 font-mono text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink",
                        selected
                          ? "border-ink bg-apricot text-ink shadow-[2px_2px_0_rgb(var(--ink-rgb)/0.2)]"
                          : "border-ink/35 bg-paper text-ink hover:border-ink hover:bg-apricot-wash/70"
                      )}
                    >
                      <span>{chip.label}</span>
                      <span
                        className={clsx(
                          "rounded-full border px-1.5 py-0.5 text-xs leading-none",
                          selected
                            ? "border-ink/40 bg-paper text-ink"
                            : "border-ink/20 bg-cotton text-ink/85"
                        )}
                      >
                        {count}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="mt-3.5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
                <div className="min-w-0 flex-1">
                  <label
                    htmlFor={searchInputId}
                    className="block font-mono text-xs font-semibold text-ink"
                  >
                    Search audit trail
                  </label>
                  <div className="mt-1 flex items-center gap-2">
                    <input
                      id={searchInputId}
                      type="search"
                      data-testid="audit-search-input"
                      value={searchInput}
                      onChange={(e) => setSearchInput(e.target.value)}
                      placeholder="Search by action, person, or detail"
                      className="min-h-[40px] w-full rounded-lg border-2 border-ink/50 bg-paper px-3 py-1.5 text-[15px] text-ink placeholder:text-ink/55 focus:border-ink focus:outline-none focus-visible:ring-2 focus-visible:ring-ink"
                    />
                    {searchInput.length > 0 ? (
                      <button
                        type="button"
                        onClick={() => {
                          setSearchInput("");
                          setDebouncedSearch("");
                          setPage(1);
                        }}
                        className="inline-flex min-h-[40px] shrink-0 items-center rounded-lg border border-ink/40 bg-paper px-3 font-mono text-xs font-semibold text-ink hover:border-ink hover:bg-cotton focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
                      >
                        Clear
                      </button>
                    ) : null}
                  </div>
                </div>

                <button
                  type="button"
                  aria-pressed={needsAttentionOnly}
                  data-testid="audit-needs-attention-toggle"
                  onClick={() => {
                    setNeedsAttentionOnly((prev) => !prev);
                    setPage(1);
                  }}
                  className={clsx(
                    "inline-flex min-h-[40px] shrink-0 items-center gap-2 rounded-lg border-2 px-3.5 py-2 font-mono text-xs font-semibold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink",
                    needsAttentionOnly
                      ? "border-snag bg-apricot-wash text-snag shadow-[2px_2px_0_rgb(var(--snag-rgb)/0.22)]"
                      : attentionCount > 0
                        ? "border-snag/65 bg-paper text-snag hover:bg-apricot-wash/50"
                        : "border-ink/40 bg-paper text-ink hover:border-ink hover:bg-cotton"
                  )}
                >
                  <SnagKnotMark className="h-4 w-4 shrink-0" />
                  <span>Needs attention</span>
                  <span className="rounded border border-current/35 bg-paper px-1.5 py-0.5 leading-none">
                    {attentionCount}
                  </span>
                </button>
              </div>
            </div>

            {/* Screen-reader live result announcement + visible count */}
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2">
              <p
                role="status"
                aria-live="polite"
                data-testid="audit-result-count"
                className="text-[15px] font-medium text-ink/85"
              >
                {`${filteredEntries.length} ${filteredEntries.length === 1 ? "entry" : "entries"} shown`}
              </p>

              {hasActiveFilters ? (
                <button
                  type="button"
                  data-testid="audit-reset-filters"
                  onClick={handleResetAllFilters}
                  className="stitched-link font-mono text-xs font-semibold"
                >
                  Reset filters
                </button>
              ) : null}
            </div>

            {filteredEntries.length === 0 ? (
              <div
                data-testid="audit-filtered-empty"
                className="mt-4 rounded-xl border-2 border-ink/30 bg-cotton p-5 text-ink"
              >
                <p className="text-[15px] font-medium text-ink">
                  No audit entries match the current filters.
                </p>
                <div className="mt-3">
                  <Button type="button" tone="paper" size="sm" onClick={handleResetAllFilters}>
                    Reset filters
                  </Button>
                </div>
              </div>
            ) : (
              <>
                <ol
                  aria-label="Audit trail entries"
                  data-testid="audit-entries-list"
                  className="mt-4 space-y-3"
                >
                  {describedItems.map(({ entry, desc }) => (
                    <AuditHangtagCard
                      key={entry.seq}
                      entry={entry}
                      desc={desc}
                      expanded={Boolean(expandedSeqs[entry.seq])}
                      onToggleDetails={handleToggleDetails}
                      setEntryRef={(el) => {
                        if (el) {
                          entryRefs.current.set(entry.seq, el);
                        } else {
                          entryRefs.current.delete(entry.seq);
                        }
                      }}
                    />
                  ))}
                </ol>

                {paginated.hasMore ? (
                  <div className="mt-5 flex justify-center">
                    <Button
                      type="button"
                      tone="paper"
                      size="md"
                      data-testid="audit-show-older-button"
                      onClick={handleShowOlder}
                    >
                      {`Show older (${paginated.remainingCount} more)`}
                    </Button>
                  </div>
                ) : null}
              </>
            )}
          </div>
        ) : null}
      </section>
    </AppShell>
  );
}
