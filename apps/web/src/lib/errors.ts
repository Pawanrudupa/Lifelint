import type { ErrorResponse } from "@contracts/types";

export type ApiEndpointKind =
  | "seed-reset"
  | "scan"
  | "loom"
  | "people"
  | "violations"
  | "score"
  | "patches-plan"
  | "patches-replan"
  | "patches-list"
  | "patches-create"
  | "patches-send"
  | "patch-get"
  | "patch-preview"
  | "patch-settle"
  | "merge"
  | "revert"
  | "audit"
  | "safety-check"
  | "settings"
  | "evals";

export type MergeRecoveryAction = "test-again" | "plan-again" | "approve";

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly fieldErrors?: Record<string, string>;
  readonly requestId?: string;

  constructor(
    status: number,
    code: string,
    message: string,
    fieldErrors?: Record<string, string>,
    requestId?: string | null
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    if (fieldErrors && Object.keys(fieldErrors).length > 0) {
      this.fieldErrors = fieldErrors;
    }
    if (typeof requestId === "string" && requestId.trim()) {
      this.requestId = requestId.trim();
    }
  }
}

const STACK_TRACE_PATTERNS = [
  /traceback/i,
  /\bfile\s+"[^"]+"/i,
  /\bat\s+\S+\s*\(/i,
  /\bexception\b/i,
  /<\s*\/?\s*[a-z][^>]*>/i,
];

const SAFE_REQUEST_ID_RE = /^[A-Za-z0-9-]{8,64}$/;

function sanitizeRequestId(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.trim();
  return SAFE_REQUEST_ID_RE.test(trimmed) ? trimmed : null;
}

export function sanitizeServerMessage(raw: string | null | undefined): string | null {
  if (!raw) return null;
  const trimmed = raw.replace(/\s+/g, " ").trim();
  if (!trimmed || trimmed.length > 240) return null;
  if (
    (trimmed.startsWith("{") && trimmed.endsWith("}")) ||
    (trimmed.startsWith("[") && trimmed.endsWith("]"))
  ) {
    return null;
  }
  if (STACK_TRACE_PATTERNS.some((pattern) => pattern.test(trimmed))) {
    return null;
  }
  return trimmed;
}

export function parseServerErrorBody(rawBody: string | null): {
  code: string | null;
  message: string | null;
  fieldErrors?: Record<string, string>;
  requestId: string | null;
} {
  if (!rawBody) return { code: null, message: null, requestId: null };
  try {
    const parsed = JSON.parse(rawBody) as Partial<ErrorResponse> & { detail?: unknown };
    if (parsed && typeof parsed === "object" && parsed.error && typeof parsed.error === "object") {
      const code = typeof parsed.error.code === "string" ? parsed.error.code.trim() || null : null;
      const msg = typeof parsed.error.message === "string" ? parsed.error.message : null;
      const requestId =
        typeof parsed.error.requestId === "string"
          ? sanitizeRequestId(parsed.error.requestId)
          : null;
      let fieldErrors: Record<string, string> | undefined;
      if (parsed.error.fieldErrors && typeof parsed.error.fieldErrors === "object") {
        const clean: Record<string, string> = {};
        for (const [k, v] of Object.entries(parsed.error.fieldErrors)) {
          if (typeof v === "string") {
            const safe = sanitizeServerMessage(v);
            if (safe) clean[k] = safe;
          }
        }
        if (Object.keys(clean).length > 0) fieldErrors = clean;
      }
      return { code, message: sanitizeServerMessage(msg), fieldErrors, requestId };
    }
    if (parsed && typeof parsed === "object" && typeof parsed.detail === "string") {
      return { code: null, message: sanitizeServerMessage(parsed.detail), requestId: null };
    }
  } catch {
    return { code: null, message: sanitizeServerMessage(rawBody), requestId: null };
  }
  return { code: null, message: null, requestId: null };
}

