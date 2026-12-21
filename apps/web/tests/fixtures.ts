import {
  test as base,
  expect,
  type BrowserContext,
  type ConsoleMessage,
  type Page,
  type Request,
} from "@playwright/test";
import { isBenignCancelledPrefetch } from "./runtime-guard";

export type ExpectedErrorPattern = string | RegExp;

export interface RecordedFailure {
  kind: "console.error" | "pageerror" | "requestfailed" | "nonlocal-request";
  detail: string;
  pageUrl: string;
}

interface InFlightRequestInfo {
  method: string;
  url: string;
  resourceType: string;
  startedAt: number;
  status: number | null;
}

interface CollectorState {
  failures: RecordedFailure[];
  expectedPatterns: ExpectedErrorPattern[];
  attachedPages: WeakSet<Page>;
  attachedContexts: WeakSet<BrowserContext>;
  inFlightByPage: WeakMap<Page, Map<Request, InFlightRequestInfo>>;
  lastNavigationStartedAtByPage: WeakMap<Page, number>;
}

let activeCollector: CollectorState | null = null;

function formatInFlightRequests(pending: Map<Request, InFlightRequestInfo>): string {
  const now = Date.now();
  return Array.from(pending.values())
    .map(
      (info) =>
        `  - ${info.method} ${info.url} (status=${info.status ?? "none"}, type=${info.resourceType}, age=${now - info.startedAt}ms)`
    )
    .join("\n");
}

/**
 * Strict helper: wait until all in-flight non-SSE, non-prefetch requests on `page`
 * have settled across two animation frames. On timeout, reports every request still
 * considered in flight (method, URL, HTTP status if headers arrived, type, and age).
 */
export async function waitForIdleNetwork(page: Page, timeoutMs = 10_000): Promise<void> {
  if (!activeCollector) return;
  const pending = activeCollector.inFlightByPage.get(page);
  if (!pending) return;

  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (pending.size === 0) {
      await page.evaluate(
        () =>
          new Promise<void>((resolve) =>
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
          )
      );
      if (pending.size === 0) return;
    }
    await new Promise((r) => setTimeout(r, 50));
  }

  throw new Error(
    `Timed out after ${timeoutMs}ms waiting for idle network on ${page.url() || "about:blank"}. ` +
      `Requests still in flight (${pending.size}):\n${formatInFlightRequests(pending)}`
  );
}

function isBlanketPattern(pattern: ExpectedErrorPattern): boolean {
  if (typeof pattern === "string") {
    return pattern.trim().length < 4;
  }
  const src = pattern.source.trim();
  return src === "" || src === ".*" || src === ".+" || src === "^.*$" || src === "^.+$";
}

/**
 * Declare exact substrings or RegExp patterns for console errors, page errors,
 * or failed requests that the current test deliberately provokes.
 * Blanket wildcards are rejected.
 */
export function expectErrors(patterns: readonly ExpectedErrorPattern[]): void {
  if (!activeCollector) {
    throw new Error("expectErrors() must be called inside an active Playwright test.");
  }
  if (!Array.isArray(patterns) || patterns.length === 0) {
    throw new Error("expectErrors() requires at least one non-empty pattern.");
  }
  for (const pattern of patterns) {
    if (isBlanketPattern(pattern)) {
      throw new Error(
        `Refusing blanket error pattern ${String(pattern)} in expectErrors(); declare the exact expected error.`
      );
    }
    activeCollector.expectedPatterns.push(pattern);
  }
}

function isLocalHostname(hostname: string): boolean {
  const lower = hostname.toLowerCase();
  return lower === "127.0.0.1" || lower === "localhost" || lower === "[::1]" || lower === "::1";
}

function checkRequestHost(req: Request, page: Page, collector: CollectorState): void {
  const rawUrl = req.url();
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    return;
  }
  if (parsed.protocol === "data:" || parsed.protocol === "blob:" || parsed.protocol === "about:") {
    return;
  }
  if (!isLocalHostname(parsed.hostname)) {
    collector.failures.push({
      kind: "nonlocal-request",
      detail: `${req.method()} ${rawUrl}`,
      pageUrl: page.url(),
    });
  }
}

