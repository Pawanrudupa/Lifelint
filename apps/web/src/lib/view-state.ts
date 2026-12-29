import { ApiError, sanitizeServerMessage } from "@/lib/errors";

export type ViewStateKind =
  "idle" | "loading" | "empty" | "error" | "offline" | "notfound" | "stale" | "ready";

export interface DeriveViewStateInput<T = unknown> {
  loading: boolean;
  error: unknown | null;
  data: T | null | undefined;
  isEmpty?: boolean;
  stale?: boolean;
  offline?: boolean;
}

export type PlainErrorKind =
  "offline" | "server" | "notfound" | "stale" | "policy" | "approval" | "validation" | "generic";

export interface PlainErrorDetails {
  kind: PlainErrorKind;
  message: string;
  developerDetail: string | null;
}

export const PLAIN_OFFLINE_MESSAGE = "Couldn't reach the server. Nothing was changed. Try again.";
export const PLAIN_SERVER_ERROR_MESSAGE =
  "Something went wrong on our side. Nothing was changed. Try again.";
export const PLAIN_NOT_FOUND_MESSAGE = "That no longer exists.";
export const PLAIN_STALE_PLAN_MESSAGE = "This plan is out of date. Review it again.";
export const PLAIN_STALE_DATA_MESSAGE = "Showing the last result. Couldn't refresh it. Try again.";
export const PLAIN_PREVIEW_STALE_REASON = "The preview is out of date. Test the change again.";
export const PLAIN_PARTIAL_NAMES_MESSAGE = "Some names couldn't be loaded. Try again.";
export const PLAIN_SETTLE_CHECK_ERROR_MESSAGE = "Couldn't check the send status. Try again.";
export const PLAIN_SANDBOX_EMPTY_MESSAGE = "The sandbox is empty. Load the sample week first.";

const LEAKY_UI_PATTERNS = [/\bHTTP_\d+\b/i, /[{}]/, /\btraceback\b/i, /\bundefined\b/i];

function scrubPlainUserText(text: string): string | null {
  const cleaned = sanitizeServerMessage(text);
  if (!cleaned) return null;
  if (LEAKY_UI_PATTERNS.some((pattern) => pattern.test(cleaned))) {
    return null;
  }
  return cleaned
    .replace(/\bPatches\b/g, "Fixes")
    .replace(/\bpatches\b/g, "fixes")
    .replace(/\bPatch\b/g, "Fix")
    .replace(/\bpatch\b/g, "fix");
}

function buildDeveloperDetail(error: unknown): string | null {
  if (error === null || error === undefined) return null;
  if (error instanceof ApiError) {
    const parts = [`status=${error.status}`, `code=${error.code}`];
    if (error.requestId) parts.push(`requestId=${error.requestId}`);
    if (error.message) parts.push(error.message);
    return parts.join(" · ").slice(0, 320);
  }
  if (error instanceof Error) {
    const digest =
      "digest" in error && typeof (error as { digest?: unknown }).digest === "string"
        ? (error as { digest: string }).digest
        : null;
    if (digest) {
      return `Reference: ${digest}`;
    }
    const label = error.name ? `${error.name}: ${error.message}` : error.message;
    return label.trim() ? label.trim().slice(0, 320) : null;
  }
  if (typeof error === "string" && error.trim()) {
    return error.trim().slice(0, 320);
  }
  return null;
}

export function isNetworkError(error: unknown): boolean {
  if (error instanceof ApiError) {
    return error.status === 0 || error.code === "NETWORK_ERROR";
  }
  if (error instanceof TypeError) {
    return /fetch|network|offline|load failed|failed to fetch/i.test(error.message);
  }
  if (typeof error === "string") {
    return /couldn't reach the server|failed to fetch|networkerror/i.test(error);
  }
  return false;
}

export function isNotFoundError(error: unknown): boolean {
  if (error instanceof ApiError) {
    return error.status === 404 || error.code === "NOT_FOUND";
  }
  if (typeof error === "string") {
    return error.trim() === PLAIN_NOT_FOUND_MESSAGE;
  }
  return false;
}

export function isSandboxEmptyError(error: unknown): boolean {
  return error instanceof ApiError && error.code === "SANDBOX_EMPTY";
}

export function isStaleError(error: unknown): boolean {
  if (error instanceof ApiError) {
    if (error.code === "SANDBOX_EMPTY") return false;
    return (
      error.status === 409 ||
      error.code === "STALE_PLAN" ||
      error.code === "STALE_PATCH" ||
      error.code === "CONFLICT"
    );
  }
  return false;
}