function mapStaleMessage(serverMessage: string | null): string {
  if (serverMessage && /superseded|replaced by a new plan/i.test(serverMessage)) {
    return "This fix was replaced by a new plan. Open the new plan instead.";
  }
  if (serverMessage && /already been merged/i.test(serverMessage)) {
    return "This fix has already been merged.";
  }
  return "This plan is out of date. Review it again.";
}

function mapRevertConflictMessage(serverMessage: string | null): string {
  if (serverMessage && /queued in a settle window/i.test(serverMessage)) {
    return serverMessage;
  }
  if (serverMessage && /already.*(?:undone|reverted)/i.test(serverMessage)) {
    return "This fix has already been undone.";
  }
  const settled = Boolean(serverMessage && /settle window|already sent/i.test(serverMessage));
  return settled
    ? "Sent mail can no longer be undone after the settle window."
    : "This fix can no longer be undone.";
}

function mapByServerCode(
  code: string,
  status: number,
  endpoint: ApiEndpointKind,
  serverMessage: string | null,
  fieldErrors: Record<string, string> | undefined,
  requestId: string | null
): ApiError | null {
  switch (code) {
    case "SANDBOX_EMPTY":
      return new ApiError(
        status,
        "SANDBOX_EMPTY",
        "The sandbox is empty. Load the sample week first.",
        undefined,
        requestId
      );
    case "SETTLE_ALREADY_SENT":
      return new ApiError(
        status,
        "SETTLE_ALREADY_SENT",
        "It was already sent. This can no longer be undone.",
        undefined,
        requestId
      );
    case "EXECUTOR_BUSY":
      return new ApiError(
        status,
        "EXECUTOR_BUSY",
        "Another change is still finishing. Wait a moment and try again.",
        undefined,
        requestId
      );
    case "NEEDS_ATTENTION_LOCK":
      return new ApiError(
        status,
        "NEEDS_ATTENTION_LOCK",
        "We couldn't finish undoing an earlier fix for this item. Check your calendar before doing anything else.",
        undefined,
        requestId
      );
    case "SEND_IN_PROGRESS":
      return new ApiError(
        status,
        "SEND_IN_PROGRESS",
        "This message is being sent right now and cannot be undone.",
        undefined,
        requestId
      );
    case "SEND_UNCERTAIN":
      return new ApiError(
        status,
        "SEND_UNCERTAIN",
        "We couldn't confirm whether this message was sent, so it cannot be undone. Check your Sent folder before trying again.",
        undefined,
        requestId
      );
    case "EDIT_CONFLICT":
      return new ApiError(
        status,
        "EDIT_CONFLICT",
        serverMessage ?? "That edit creates a schedule conflict. Adjust and test again.",
        undefined,
        requestId
      );
    case "STALE_PLAN":
    case "STALE_PATCH":
      return new ApiError(
        status,
        "STALE_PLAN",
        mapStaleMessage(serverMessage),
        undefined,
        requestId
      );
    case "POLICY_DENIED":
      return new ApiError(
        status,
        "POLICY_DENIED",
        serverMessage ?? "Blocked by safety rules. Nothing was changed.",
        undefined,
        requestId
      );
    case "APPROVAL_REQUIRED":
      return new ApiError(
        status,
        "APPROVAL_REQUIRED",
        serverMessage ??
          "Approval required before stitching this step. Confirm each required check and try again.",
        undefined,
        requestId
      );
    case "SCAN_REQUIRED":
      return new ApiError(
        status,
        "SCAN_REQUIRED",
        "Scan your week first before planning fixes.",
        undefined,
        requestId
      );
    case "VALIDATION_ERROR": {
      const fallback422 =
        endpoint === "merge" || endpoint === "patch-preview"
          ? "That edit isn't valid for this step. Check the fields and try again."
          : "Please check the fields you entered and try again.";
      return new ApiError(
        status,
        "VALIDATION_ERROR",
        serverMessage ?? fallback422,
        fieldErrors,
        requestId
      );
    }
    case "NOT_FOUND":
      return new ApiError(status, "NOT_FOUND", "That no longer exists.", undefined, requestId);
    case "BAD_REQUEST":
      if (endpoint === "safety-check") {
        return new ApiError(
          status,
          "SAFETY_CHECK_FAILED",
          serverMessage ?? "Couldn't run the safety check right now.",
          undefined,
          requestId
        );
      }
      return new ApiError(
        status,
        "BAD_REQUEST",
        "That selection could not be used. Check your choices and try again.",
        undefined,
        requestId
      );
    case "CONFLICT":
      if (endpoint === "patches-send") {
        return new ApiError(
          status,
          "DRAFT_ALREADY_SCHEDULED",
          serverMessage ?? "This draft is already scheduled to send or has already been sent.",
          undefined,
          requestId
        );
      }
      if (endpoint === "revert") {
        return new ApiError(
          status,
          "REVERT_BLOCKED",
          mapRevertConflictMessage(serverMessage),
          undefined,
          requestId
        );
      }
      return new ApiError(
        status,
        "CONFLICT",
        "Your week changed before this step completed. Refresh and try again.",
        undefined,
        requestId
      );
    case "RATE_LIMITED":
      return new ApiError(
        status,
        "RATE_LIMITED",
        "Too many requests right now. Wait a moment and try again.",
        undefined,
        requestId
      );
    case "UPSTREAM_UNAVAILABLE":
      return new ApiError(
        status,
        "UPSTREAM_UNAVAILABLE",
        "The service is temporarily unavailable. Nothing was changed. Try again.",
        undefined,
        requestId
      );
    case "INTERNAL_ERROR":
      return new ApiError(
        status,
        "INTERNAL_ERROR",
        "Something went wrong on our side. Nothing was changed. Try again.",
        undefined,
        requestId
      );
    default:
      return null;
  }
}

