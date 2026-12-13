import {
  test as base,
  expect,
  type BrowserContext,
  type ConsoleMessage,
  type Page,
  type Request,
} from "@playwright/test";

export type ExpectedErrorPattern = string | RegExp;

export interface RecordedFailure {
  kind: "console.error" | "pageerror" | "requestfailed" | "nonlocal-request";
  detail: string;
  pageUrl: string;
}

interface CollectorState {
  failures: RecordedFailure[];
  expectedPatterns: ExpectedErrorPattern[];
  attachedPages: WeakSet<Page>;
  attachedContexts: WeakSet<BrowserContext>;
  inFlightByPage: WeakMap<Page, Set<Request>>;
}

let activeCollector: CollectorState | null = null;

/**
 * Wait until all in-flight non-SSE requests on `page` have settled across
 * two animation frames so subsequent `goto`/`reload`/`close` does not abort them.
 */
export async function waitForIdleNetwork(page: Page, timeoutMs = 10_000): Promise<void> {
  if (!activeCollector) return;
  const set = activeCollector.inFlightByPage.get(page);
  if (!set) return;
  await expect
    .poll(
      async () => {
        if (set.size > 0) return false;
        await page.evaluate(
          () =>
            new Promise<void>((resolve) =>
              requestAnimationFrame(() => requestAnimationFrame(() => resolve()))
            )
        );
        return set.size === 0;
      },
      { timeout: timeoutMs }
    )
    .toBe(true);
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
    const reqUrl = req.url();
    const isLongLivedOrPrefetch =
      req.resourceType() === "eventsource" ||
      reqUrl.includes("/api/events") ||
      reqUrl.includes("_rsc=");
    if (!isLongLivedOrPrefetch) {
      let pending = collector.inFlightByPage.get(page);
      if (!pending) {
        pending = new Set<Request>();
        collector.inFlightByPage.set(page, pending);
      }
      pending.add(req);
    }
  });

  page.on("requestfinished", (req: Request) => {
    collector.inFlightByPage.get(page)?.delete(req);
  });

  page.on("requestfailed", (req: Request) => {
    collector.inFlightByPage.get(page)?.delete(req);
    const failureText = req.failure()?.errorText ?? "failed";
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
        inFlightByPage: new WeakMap<Page, Set<Request>>(),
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