function attachPageListeners(page: Page, collector: CollectorState): void {
  if (collector.attachedPages.has(page)) return;
  collector.attachedPages.add(page);

  page.on("console", (msg: ConsoleMessage) => {
    if (msg.type() === "error") {
      collector.failures.push({
        kind: "console.error",
        detail: msg.text(),
        pageUrl: page.url(),
      });
    }
  });

  page.on("pageerror", (err: Error) => {
    collector.failures.push({
      kind: "pageerror",
      detail: err.stack || err.message,
      pageUrl: page.url(),
    });
  });

  page.on("request", (req: Request) => {
    checkRequestHost(req, page, collector);
    if (req.isNavigationRequest() && req.frame() === page.mainFrame()) {
      collector.lastNavigationStartedAtByPage.set(page, Date.now());
    }
    const reqUrl = req.url();
    const isLongLivedOrPrefetch =
      req.resourceType() === "eventsource" ||
      reqUrl.includes("/api/events") ||
      reqUrl.includes("_rsc=");
    if (!isLongLivedOrPrefetch) {
      let pending = collector.inFlightByPage.get(page);
      if (!pending) {
        pending = new Map<Request, InFlightRequestInfo>();
        collector.inFlightByPage.set(page, pending);
      }
      pending.set(req, {
        method: req.method(),
        url: reqUrl,
        resourceType: req.resourceType(),
        startedAt: Date.now(),
        status: null,
      });
    }
  });

  page.on("response", (res) => {
    const info = collector.inFlightByPage.get(page)?.get(res.request());
    if (info) {
      info.status = res.status();
    }
  });

  page.on("requestfinished", (req: Request) => {
    collector.inFlightByPage.get(page)?.delete(req);
  });

  page.on("requestfailed", (req: Request) => {
    collector.inFlightByPage.get(page)?.delete(req);
    const failureText = req.failure()?.errorText ?? "failed";
    if (
      isBenignCancelledPrefetch({
        errorText: failureText,
        url: req.url(),
        resourceType: req.resourceType(),
        failedAtMs: Date.now(),
        lastNavigationStartedAtMs: collector.lastNavigationStartedAtByPage.get(page) ?? null,
      })
    ) {
      return;
    }
    collector.failures.push({
      kind: "requestfailed",
      detail: `${req.method()} ${req.url()} (${failureText})`,
      pageUrl: page.url(),
    });
  });
}

function attachContextListeners(context: BrowserContext, collector: CollectorState): void {
  if (collector.attachedContexts.has(context)) return;
  collector.attachedContexts.add(context);

  for (const existingPage of context.pages()) {
    attachPageListeners(existingPage, collector);
  }
  context.on("page", (newPage) => {
    attachPageListeners(newPage, collector);
  });
}

function formatFailure(item: RecordedFailure): string {
  return `[${item.kind}] ${item.detail} (page: ${item.pageUrl || "about:blank"})`;
}

function matchesPattern(
  formatted: string,
  item: RecordedFailure,
  pattern: ExpectedErrorPattern
): boolean {
  if (typeof pattern === "string") {
    return formatted.includes(pattern) || item.detail.includes(pattern);
  }
  return pattern.test(formatted) || pattern.test(item.detail);
}

export const test = base.extend<{ _runtimeGuard: void }>({
  _runtimeGuard: [
    async ({ browser, context, page }, use) => {
      const collector: CollectorState = {
        failures: [],
        expectedPatterns: [],
        attachedPages: new WeakSet<Page>(),
        attachedContexts: new WeakSet<BrowserContext>(),
        inFlightByPage: new WeakMap<Page, Map<Request, InFlightRequestInfo>>(),
        lastNavigationStartedAtByPage: new WeakMap<Page, number>(),
      };

      activeCollector = collector;
      attachContextListeners(context, collector);
      attachPageListeners(page, collector);

      const originalNewContext = browser.newContext.bind(browser);
      browser.newContext = (async (...args: Parameters<typeof browser.newContext>) => {
        const created = await originalNewContext(...args);
        attachContextListeners(created, collector);
        return created;
      }) as typeof browser.newContext;

      try {
        await use();
      } finally {
        browser.newContext = originalNewContext;
        if (activeCollector === collector) {
          activeCollector = null;
        }
      }

      const unexpected = collector.failures.filter((item) => {
        const formatted = formatFailure(item);
        return !collector.expectedPatterns.some((pattern) =>
          matchesPattern(formatted, item, pattern)
        );
      });

      if (unexpected.length > 0) {
        const lines = unexpected.map((item, idx) => `${idx + 1}. ${formatFailure(item)}`);
        throw new Error(
          `Unexpected browser runtime errors / stray requests (${unexpected.length}):\n${lines.join("\n")}`
        );
      }
    },
    { auto: true },
  ],
});

export { expect };
export type {
  Browser,
  BrowserContext,
  Locator,
  Page,
  Request,
  Response,
  Route,
  TestInfo,
} from "@playwright/test";
