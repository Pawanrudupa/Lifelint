import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { afterEach, describe, expect, it, vi } from "vitest";
import auditFixture from "@contracts/fixtures/audit.json";
import loomFixture from "@contracts/fixtures/loom.json";
import patchesFixture from "@contracts/fixtures/patches.json";
import peopleFixture from "@contracts/fixtures/people.json";
import violationsFixture from "@contracts/fixtures/violations.json";
import type { AuditEntry, ChangeSet, LoomResponse, Violation } from "@contracts/types";
import AppSectionError from "@/app/app/error";
import AppSectionNotFound from "@/app/app/not-found";
import RootError from "@/app/error";
import GlobalError from "@/app/global-error";
import RootNotFound from "@/app/not-found";
import {
  EmptyState,
  ErrorState,
  LoadingSkeleton,
  OfflineBanner,
  StaleBanner,
} from "@/components/app/states";
import { computeChainStatus, describeAuditEntry } from "@/lib/audit-text";
import { ApiError, mapHttpError, toUserErrorMessage, type ApiEndpointKind } from "@/lib/errors";
import { buildWeekLayout } from "@/lib/loom-layout";
import { formatMergeErrorForDisplay, formatNeedsApprovalMessage } from "@/lib/merge-animation";
import { describeAction, describePatchPlanPosition, describePolicy } from "@/lib/patch-text";
import {
  SCAN_ACTIVE_STATUS_LABEL,
  completeScanMachine,
  formatCompactScanSummary,
} from "@/lib/scan-machine";
import {
  SETTLE_ALREADY_SENT_MESSAGE,
  SETTLE_SENT_MESSAGE,
  getMergedPatchUndoLock,
} from "@/lib/settle";
import { formatSnagEvidence, formatSnagLabels, layoutSnags } from "@/lib/snags";
import {
  PLAIN_NOT_FOUND_MESSAGE,
  PLAIN_OFFLINE_MESSAGE,
  PLAIN_PARTIAL_NAMES_MESSAGE,
  PLAIN_PREVIEW_STALE_REASON,
  PLAIN_SANDBOX_EMPTY_MESSAGE,
  PLAIN_SERVER_ERROR_MESSAGE,
  PLAIN_SETTLE_CHECK_ERROR_MESSAGE,
  PLAIN_STALE_DATA_MESSAGE,
  PLAIN_STALE_PLAN_MESSAGE,
  deriveViewState,
  describePlainError,
  plainMessage,
} from "@/lib/view-state";

