export const CANCELLED_PREFETCH_WINDOW_MS = 2_000;

export interface FailedRequestInfo {
  errorText: string;
  url: string;
  resourceType: string;
  failedAtMs: number;
  lastNavigationStartedAtMs: number | null;
}

/**
 * Return true only for a Next.js chunk prefetch cancelled mid-navigation:
 * net::ERR_ABORTED on /_next/static/chunks/ with resourceType "script" or "fetch"
 * occurring within 2 seconds after a main-frame navigation started.
 */
export function isBenignCancelledPrefetch(info: FailedRequestInfo): boolean {
  if (info.errorText !== "net::ERR_ABORTED") return false;
  if (info.resourceType !== "script" && info.resourceType !== "fetch") return false;
  if (info.lastNavigationStartedAtMs === null) return false;

  const elapsedMs = info.failedAtMs - info.lastNavigationStartedAtMs;
  if (elapsedMs < 0 || elapsedMs > CANCELLED_PREFETCH_WINDOW_MS) return false;

  try {
    const parsed = new URL(info.url);
    return parsed.pathname.includes("/_next/static/chunks/");
  } catch {
    return info.url.includes("/_next/static/chunks/");
  }
}