export function mapHttpError(
  status: number,
  endpoint: ApiEndpointKind,
  rawBody: string | null,
  headerRequestId?: string | null
): ApiError {
  if (status === 0) {
    return new ApiError(
      0,
      "NETWORK_ERROR",
      "Couldn't reach the server. Nothing was changed. Try again."
    );
  }

  const {
    code: serverCode,
    message: serverMessage,
    fieldErrors,
    requestId: bodyRequestId,
  } = parseServerErrorBody(rawBody);
  const requestId = bodyRequestId ?? sanitizeRequestId(headerRequestId);

  // Code-first mapping: every stable E2 server code resolves directly before HTTP status fallback.
  if (serverCode) {
    const mappedByCode = mapByServerCode(
      serverCode,
      status,
      endpoint,
      serverMessage,
      fieldErrors,
      requestId
    );
    if (mappedByCode) {
      return mappedByCode;
    }
  }

  if (status === 409) {
    if (endpoint === "patches-send") {
      return new ApiError(
        409,
        "DRAFT_ALREADY_SCHEDULED",
        serverMessage ?? "This draft is already scheduled to send or has already been sent.",
        undefined,
        requestId
      );
    }
    if (endpoint === "merge" || endpoint === "patch-preview") {
      if (
        serverMessage &&
        /edited fix|schedule problem|no longer resolves|unresolved/i.test(serverMessage)
      ) {
        return new ApiError(409, "EDIT_CONFLICT", serverMessage, undefined, requestId);
      }
      return new ApiError(409, "STALE_PLAN", mapStaleMessage(serverMessage), undefined, requestId);
    }
    if (endpoint === "revert") {
      return new ApiError(
        409,
        "REVERT_BLOCKED",
        mapRevertConflictMessage(serverMessage),
        undefined,
        requestId
      );
    }
    return new ApiError(
      409,
      "CONFLICT",
      "Your week changed before this step completed. Refresh and try again.",
      undefined,
      requestId
    );
  }

  if (status === 403) {
    if (endpoint === "merge" || endpoint === "safety-check" || endpoint === "patches-send") {
      return new ApiError(
        403,
        "POLICY_DENIED",
        serverMessage ?? "Blocked by safety rules. Nothing was changed.",
        undefined,
        requestId
      );
    }
    return new ApiError(
      403,
      "FORBIDDEN",
      "This action isn't allowed by your safety rules.",
      undefined,
      requestId
    );
  }

  if (status === 400) {
    if (endpoint === "merge") {
      return new ApiError(
        400,
        "APPROVAL_REQUIRED",
        serverMessage ??
          "Approval required before stitching this step. Confirm each required check and try again.",
        undefined,
        requestId
      );
    }
    if (endpoint === "safety-check") {
      return new ApiError(
        400,
        "SAFETY_CHECK_FAILED",
        serverMessage ?? "Couldn't run the safety check right now.",
        undefined,
        requestId
      );
    }
    if (
      endpoint === "patches-plan" ||
      endpoint === "patches-replan" ||
      endpoint === "patches-create" ||
      endpoint === "patches-send" ||
      endpoint === "patch-preview"
    ) {
      return new ApiError(
        400,
        "SCAN_REQUIRED",
        "Scan your week first before planning fixes.",
        undefined,
        requestId
      );
    }
    return new ApiError(
      400,
      "BAD_REQUEST",
      "That selection could not be used. Check your choices and try again.",
      undefined,
      requestId
    );
  }

  if (status === 404) {
    return new ApiError(404, "NOT_FOUND", "That no longer exists.", undefined, requestId);
  }

  if (status === 422) {
    const fallback422 =
      endpoint === "merge" || endpoint === "patch-preview"
        ? "That edit isn't valid for this step. Check the fields and try again."
        : "Please check the fields you entered and try again.";
    return new ApiError(
      422,
      "VALIDATION_ERROR",
      serverMessage ?? fallback422,
      fieldErrors,
      requestId
    );
  }

  if (status === 429) {
    return new ApiError(
      429,
      "RATE_LIMITED",
      "Too many requests right now. Wait a moment and try again.",
      undefined,
      requestId
    );
  }

  if (status === 503) {
    return new ApiError(
      503,
      "UPSTREAM_UNAVAILABLE",
      "The service is temporarily unavailable. Nothing was changed. Try again.",
      undefined,
      requestId
    );
  }

  if (status >= 500) {
    return new ApiError(
      status,
      "INTERNAL_ERROR",
      "Something went wrong on our side. Nothing was changed. Try again.",
      undefined,
      requestId
    );
  }

  const safeCode =
    serverCode && /^[A-Z0-9_]{2,40}$/i.test(serverCode) ? serverCode : "REQUEST_FAILED";
  return new ApiError(
    status,
    safeCode,
    "Something went wrong on our side. Nothing was changed. Try again.",
    undefined,
    requestId
  );
}