const FORBIDDEN_VISIBLE_PATTERNS: readonly { label: string; regex: RegExp }[] = [
  { label: 'word "patch"', regex: /\bpatch(?:es)?\b/i },
  { label: '"HTTP_" code', regex: /HTTP_/ },
  { label: 'raw JSON brace "{"', regex: /\{/ },
  { label: '"undefined"', regex: /\bundefined\b/i },
];

function assertNoForbiddenUserCopy(strings: readonly string[]): void {
  const failures: string[] = [];
  for (const text of strings) {
    for (const rule of FORBIDDEN_VISIBLE_PATTERNS) {
      if (rule.regex.test(text)) {
        failures.push(`${rule.label} found in: "${text}"`);
      }
    }
  }
  expect(failures).toEqual([]);
}

describe("deriveViewState", () => {
  it("covers all eight states: idle, loading, empty, error, offline, notfound, stale, ready", () => {
    expect(deriveViewState({ loading: false, error: null, data: null })).toBe("idle");
    expect(deriveViewState({ loading: true, error: null, data: null })).toBe("loading");
    expect(deriveViewState({ loading: false, error: null, data: [], isEmpty: true })).toBe("empty");
    expect(deriveViewState({ loading: false, error: null, data: [] })).toBe("empty");

    expect(
      deriveViewState({
        loading: false,
        error: new ApiError(500, "SERVER_ERROR", PLAIN_SERVER_ERROR_MESSAGE),
        data: null,
      })
    ).toBe("error");

    expect(
      deriveViewState({
        loading: false,
        error: new ApiError(0, "NETWORK_ERROR", PLAIN_OFFLINE_MESSAGE),
        data: null,
      })
    ).toBe("offline");

    expect(
      deriveViewState({
        loading: false,
        error: null,
        data: null,
        offline: true,
      })
    ).toBe("offline");

    expect(
      deriveViewState({
        loading: false,
        error: new ApiError(404, "NOT_FOUND", PLAIN_NOT_FOUND_MESSAGE),
        data: null,
      })
    ).toBe("notfound");

    // Existing data stays visible as "stale" when stale=true or when a refresh fails
    expect(
      deriveViewState({
        loading: false,
        error: null,
        data: [{ id: "1" }],
        isEmpty: false,
        stale: true,
      })
    ).toBe("stale");

    expect(
      deriveViewState({
        loading: false,
        error: new ApiError(500, "SERVER_ERROR", PLAIN_SERVER_ERROR_MESSAGE),
        data: [{ id: "1" }],
        isEmpty: false,
      })
    ).toBe("stale");

    expect(
      deriveViewState({
        loading: false,
        error: new ApiError(409, "STALE_PATCH", PLAIN_STALE_PLAN_MESSAGE),
        data: null,
      })
    ).toBe("stale");

    // Offline while data is already on screen surfaces "offline"
    expect(
      deriveViewState({
        loading: false,
        error: null,
        data: [{ id: "1" }],
        isEmpty: false,
        offline: true,
      })
    ).toBe("offline");

    // Background refresh while valid data is present keeps "ready"
    expect(
      deriveViewState({
        loading: true,
        error: null,
        data: [{ id: "1" }],
        isEmpty: false,
      })
    ).toBe("ready");

    expect(
      deriveViewState({
        loading: false,
        error: null,
        data: [{ id: "1" }],
        isEmpty: false,
      })
    ).toBe("ready");
  });
});

describe("plainMessage and describePlainError", () => {
  it("maps network, server, notfound, stale, policy, approval, validation, and unknown errors accurately", () => {
    expect(plainMessage(new ApiError(0, "NETWORK_ERROR", "raw"))).toBe(PLAIN_OFFLINE_MESSAGE);
    expect(plainMessage(new TypeError("Failed to fetch"))).toBe(PLAIN_OFFLINE_MESSAGE);

    expect(plainMessage(new ApiError(500, "SERVER_ERROR", "Traceback: boom"))).toBe(
      PLAIN_SERVER_ERROR_MESSAGE
    );
    expect(plainMessage(new ApiError(503, "HTTP_503", '{"error":"down"}'))).toBe(
      PLAIN_SERVER_ERROR_MESSAGE
    );

    expect(plainMessage(new ApiError(404, "NOT_FOUND", "Item missing"))).toBe(
      PLAIN_NOT_FOUND_MESSAGE
    );

    expect(
      plainMessage(new ApiError(409, "STALE_PLAN", "This plan is out of date. Review it again."))
    ).toBe(PLAIN_STALE_PLAN_MESSAGE);
    expect(
      plainMessage(new ApiError(409, "STALE_PATCH", "This plan is out of date. Review it again."))
    ).toBe(PLAIN_STALE_PLAN_MESSAGE);

    // E3 crash-safety codes map cleanly without leaking internal terms
    expect(
      plainMessage(
        new ApiError(
          409,
          "EXECUTOR_BUSY",
          "Another change is still finishing. Wait a moment and try again."
        )
      )
    ).toBe("Another change is still finishing. Wait a moment and try again.");
    expect(
      plainMessage(
        new ApiError(
          409,
          "NEEDS_ATTENTION_LOCK",
          "We couldn't finish undoing an earlier fix for this item. Check your calendar before doing anything else."
        )
      )
    ).toBe(
      "We couldn't finish undoing an earlier fix for this item. Check your calendar before doing anything else."
    );
    expect(
      plainMessage(
        new ApiError(
          409,
          "SEND_IN_PROGRESS",
          "This message is being sent right now and cannot be undone."
        )
      )
    ).toBe("This message is being sent right now and cannot be undone.");
    expect(
      plainMessage(
        new ApiError(
          409,
          "SEND_UNCERTAIN",
          "We couldn't confirm whether this message was sent, so it cannot be undone. Check your Sent folder before trying again."
        )
      )
    ).toBe(
      "We couldn't confirm whether this message was sent, so it cannot be undone. Check your Sent folder before trying again."
    );

    // Policy denial keeps the server's sanitized reason
    const policyReason = "Denied: recipient is not in your trusted contacts.";
    const policyDetails = describePlainError(new ApiError(403, "POLICY_DENIED", policyReason));
    expect(policyDetails.kind).toBe("policy");
    expect(policyDetails.message).toBe(policyReason);
    expect(policyDetails.developerDetail).toContain("status=403");

    // Approval & validation preserve calm wording
    expect(
      plainMessage(new ApiError(400, "APPROVAL_REQUIRED", "Tick the box on step 1 first."))
    ).toBe("Tick the box on step 1 first.");
    expect(
      plainMessage(new ApiError(422, "VALIDATION_ERROR", "End time must be after start."))
    ).toBe("End time must be after start.");

    // Raw JSON / undefined / stack traces never leak into user message
    expect(plainMessage('{"error":{"code":"HTTP_500"}}')).toBe(PLAIN_SERVER_ERROR_MESSAGE);
    expect(plainMessage("HTTP_500 undefined crash")).toBe(PLAIN_SERVER_ERROR_MESSAGE);
    expect(plainMessage(new Error("Traceback at app/main.py"))).toBe(PLAIN_SERVER_ERROR_MESSAGE);
    expect(plainMessage(null)).toBe(PLAIN_SERVER_ERROR_MESSAGE);

    // Digest extracted into developerDetail only
    const digestErr = Object.assign(new Error("boom"), { digest: "abc-123" });
    const digestInfo = describePlainError(digestErr);
    expect(digestInfo.message).toBe(PLAIN_SERVER_ERROR_MESSAGE);
    expect(digestInfo.developerDetail).toBe("Reference: abc-123");
  });

  it("scans all text helpers and error mappers for forbidden words (patch, HTTP_, {, undefined)", () => {
    const doneScan = completeScanMachine({
      readMessagesCount: 12,
      factsCount: 6,
      snagsCount: 8,
      suspiciousCount: 1,
    });
    const collected: string[] = [
      PLAIN_OFFLINE_MESSAGE,
      PLAIN_SERVER_ERROR_MESSAGE,
      PLAIN_NOT_FOUND_MESSAGE,
      PLAIN_STALE_PLAN_MESSAGE,
      PLAIN_STALE_DATA_MESSAGE,
      PLAIN_PREVIEW_STALE_REASON,
      PLAIN_PARTIAL_NAMES_MESSAGE,
      PLAIN_SETTLE_CHECK_ERROR_MESSAGE,
      SETTLE_SENT_MESSAGE,
      SETTLE_ALREADY_SENT_MESSAGE,
      SCAN_ACTIVE_STATUS_LABEL,
      ...(doneScan.phase === "done"
        ? [doneScan.announcement, doneScan.compactSummary, ...doneScan.summaryLines]
        : []),
      formatCompactScanSummary({
        readMessagesCount: 12,
        factsCount: 6,
        snagsCount: 8,
        suspiciousCount: 1,
      }),
      formatNeedsApprovalMessage(1, "Event is marked immovable."),
      formatMergeErrorForDisplay("Needs your OK: confirm step 1."),
    ];

    const endpoints: ApiEndpointKind[] = [
      "seed-reset",
      "scan",
      "loom",
      "people",
      "violations",
      "score",
      "patches-plan",
      "patches-replan",
      "patches-list",
      "patches-create",
      "patches-send",
      "patch-get",
      "patch-preview",
      "patch-settle",
      "merge",
      "revert",
      "audit",
      "safety-check",
      "evals",
    ];
    const statuses = [0, 400, 403, 404, 409, 422, 500, 503];
    for (const endpoint of endpoints) {
      for (const status of statuses) {
        const mapped = mapHttpError(status, endpoint, null);
        collected.push(mapped.message, toUserErrorMessage(mapped), plainMessage(mapped));
      }
    }

    const patches = patchesFixture as ChangeSet[];
    const violations = violationsFixture as Violation[];
    const peopleById = peopleFixture.people as Record<string, string>;
    const auditEntries = auditFixture.entries as AuditEntry[];

    for (const patch of patches) {
      const pos = describePatchPlanPosition(patch, patches);
      collected.push(pos.positionLabel, pos.verificationSentence);
      for (const action of patch.actions) {
        const described = describeAction(action, { peopleById });
        collected.push(described.summary);
        const pol = describePolicy(action.policy);
        collected.push(pol.label, pol.reason);
      }
      const lock = getMergedPatchUndoLock(patch, patches, {});
      if (lock) {
        collected.push(lock.careLabel, lock.explanation, lock.recoveryHint);
      }
    }

    for (const entry of auditEntries) {
      const desc = describeAuditEntry(entry, { peopleById, patches, violations });
      collected.push(desc.title, desc.detail, desc.actorLabel);
      if (desc.linkTarget) collected.push(desc.linkTarget.label);
    }

    for (const status of [
      computeChainStatus(auditEntries, { isSample: true, chainValid: true }),
      computeChainStatus(auditEntries, { isSample: false, chainValid: true }),
      computeChainStatus(auditEntries, { isSample: false, chainValid: false, firstBrokenSeq: 5 }),
      computeChainStatus(auditEntries, {
        isSample: false,
        chainValid: false,
        firstBrokenSeq: null,
      }),
    ]) {
      collected.push(status.headline, status.label);
    }

    const weekLayout = buildWeekLayout(loomFixture as unknown as LoomResponse);
    const placed = layoutSnags(violations, weekLayout);
    for (const snag of placed.snags) {
      const labels = formatSnagLabels(snag, placed.snags.length);
      collected.push(labels.titleWithNumber, labels.railAriaLabel, labels.liveAnnouncement);
      const ev = formatSnagEvidence(snag.violation);
      if (ev) {
        collected.push(ev.attribution);
        if (ev.quote) collected.push(ev.quote);
      }
    }

    assertNoForbiddenUserCopy(collected);
  });
});

describe("shared state components and error boundaries (SSR)", () => {
  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("renders LoadingSkeleton with aria-busy, reserved height, delayed visibility, and zero live regions", () => {
    const delayedHtml = renderToStaticMarkup(
      React.createElement(LoadingSkeleton, { label: "Loading week", minHeight: 320, delayMs: 300 })
    );
    expect(delayedHtml).toContain('aria-busy="true"');
    expect(delayedHtml).toContain("min-height:320px");
    expect(delayedHtml).toContain('data-skeleton-visible="false"');
    expect(delayedHtml).not.toContain("aria-live");
    expect(delayedHtml).not.toContain('role="status"');

    const immediateHtml = renderToStaticMarkup(
      React.createElement(LoadingSkeleton, { delayMs: 0, rows: 2 })
    );
    expect(immediateHtml).toContain('data-skeleton-visible="true"');
    expect(immediateHtml).toContain("motion-reduce:animate-none");
  });

  it("gates developer details strictly behind NEXT_PUBLIC_DEV_TOOLS=1 and renders clean ErrorState/StaleBanner/OfflineBanner/EmptyState", () => {
    vi.stubEnv("NEXT_PUBLIC_DEV_TOOLS", "0");
    const errOff = renderToStaticMarkup(
      React.createElement(ErrorState, {
        message: PLAIN_SERVER_ERROR_MESSAGE,
        developerDetail: "status=500 · code=SERVER_ERROR",
        onRetry: () => {},
        secondaryHref: "/app",
        secondaryLabel: "Back to the week",
        announce: true,
      })
    );
    expect(errOff).toContain('role="alert"');
    expect(errOff).toContain('tabindex="-1"');
    expect(errOff).toContain("Retry");
    expect(errOff).toContain("Back to the week");
    expect(errOff).not.toContain("Developer details");
    expect(errOff).not.toContain("SERVER_ERROR");

    const errSilent = renderToStaticMarkup(
      React.createElement(ErrorState, {
        message: PLAIN_SERVER_ERROR_MESSAGE,
        announce: false,
      })
    );
    expect(errSilent).not.toContain('role="alert"');

    vi.stubEnv("NEXT_PUBLIC_DEV_TOOLS", "1");
    const errOn = renderToStaticMarkup(
      React.createElement(ErrorState, {
        message: PLAIN_SERVER_ERROR_MESSAGE,
        developerDetail: "status=500 · code=SERVER_ERROR",
        onRetry: () => {},
      })
    );
    expect(errOn).toContain("Developer details");
    expect(errOn).toContain('aria-expanded="false"');
    expect(errOn).not.toContain("SERVER_ERROR");

    const staleHtml = renderToStaticMarkup(
      React.createElement(StaleBanner, { onRetry: () => {} })
    ).replaceAll("&#x27;", "'");
    expect(staleHtml).toContain(PLAIN_STALE_DATA_MESSAGE);
    expect(staleHtml).toContain("Retry");

    const offlineHtml = renderToStaticMarkup(
      React.createElement(OfflineBanner, { onRetry: () => {} })
    ).replaceAll("&#x27;", "'");
    expect(offlineHtml).toContain("Offline");
    expect(offlineHtml).toContain(PLAIN_OFFLINE_MESSAGE);

    const emptyHtml = renderToStaticMarkup(
      React.createElement(EmptyState, {
        title: "Nothing here yet",
        message: "Scan your week to start.",
        href: "/app",
        linkLabel: "Back to the week",
      })
    );
    expect(emptyHtml).toContain("Nothing here yet");
    expect(emptyHtml).toContain("Back to the week");
  });

  it("renders /app and root error/not-found boundaries with plain language and no raw codes", () => {
    vi.stubEnv("NEXT_PUBLIC_DEV_TOOLS", "0");
    const digestErr = Object.assign(new Error("boom"), { digest: "dig-999" });

    const appErrHtml = renderToStaticMarkup(
      React.createElement(AppSectionError, { error: digestErr, reset: () => {} })
    );
    expect(appErrHtml).toContain("Retry");
    expect(appErrHtml).toContain("Back to the week");
    expect(appErrHtml).toContain('href="/app"');
    expect(appErrHtml).not.toContain("dig-999");

    const appNotFoundHtml = renderToStaticMarkup(React.createElement(AppSectionNotFound));
    expect(appNotFoundHtml).toContain(PLAIN_NOT_FOUND_MESSAGE);
    expect(appNotFoundHtml).toContain("Retry");
    expect(appNotFoundHtml).toContain("Back to the week");
    expect(appNotFoundHtml).not.toContain("404");

    const rootErrHtml = renderToStaticMarkup(
      React.createElement(RootError, { error: digestErr, reset: () => {} })
    );
    expect(rootErrHtml).not.toContain("dig-999");
    expect(rootErrHtml).not.toContain("Reference:");

    const rootNotFoundHtml = renderToStaticMarkup(React.createElement(RootNotFound));
    expect(rootNotFoundHtml).toContain("LOOSE THREAD");
    expect(rootNotFoundHtml).not.toContain("404");

    const globalErrHtml = renderToStaticMarkup(
      React.createElement(GlobalError, { error: digestErr, reset: () => {} })
    );
    expect(globalErrHtml).toContain("SAFE RECOVERY");
    expect(globalErrHtml).not.toContain("GLOBAL RECOVERY");
    expect(globalErrHtml).not.toContain("SAFE STATE");
  });

  it("maps SANDBOX_EMPTY 409 to plain language and not stale-plan error", () => {
    const emptyErr = mapHttpError(
      409,
      "scan",
      JSON.stringify({
        error: {
          code: "SANDBOX_EMPTY",
          message: "The sandbox is empty. Load the sample week first.",
        },
      })
    );
    expect(emptyErr.status).toBe(409);
    expect(emptyErr.code).toBe("SANDBOX_EMPTY");
    expect(emptyErr.message).toBe(PLAIN_SANDBOX_EMPTY_MESSAGE);
    const details = describePlainError(emptyErr);
    expect(details.kind).toBe("generic");
    expect(details.message).toBe(PLAIN_SANDBOX_EMPTY_MESSAGE);
    assertNoForbiddenUserCopy([emptyErr.message, details.message]);
    expect(deriveViewState({ loading: false, error: emptyErr, data: null })).toBe("error");
  });

  it("maps API errors by server code first, falls back to status, and keeps requestId in dev details only", () => {
    const reqId = "01JF9M8K2N3P4Q5R6S7T8V9W0X";
    const cases: Array<{
      code: string;
      status: number;
      endpoint: ApiEndpointKind;
      expectedCode: string;
      expectedMessage: string;
    }> = [
      {
        code: "VALIDATION_ERROR",
        status: 400, // mismatched status proves code wins first
        endpoint: "settings",
        expectedCode: "VALIDATION_ERROR",
        expectedMessage: "Please check the fields you entered and try again.",
      },
      {
        code: "NOT_FOUND",
        status: 400,
        endpoint: "patch-get",
        expectedCode: "NOT_FOUND",
        expectedMessage: PLAIN_NOT_FOUND_MESSAGE,
      },
      {
        code: "STALE_PLAN",
        status: 400,
        endpoint: "merge",
        expectedCode: "STALE_PLAN",
        expectedMessage: PLAIN_STALE_PLAN_MESSAGE,
      },
      {
        code: "POLICY_DENIED",
        status: 400,
        endpoint: "merge",
        expectedCode: "POLICY_DENIED",
        expectedMessage: "Blocked by safety rules. Nothing was changed.",
      },
      {
        code: "APPROVAL_REQUIRED",
        status: 409,
        endpoint: "merge",
        expectedCode: "APPROVAL_REQUIRED",
        expectedMessage:
          "Approval required before stitching this step. Confirm each required check and try again.",
      },
      {
        code: "SANDBOX_EMPTY",
        status: 400,
        endpoint: "scan",
        expectedCode: "SANDBOX_EMPTY",
        expectedMessage: PLAIN_SANDBOX_EMPTY_MESSAGE,
      },
      {
        code: "SETTLE_ALREADY_SENT",
        status: 400,
        endpoint: "revert",
        expectedCode: "SETTLE_ALREADY_SENT",
        expectedMessage: "It was already sent. This can no longer be undone.",
      },
      {
        code: "UPSTREAM_UNAVAILABLE",
        status: 500,
        endpoint: "scan",
        expectedCode: "UPSTREAM_UNAVAILABLE",
        expectedMessage: "The service is temporarily unavailable. Nothing was changed. Try again.",
      },
      {
        code: "RATE_LIMITED",
        status: 500,
        endpoint: "scan",
        expectedCode: "RATE_LIMITED",
        expectedMessage: "Too many requests right now. Wait a moment and try again.",
      },
      {
        code: "INTERNAL_ERROR",
        status: 500,
        endpoint: "loom",
        expectedCode: "INTERNAL_ERROR",
        expectedMessage: PLAIN_SERVER_ERROR_MESSAGE,
      },
    ];

    const visibleMessages: string[] = [];
    for (const item of cases) {
      const err = mapHttpError(
        item.status,
        item.endpoint,
        JSON.stringify({ error: { code: item.code, message: "", requestId: reqId } })
      );
      expect(err.code).toBe(item.expectedCode);
      expect(err.message).toBe(item.expectedMessage);
      expect(err.requestId).toBe(reqId);
      const plain = describePlainError(err);
      expect(plain.developerDetail).toContain(`requestId=${reqId}`);
      visibleMessages.push(err.message, plain.message);
    }
    assertNoForbiddenUserCopy(visibleMessages);

    // Header X-Request-ID fallback works when body is non-JSON or omits requestId
    const headerFallback = mapHttpError(500, "loom", "Bad Gateway", reqId);
    expect(headerFallback.code).toBe("INTERNAL_ERROR");
    expect(headerFallback.requestId).toBe(reqId);
    expect(describePlainError(headerFallback).developerDetail).toContain(`requestId=${reqId}`);

    // Developer details stay hidden when NEXT_PUBLIC_DEV_TOOLS=0, shown collapsed when =1
    vi.stubEnv("NEXT_PUBLIC_DEV_TOOLS", "0");
    const htmlOff = renderToStaticMarkup(
      React.createElement(ErrorState, {
        message: PLAIN_SERVER_ERROR_MESSAGE,
        developerDetail: describePlainError(headerFallback).developerDetail,
      })
    );
    expect(htmlOff).not.toContain(reqId);
    expect(htmlOff).not.toContain("Developer details");

    vi.stubEnv("NEXT_PUBLIC_DEV_TOOLS", "1");
    const htmlOn = renderToStaticMarkup(
      React.createElement(ErrorState, {
        message: PLAIN_SERVER_ERROR_MESSAGE,
        developerDetail: describePlainError(headerFallback).developerDetail,
      })
    );
    expect(htmlOn).toContain("Developer details");
    expect(htmlOn).toContain('aria-expanded="false"');
    expect(htmlOn).not.toContain(reqId);
  });
});