/**
 * Map any thrown error or error string into a plain-language message with optional
 * developer diagnostics (rendered only behind `NEXT_PUBLIC_DEV_TOOLS === "1"`).
 */
export function describePlainError(error: unknown): PlainErrorDetails {
  const developerDetail = buildDeveloperDetail(error);

  if (isNetworkError(error)) {
    return {
      kind: "offline",
      message: PLAIN_OFFLINE_MESSAGE,
      developerDetail,
    };
  }

  if (isNotFoundError(error)) {
    return {
      kind: "notfound",
      message: PLAIN_NOT_FOUND_MESSAGE,
      developerDetail,
    };
  }

  if (error instanceof ApiError) {
    if (error.status >= 500 || error.code === "SERVER_ERROR" || error.code === "INTERNAL_ERROR") {
      return {
        kind: "server",
        message: PLAIN_SERVER_ERROR_MESSAGE,
        developerDetail,
      };
    }

    if (error.code === "UPSTREAM_UNAVAILABLE") {
      return {
        kind: "server",
        message: "The service is temporarily unavailable. Nothing was changed. Try again.",
        developerDetail,
      };
    }

    if (error.code === "RATE_LIMITED" || error.status === 429) {
      return {
        kind: "generic",
        message: "Too many requests right now. Wait a moment and try again.",
        developerDetail,
      };
    }

    if (error.status === 403 || error.code === "POLICY_DENIED" || error.code === "FORBIDDEN") {
      const safeReason =
        scrubPlainUserText(error.message) ?? "Blocked by safety rules. Nothing was changed.";
      return {
        kind: "policy",
        message: safeReason,
        developerDetail,
      };
    }

    if (error.code === "SANDBOX_EMPTY") {
      return {
        kind: "generic",
        message: PLAIN_SANDBOX_EMPTY_MESSAGE,
        developerDetail,
      };
    }

    if (
      error.status === 409 ||
      error.code === "STALE_PLAN" ||
      error.code === "STALE_PATCH" ||
      error.code === "EDIT_CONFLICT"
    ) {
      const safeConflict = scrubPlainUserText(error.message) ?? PLAIN_STALE_PLAN_MESSAGE;
      return {
        kind: "stale",
        message: safeConflict,
        developerDetail,
      };
    }

    if (error.code === "APPROVAL_REQUIRED") {
      return {
        kind: "approval",
        message:
          scrubPlainUserText(error.message) ??
          "Approval required before stitching this step. Confirm each required check and try again.",
        developerDetail,
      };
    }

    if (error.status === 422 || error.code === "VALIDATION_ERROR") {
      return {
        kind: "validation",
        message:
          scrubPlainUserText(error.message) ?? "Please check the fields you entered and try again.",
        developerDetail,
      };
    }

    return {
      kind: "generic",
      message: scrubPlainUserText(error.message) ?? PLAIN_SERVER_ERROR_MESSAGE,
      developerDetail,
    };
  }

  if (typeof error === "string") {
    const safeString = scrubPlainUserText(error);
    if (safeString) {
      return {
        kind: "generic",
        message: safeString,
        developerDetail,
      };
    }
  }

  return {
    kind: "server",
    message: PLAIN_SERVER_ERROR_MESSAGE,
    developerDetail,
  };
}

/** Return the plain-language user message for any error without exposing codes or JSON. */
export function plainMessage(error: unknown): string {
  return describePlainError(error).message;
}

/**
 * Pure state machine helper that derives a single UI state for any data-backed region.
 * Non-empty data is never silently discarded on refresh error or staleness: it resolves to `"stale"`.
 */
export function deriveViewState<T = unknown>({
  loading,
  error,
  data,
  isEmpty,
  stale = false,
  offline = false,
}: DeriveViewStateInput<T>): ViewStateKind {
  const hasError = error !== null && error !== undefined && error !== "";
  const hasData = data !== null && data !== undefined;
  const effectiveEmpty =
    isEmpty !== undefined ? isEmpty : Array.isArray(data) ? data.length === 0 : false;

  if (hasError && isNotFoundError(error) && (!hasData || effectiveEmpty)) {
    return "notfound";
  }

  if (hasData && !effectiveEmpty) {
    if (stale || hasError) {
      return "stale";
    }
    if (offline) {
      return "offline";
    }
    return "ready";
  }

  if (loading) {
    return "loading";
  }

  if (offline || (hasError && isNetworkError(error))) {
    return "offline";
  }

  if (hasError && isStaleError(error)) {
    return "stale";
  }

  if (hasError) {
    return "error";
  }

  if (hasData && effectiveEmpty) {
    return "empty";
  }

  if (isEmpty === true) {
    return "empty";
  }

  return "idle";
}