export function toUserErrorMessage(error: unknown): string {
  if (error instanceof ApiError) {
    return error.message;
  }
  return "Something went wrong on our side. Nothing was changed. Try again.";
}

export function classifyMergeError(error: unknown): {
  status: number | null;
  code: string;
  message: string;
  recovery: MergeRecoveryAction | null;
} {
  if (!(error instanceof ApiError)) {
    return {
      status: null,
      code: "UNKNOWN_ERROR",
      message: toUserErrorMessage(error),
      recovery: null,
    };
  }

  if (error.status === 422 || error.code === "VALIDATION_ERROR") {
    return {
      status: error.status,
      code: error.code,
      message: error.message,
      recovery: "test-again",
    };
  }
  if (error.code === "EDIT_CONFLICT") {
    return {
      status: error.status,
      code: error.code,
      message: error.message,
      recovery: "test-again",
    };
  }
  if (
    error.code === "STALE_PLAN" ||
    error.code === "STALE_PATCH" ||
    error.code === "CONFLICT" ||
    error.status === 409
  ) {
    return {
      status: error.status,
      code: error.code,
      message: error.message,
      recovery: "plan-again",
    };
  }
  if (
    error.code === "APPROVAL_REQUIRED" ||
    (error.status === 400 && error.code === "APPROVAL_REQUIRED")
  ) {
    return {
      status: error.status,
      code: error.code,
      message: error.message,
      recovery: "approve",
    };
  }
  return {
    status: error.status,
    code: error.code,
    message: error.message,
    recovery: null,
  };
}
