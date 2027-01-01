import { spawn, type ChildProcess } from "node:child_process";
import net from "node:net";
import type {
  ChangeSet,
  LoomResponse,
  PatchPreviewResponse,
  SettleSendStatus,
} from "@contracts/types";
import auditFixture from "@contracts/fixtures/audit.json";
import eventsFixture from "@contracts/fixtures/events.json";
import loomFixture from "@contracts/fixtures/loom.json";
import patchEditMoveFixture from "@contracts/fixtures/patch-edit-move.json";
import patchSendCreateFixture from "@contracts/fixtures/patch-send-create.json";
import patchSendMergeFixture from "@contracts/fixtures/patch-send-merge.json";
import patchesFixture from "@contracts/fixtures/patches.json";
import peopleFixture from "@contracts/fixtures/people.json";
import scanFixture from "@contracts/fixtures/scan.json";
import seedResetFixture from "@contracts/fixtures/seed-reset.json";
import settingsFixture from "@contracts/fixtures/settings.json";
import settleScheduledFixture from "@contracts/fixtures/settle-scheduled.json";
import violationsFixture from "@contracts/fixtures/violations.json";
import { expect, expectErrors, test, type Page } from "./fixtures";
import { expectNoSeriousAxeViolations } from "./helpers/axe-sweep";
import { assertLegibleAndNoOverflow, runAxeCheck } from "./helpers/merge-flow";
import { createTempNextApp, type TempNextApp } from "./helpers/temp-next-dir";

const MOCK_API_BASE = "http://127.0.0.1:18999";

/** Deliberate route delay (>300ms threshold and >5s slow-load check) for LoadingSkeleton coverage. */
const SLOW_LOOM_SKELETON_DELAY_MS = 5200;

const CORS_HEADERS = {
  "access-control-allow-origin": "*",
  "access-control-allow-methods": "GET,POST,PUT,DELETE,OPTIONS",
  "access-control-allow-headers": "content-type",
};

const LEAKY_PAGE_TEXT_PATTERNS: readonly { label: string; regex: RegExp }[] = [
  { label: 'word "patch"', regex: /\bpatch(?:es)?\b/i },
  { label: '"HTTP_" code', regex: /HTTP_/ },
  { label: 'raw JSON brace "{"', regex: /\{/ },
  { label: '"Traceback"', regex: /\bTraceback\b/i },
  { label: '"undefined"', regex: /\bundefined\b/i },
  { label: '"null"', regex: /\bnull\b/i },
];

async function assertNoLeakyPageText(page: Page): Promise<void> {
  const bodyText = await page.evaluate(() => document.body.innerText);
  const violations: string[] = [];
  for (const rule of LEAKY_PAGE_TEXT_PATTERNS) {
    if (rule.regex.test(bodyText)) {
      const match = bodyText.match(rule.regex);
      violations.push(`${rule.label} matched "${match?.[0] ?? ""}"`);
    }
  }
  expect(violations, `Leaky text on ${page.url()}:\n${violations.join("\n")}`).toEqual([]);
}

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        server.close(() => reject(new Error("Could not allocate local port.")));
        return;
      }
      const { port } = addr;
      server.close(() => resolve(port));
    });
  });
}

async function waitForHttpOk(url: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  let lastError = "not reached";
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
      lastError = `HTTP ${res.status}`;
    } catch (error) {
      lastError = error instanceof Error ? error.message : String(error);
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${url} (${lastError})`);
}

async function stopChild(proc: ChildProcess | null): Promise<void> {
  if (!proc || proc.killed) return;
  proc.kill("SIGTERM");
  await Promise.race([
    new Promise<void>((resolve) => proc.once("exit", () => resolve())),
    new Promise<void>((resolve) => setTimeout(resolve, 4000)),
  ]);
  if (proc.exitCode === null && !proc.killed) {
    proc.kill("SIGKILL");
  }
}

interface MockApiState {
  scanned: boolean;
  patches: ChangeSet[];
}

function resetMockState(target: MockApiState): void {
  target.scanned = false;
  target.patches = [];
}

/**
 * Installs a fixture-backed HTTP route responder for the mock API origin so
 * page.route error injections exercise the real HttpClient without a Python backend.
 */
async function installFixtureApiRoutes(page: Page, state: MockApiState): Promise<void> {
  await page.route(`${MOCK_API_BASE}/api/**`, async (route) => {
    const req = route.request();
    const url = new URL(req.url());
    const method = req.method();
    const pathname = url.pathname;

    const json = (body: unknown, status = 200) =>
      route.fulfill({
        status,
        headers: CORS_HEADERS,
        contentType: "application/json",
        body: JSON.stringify(body),
      });

    if (method === "OPTIONS") {
      return route.fulfill({ status: 204, headers: CORS_HEADERS });
    }

    if (method === "POST" && pathname === "/api/seed/reset") {
      resetMockState(state);
      return json(seedResetFixture);
    }

    if (method === "GET" && pathname === "/api/loom") {
      const loom = structuredClone(loomFixture) as LoomResponse;
      return json(loom);
    }

    if (method === "GET" && pathname === "/api/people") {
      return json(peopleFixture);
    }

    if (method === "GET" && pathname === "/api/settings") {
      return json(settingsFixture);
    }

    if (method === "PUT" && pathname === "/api/settings") {
      const body = (req.postDataJSON() ?? {}) as {
        timezone?: string;
        horizonDays?: number;
        mailLookbackDays?: number;
        workingHours?: Record<string, unknown>;
        rules?: Record<string, boolean>;
        thresholds?: Record<string, number>;
      };
      return json({
        ...settingsFixture,
        timezone: body.timezone ?? settingsFixture.timezone,
        horizonDays: body.horizonDays ?? settingsFixture.horizonDays,
        mailLookbackDays: body.mailLookbackDays ?? settingsFixture.mailLookbackDays,
        workingHours: {
          ...settingsFixture.workingHours,
          ...(body.workingHours ?? {}),
        },
        rules: {
          ...settingsFixture.rules,
          ...(body.rules ?? {}),
        },
        thresholds: {
          ...settingsFixture.thresholds,
          ...(body.thresholds ?? {}),
        },
        settingsVersion: 2,
        rulesChanged: true,
        supersededPatchIds: [],
      });
    }

    if (method === "POST" && pathname === "/api/settings/reset") {
      return json({
        ...settingsFixture,
        settingsVersion: 3,
        rulesChanged: false,
        supersededPatchIds: [],
      });
    }

    if (method === "GET" && pathname === "/api/violations") {
      return json(state.scanned ? violationsFixture : []);
    }

    if (method === "GET" && pathname === "/api/score") {
      if (!state.scanned) {
        return json({ score: 100, open: { high: 0, medium: 0, low: 0 }, scanned: false });
      }
      return json({
        score: scanFixture.score,
        open: { high: 4, medium: 2, low: 2 },
        scanned: true,
      });
    }

    if (method === "GET" && pathname === "/api/events") {
      const sseBody = (eventsFixture as Array<Record<string, unknown>>)
        .map((ev) => `data: ${JSON.stringify(ev)}\n\n`)
        .join("");
      return route.fulfill({
        status: 200,
        headers: CORS_HEADERS,
        contentType: "text/event-stream",
        body: sseBody,
      });
    }

    if (method === "POST" && pathname === "/api/scan") {
      state.scanned = true;
      return json(scanFixture);
    }

    if (method === "GET" && pathname === "/api/patches") {
      return json(state.patches);
    }

    if (
      method === "POST" &&
      (pathname === "/api/patches/plan" || pathname === "/api/patches/replan")
    ) {
      state.scanned = true;
      if (state.patches.length === 0) {
        state.patches = structuredClone(patchesFixture) as ChangeSet[];
      }
      return json(state.patches);
    }

    if (method === "POST" && pathname === "/api/patches/send") {
      const sendPatch = structuredClone(patchSendCreateFixture) as ChangeSet;
      if (!state.patches.some((p) => p.id === sendPatch.id)) {
        state.patches.push(sendPatch);
      }
      return json(sendPatch);
    }

    const previewMatch = /^\/api\/patches\/([^/]+)\/preview$/.exec(pathname);
    if (method === "GET" && previewMatch) {
      const patchId = decodeURIComponent(previewMatch[1]!);
      const preview = structuredClone(patchEditMoveFixture) as unknown as PatchPreviewResponse;
      preview.patchId = patchId;
      return json(preview);
    }

    const mergeMatch = /^\/api\/patches\/([^/]+)\/merge$/.exec(pathname);
    if (method === "POST" && mergeMatch) {
      const patchId = decodeURIComponent(mergeMatch[1]!);
      const target = state.patches.find((p) => p.id === patchId);
      if (patchId === patchSendCreateFixture.id) {
        if (target) target.status = "merged";
        return json(patchSendMergeFixture);
      }
      if (target) {
        target.status = "merged";
        const mergedActions = target.actions.map((a) => ({
          ...a,
          status: "done" as const,
          compensation:
            a.tool === "mail_create_draft"
              ? { tool: "mail_delete_draft", args: { draft_id: "d_129ab0ad3f" } }
              : a.compensation,
        }));
        target.actions = mergedActions;
        return json({
          status: "merged",
          actions: mergedActions,
          audit: [],
          score: 46,
          scoreBefore: 43,
          scoreAfter: 46,
        });
      }
      return json({ error: { code: "NOT_FOUND", message: "Patch not found" } }, 404);
    }

    const settleMatch = /^\/api\/patches\/([^/]+)\/settle$/.exec(pathname);
    if (method === "GET" && settleMatch) {
      const patchId = decodeURIComponent(settleMatch[1]!);
      if (patchId === patchSendCreateFixture.id) {
        return json(settleScheduledFixture);
      }
      return json([]);
    }

    const patchMatch = /^\/api\/patches\/([^/]+)$/.exec(pathname);
    if (method === "GET" && patchMatch) {
      const patchId = decodeURIComponent(patchMatch[1]!);
      const found = state.patches.find((p) => p.id === patchId);
      if (!found) {
        return json({ error: { code: "NOT_FOUND", message: "Patch not found" } }, 404);
      }
      return json(found);
    }

    if (method === "GET" && pathname === "/api/audit") {
      return json(auditFixture);
    }

    return json({ error: { code: "NOT_FOUND", message: "Not found" } }, 404);
  });
}

async function scanAndPlanOnMockApi(page: Page, baseUrl: string): Promise<void> {
  await page.goto(`${baseUrl}/app`, { waitUntil: "networkidle" });
  await page.getByRole("button", { name: "Scan my week" }).click();
  await expect(page.getByRole("button", { name: "Scan my week" })).toBeEnabled({ timeout: 10_000 });
  await expect(page.getByRole("button", { name: "Plan fixes" })).toBeEnabled({ timeout: 10_000 });
  await page.getByRole("button", { name: "Plan fixes" }).click();
  await expect(page.getByTestId("fixes-ready-section")).toBeVisible({ timeout: 10_000 });
  await page.waitForLoadState("networkidle");
}

test.describe("Plain-language empty, loading, stale, and error states (route-mocked HttpClient)", () => {
  let stagedApp: TempNextApp | null = null;
  let webProc: ChildProcess | null = null;
  let webBaseUrl = "";
  const mockState: MockApiState = { scanned: false, patches: [] };

  test.beforeAll(async () => {
    test.setTimeout(90_000);
    stagedApp = createTempNextApp("lifelint-error-states-");

    const port = await getFreePort();
    webBaseUrl = `http://127.0.0.1:${port}`;
    webProc = spawn(
      process.execPath,
      [stagedApp.nextBin, "dev", "-H", "127.0.0.1", "-p", String(port)],
      {
        cwd: stagedApp.appDir,
        env: {
          ...process.env,
          NEXT_PUBLIC_USE_FIXTURES: "0",
          NEXT_PUBLIC_API_URL: MOCK_API_BASE,
        },
        stdio: "ignore",
      }
    );

    await waitForHttpOk(`${webBaseUrl}/app`, 60_000);
  });

  test.afterAll(async () => {
    await stopChild(webProc);
    stagedApp?.cleanup();
  });

  test.beforeEach(async ({ page }) => {
    resetMockState(mockState);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });
    await installFixtureApiRoutes(page, mockState);
  });

  test("Week Loom network failure (offline) shows OfflineBanner, focuses banner, passes axe/390px, and retries to h1", async ({
    page,
  }) => {
    expectErrors(["net::ERR_FAILED"]);
    await page.route(`${MOCK_API_BASE}/api/loom*`, async (route) => {
      await route.abort("failed");
    });

    await page.goto(`${webBaseUrl}/app`, { waitUntil: "domcontentloaded" });
    const offlineBanner = page.getByTestId("loom-offline-banner");
    await expect(offlineBanner).toBeVisible({ timeout: 10_000 });
    await expect(offlineBanner).toContainText(
      "Couldn't reach the server. Nothing was changed. Try again."
    );
    await expect(offlineBanner).toBeFocused();
    await assertNoLeakyPageText(page);
    await expectNoSeriousAxeViolations(page, "app-offline @1440");
    await assertLegibleAndNoOverflow(page);

    await page.setViewportSize({ width: 390, height: 844 });
    await expectNoSeriousAxeViolations(page, "app-offline @390");
    await assertLegibleAndNoOverflow(page);
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.unroute(`${MOCK_API_BASE}/api/loom*`);
    await page.getByTestId("loom-retry-button").click();
    await expect(page.getByTestId("loom-workspace")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole("heading", { level: 1, name: "Week Loom" })).toBeFocused();
    await page.waitForLoadState("networkidle");
  });

  test("Week Loom 500 shows plain-language ErrorState with role=alert, focuses error, passes axe/390px, and retries to h1", async ({
    page,
  }) => {
    expectErrors(["500 (Internal Server Error)"]);
    const forcedReqId = "01JF9M8K2N3P4Q5R6S7T8V9W0X";
    await page.route(`${MOCK_API_BASE}/api/loom*`, async (route) => {
      await route.fulfill({
        status: 500,
        headers: {
          ...CORS_HEADERS,
          "X-Request-ID": forcedReqId,
          "Access-Control-Expose-Headers": "X-Request-ID",
        },
        contentType: "application/json",
        body: JSON.stringify({
          error: {
            code: "INTERNAL_ERROR",
            message: "Traceback: boom",
            requestId: forcedReqId,
          },
        }),
      });
    });

    await page.goto(`${webBaseUrl}/app`, { waitUntil: "domcontentloaded" });
    const loomErr = page.getByTestId("loom-error-state");
    await expect(loomErr).toBeVisible({ timeout: 10_000 });
    await expect(loomErr).toHaveAttribute("role", "alert");
    await expect(loomErr).toContainText(
      "Something went wrong on our side. Nothing was changed. Try again."
    );
    // With NEXT_PUBLIC_DEV_TOOLS=0, neither developer details nor requestId appear.
    await expect(loomErr.getByTestId("developer-details-toggle")).toHaveCount(0);
    await expect(loomErr).not.toContainText(forcedReqId);
    await expect(loomErr).toBeFocused();
    await assertNoLeakyPageText(page);
    await expectNoSeriousAxeViolations(page, "app-error-500 @1440");
    await assertLegibleAndNoOverflow(page);

    await page.setViewportSize({ width: 390, height: 844 });
    await expectNoSeriousAxeViolations(page, "app-error-500 @390");
    await assertLegibleAndNoOverflow(page);
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.unroute(`${MOCK_API_BASE}/api/loom*`);
    await page.getByTestId("loom-retry-button").click();
    await expect(page.getByTestId("loom-workspace")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole("heading", { level: 1, name: "Week Loom" })).toBeFocused();
    await page.waitForLoadState("networkidle");
  });

  test("Week Loom slow response (>300ms and >5s) shows delayed aria-busy LoadingSkeleton and resolves", async ({
    page,
  }) => {
    await page.route(`${MOCK_API_BASE}/api/loom*`, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, SLOW_LOOM_SKELETON_DELAY_MS));
      await route.fallback();
    });

    await page.goto(`${webBaseUrl}/app`, { waitUntil: "domcontentloaded" });
    const skeleton = page.getByTestId("loom-loading-skeleton");
    await expect(skeleton).toBeVisible({ timeout: 5000 });
    await expect(skeleton).toHaveAttribute("aria-busy", "true");
    await expect(skeleton).toHaveAttribute("data-skeleton-visible", "true", { timeout: 2000 });
    await page.setViewportSize({ width: 390, height: 844 });
    await assertLegibleAndNoOverflow(page);
    await page.setViewportSize({ width: 1440, height: 900 });
    await expect(page.getByTestId("loom-workspace")).toBeVisible({ timeout: 10_000 });
    await page.unroute(`${MOCK_API_BASE}/api/loom*`);
    await page.waitForLoadState("networkidle");
  });

  test("Empty week with failed people map shows EmptyState, partial names StaleBanner, and Retry recovery", async ({
    page,
  }) => {
    expectErrors(["500 (Internal Server Error)"]);
    await page.route(`${MOCK_API_BASE}/api/people*`, async (route) => {
      await route.fulfill({
        status: 500,
        headers: CORS_HEADERS,
        contentType: "application/json",
        body: "{}",
      });
    });
    await page.route(`${MOCK_API_BASE}/api/loom*`, async (route) => {
      const loom = structuredClone(loomFixture) as LoomResponse;
      loom.events = [];
      await route.fulfill({
        status: 200,
        headers: CORS_HEADERS,
        contentType: "application/json",
        body: JSON.stringify(loom),
      });
    });

    await page.goto(`${webBaseUrl}/app`, { waitUntil: "networkidle" });
    await expect(page.getByTestId("empty-week-banner")).toContainText(
      "The sandbox has no events this week."
    );
    await expect(page.getByTestId("people-partial-banner")).toContainText(
      "Some names couldn't be loaded. Try again."
    );
    await assertNoLeakyPageText(page);
    await runAxeCheck(page);
    await assertLegibleAndNoOverflow(page);

    await page.setViewportSize({ width: 390, height: 844 });
    await assertLegibleAndNoOverflow(page);
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.unroute(`${MOCK_API_BASE}/api/people*`);
    await page.getByTestId("people-retry-button").click();
    await expect(page.getByTestId("people-partial-banner")).toHaveCount(0);
    await page.waitForLoadState("networkidle");
  });

  test("Scan failure shows inline ErrorState near Scan my week and returns focus to button after Retry", async ({
    page,
  }) => {
    expectErrors(["500 (Internal Server Error)", "/api/events (net::ERR_ABORTED)"]);
    await page.goto(`${webBaseUrl}/app`, { waitUntil: "networkidle" });

    await page.route(`${MOCK_API_BASE}/api/scan`, async (route) => {
      if (route.request().method() === "POST") {
        await route.fulfill({
          status: 500,
          headers: CORS_HEADERS,
          contentType: "application/json",
          body: "{}",
        });
        return;
      }
      await route.fallback();
    });

    await page.getByRole("button", { name: "Scan my week" }).click();
    const scanErr = page.getByTestId("scan-error-state");
    await expect(scanErr).toBeVisible({ timeout: 8000 });
    await expect(scanErr).toContainText(
      "Something went wrong on our side. Nothing was changed. Try again."
    );
    await expect(scanErr).toBeFocused();
    await assertNoLeakyPageText(page);

    await page.unroute(`${MOCK_API_BASE}/api/scan`);
    await page.getByTestId("scan-retry-button").click();
    await expect(scanErr).toHaveCount(0, { timeout: 15_000 });
    await expect(page.locator("#scan-week-button")).toBeFocused();
    await page.waitForLoadState("networkidle");
  });

  test("Missing fix (404) renders plain-language 'That fix no longer exists.' EmptyState and passes axe", async ({
    page,
  }) => {
    expectErrors(["404 (Not Found)"]);
    await page.goto(`${webBaseUrl}/app/patch/p_missing`, { waitUntil: "networkidle" });
    await expect(page.getByTestId("patch-not-found")).toContainText("That fix no longer exists.");
    await expect(page.locator("main h1")).toHaveText("That fix no longer exists.");
    await assertNoLeakyPageText(page);
    await runAxeCheck(page);
    await assertLegibleAndNoOverflow(page);
  });

  test("Patch preview 500 disables Merge fix with stale reason and recovers on Retry", async ({
    page,
  }) => {
    expectErrors(["500 (Internal Server Error)"]);
    await scanAndPlanOnMockApi(page, webBaseUrl);

    await page.route(`${MOCK_API_BASE}/api/patches/p_001/preview`, async (route) => {
      await route.fulfill({
        status: 500,
        headers: CORS_HEADERS,
        contentType: "application/json",
        body: "{}",
      });
    });

    await page.locator('[data-patch-card="p_001"] a').click();
    await expect(page).toHaveURL(/\/app\/patch\/p_001$/);
    await expect(page.getByTestId("patch-preview-error")).toContainText(
      "Something went wrong on our side. Nothing was changed. Try again."
    );
    await expect(page.getByTestId("merge-fix-button")).toBeDisabled();
    await expect(page.getByTestId("merge-preview-stale-reason")).toHaveText(
      "The preview is out of date. Test the change again."
    );
    await assertNoLeakyPageText(page);

    await page.unroute(`${MOCK_API_BASE}/api/patches/p_001/preview`);
    await page.getByTestId("patch-preview-retry-button").click();
    await expect(page.getByTestId("patch-week-preview")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("merge-fix-button")).toBeEnabled();
    await page.waitForLoadState("networkidle");
  });

  test("Patch preview 409 shows stale-plan error, disables Merge fix, and recovers on Retry", async ({
    page,
  }) => {
    expectErrors(["409 (Conflict)"]);
    await scanAndPlanOnMockApi(page, webBaseUrl);

    await page.route(`${MOCK_API_BASE}/api/patches/p_002/preview`, async (route) => {
      await route.fulfill({
        status: 409,
        headers: CORS_HEADERS,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "STALE_GRAPH", message: "Graph version changed" } }),
      });
    });

    await page.locator('[data-patch-card="p_002"] a').click();
    await expect(page).toHaveURL(/\/app\/patch\/p_002$/);
    await expect(page.getByTestId("patch-preview-error")).toContainText(
      "This plan is out of date. Review it again."
    );
    await expect(page.getByTestId("merge-fix-button")).toBeDisabled();
    await expect(page.getByTestId("merge-preview-stale-reason")).toHaveText(
      "The preview is out of date. Test the change again."
    );
    await assertNoLeakyPageText(page);

    await page.unroute(`${MOCK_API_BASE}/api/patches/p_002/preview`);
    await page.getByTestId("patch-preview-retry-button").click();
    await expect(page.getByTestId("patch-week-preview")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("merge-fix-button")).toBeEnabled();
    await page.waitForLoadState("networkidle");
  });

  test("Settle countdown read failure shows plain-language ErrorState and recovers on Retry", async ({
    page,
  }) => {
    expectErrors(["500 (Internal Server Error)"]);
    await scanAndPlanOnMockApi(page, webBaseUrl);

    await page.locator('[data-patch-card="p_005"] a').click();
    await expect(page).toHaveURL(/\/app\/patch\/p_005$/);
    await expect(page.getByTestId("patch-week-preview")).toBeVisible({ timeout: 10_000 });
    await page.getByTestId("merge-fix-button").click();
    await expect(page.getByTestId("patch-merged-state")).toBeVisible({ timeout: 10_000 });
    await page.getByTestId("prepare-send-button").click();
    await expect(page).toHaveURL(/\/app\/patch\/p_006$/, { timeout: 10_000 });
    await page.locator('[data-testid^="approve-checkbox-"]').check();

    await page.route(`${MOCK_API_BASE}/api/patches/p_006/settle`, async (route) => {
      await route.fulfill({
        status: 500,
        headers: CORS_HEADERS,
        contentType: "application/json",
        body: "{}",
      });
    });
    await page.getByTestId("merge-fix-button").click();
    await expect(page.getByTestId("settle-error-p_006")).toContainText(
      "Couldn't check the send status. Try again.",
      { timeout: 10_000 }
    );
    await assertNoLeakyPageText(page);

    await page.unroute(`${MOCK_API_BASE}/api/patches/p_006/settle`);
    await page.getByTestId("settle-retry-button").click();
    await expect(page.getByTestId("settle-error-p_006")).toHaveCount(0, { timeout: 8000 });
    await page.waitForLoadState("networkidle");
  });

  test("Audit 500 focuses ErrorState, passes axe, and returns focus to h1 Audit trail after Retry", async ({
    page,
  }) => {
    expectErrors(["500 (Internal Server Error)"]);
    await page.route(`${MOCK_API_BASE}/api/audit*`, async (route) => {
      await route.fulfill({
        status: 500,
        headers: CORS_HEADERS,
        contentType: "application/json",
        body: "{}",
      });
    });

    await page.goto(`${webBaseUrl}/app/audit`, { waitUntil: "domcontentloaded" });
    const auditErr = page.getByTestId("audit-error-state");
    await expect(auditErr).toBeVisible({ timeout: 10_000 });
    await expect(auditErr).toContainText(
      "Something went wrong on our side. Nothing was changed. Try again."
    );
    await expect(auditErr).toBeFocused();
    await assertNoLeakyPageText(page);
    await expectNoSeriousAxeViolations(page, "audit-error-500 @1440");
    await page.setViewportSize({ width: 390, height: 844 });
    await expectNoSeriousAxeViolations(page, "audit-error-500 @390");
    await assertLegibleAndNoOverflow(page);
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.unroute(`${MOCK_API_BASE}/api/audit*`);
    await page.getByTestId("audit-retry-button").click();
    await expect(auditErr).toHaveCount(0, { timeout: 8000 });
    await expect(page.getByRole("heading", { level: 1, name: "Audit trail" })).toBeFocused();
    await page.waitForLoadState("networkidle");
  });

  test("App error boundary (/app/error.tsx) renders safe recovery and passes axe at 1440 and 390", async ({
    page,
  }) => {
    expectErrors([/Cannot read properties of undefined/i, /is not iterable/i, /error occurred/i]);
    await page.route(`${MOCK_API_BASE}/api/loom*`, async (route) => {
      await route.fulfill({
        status: 200,
        headers: CORS_HEADERS,
        contentType: "application/json",
        body: JSON.stringify({
          now: "2026-12-01T09:00:00+05:30",
          score: 43,
          violations: [],
          commitments: [],
        }),
      });
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${webBaseUrl}/app`, { waitUntil: "networkidle" });
    await expect(page.getByTestId("app-error-boundary")).toBeVisible({ timeout: 15_000 });
    await assertNoLeakyPageText(page);
    await expectNoSeriousAxeViolations(page, "app-error-boundary @1440");

    await page.setViewportSize({ width: 390, height: 844 });
    await expectNoSeriousAxeViolations(page, "app-error-boundary @390");
    await assertLegibleAndNoOverflow(page);
  });

  test("Settings failed save (500) preserves form values, shows plain ErrorState, and retries cleanly", async ({
    page,
  }) => {
    expectErrors(["500 (Internal Server Error)"]);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${webBaseUrl}/app/settings`, { waitUntil: "networkidle" });
    await expect(page.getByTestId("settings-form")).toBeVisible({ timeout: 10_000 });

    await page.getByTestId("settings-horizon-input").fill("21");
    await page.getByTestId("rule-toggle-NO_OVERLAP").uncheck();

    await page.route(`${MOCK_API_BASE}/api/settings`, async (route) => {
      if (route.request().method() === "PUT") {
        await route.fulfill({
          status: 500,
          headers: CORS_HEADERS,
          contentType: "application/json",
          body: JSON.stringify({ error: { code: "HTTP_500", message: "db error" } }),
        });
        return;
      }
      await route.fallback();
    });

    await page.getByTestId("settings-save-button").click();
    const saveErr = page.getByTestId("settings-save-error");
    await expect(saveErr).toBeVisible({ timeout: 10_000 });
    await expect(saveErr).toContainText(
      "Something went wrong on our side. Nothing was changed. Try again."
    );
    await assertNoLeakyPageText(page);
    // Entered values remain intact after failed save
    await expect(page.getByTestId("settings-horizon-input")).toHaveValue("21");
    await expect(page.getByTestId("rule-toggle-NO_OVERLAP")).not.toBeChecked();

    await page.unroute(`${MOCK_API_BASE}/api/settings`);
    await page.getByTestId("settings-save-retry-button").click();
    await expect(saveErr).toHaveCount(0, { timeout: 8000 });
    await expect(page.getByTestId("settings-live-status")).toHaveText(
      "Saved. Scan again to apply your new rules."
    );
  });

  test("First-run empty sandbox shows EmptyState, disables Scan with reason, loads sample week, focuses h1, and scans 8 snags", async ({
    page,
  }) => {
    let empty = true;
    await page.route(`${MOCK_API_BASE}/api/loom*`, async (route) => {
      if (empty) {
        const loom = structuredClone(loomFixture) as LoomResponse;
        loom.events = [];
        loom.commitments = [];
        loom.violations = [];
        loom.score = 100;
        await route.fulfill({
          status: 200,
          headers: CORS_HEADERS,
          contentType: "application/json",
          body: JSON.stringify(loom),
        });
        return;
      }
      await route.fallback();
    });
    await page.route(`${MOCK_API_BASE}/api/audit*`, async (route) => {
      if (empty) {
        await route.fulfill({
          status: 200,
          headers: CORS_HEADERS,
          contentType: "application/json",
          body: JSON.stringify({ entries: [], chainValid: true, firstBrokenSeq: null }),
        });
        return;
      }
      await route.fallback();
    });
    await page.route(`${MOCK_API_BASE}/api/seed/reset`, async (route) => {
      empty = false;
      await route.fallback();
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${webBaseUrl}/app`, { waitUntil: "networkidle" });
    await expect(page.getByTestId("sandbox-empty-state")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("sandbox-empty-state")).toContainText("The sandbox is empty.");
    await expect(page.getByRole("button", { name: "Load the sample week" })).toBeVisible();
    await expect(page.getByRole("button", { name: "Scan my week" })).toBeDisabled();
    await expect(page.getByTestId("scan-disabled-reason")).toHaveText(
      "Load the sample week first to scan."
    );
    await expect(page.locator("body")).not.toContainText("Nothing is snagging");
    await expect(page.locator("body")).not.toContainText("Week health 100");
    await expect(page.locator('[aria-label="Week health: not scanned yet"]')).toBeVisible();
    await assertNoLeakyPageText(page);
    await runAxeCheck(page);
    await assertLegibleAndNoOverflow(page);

    await page.setViewportSize({ width: 390, height: 844 });
    await runAxeCheck(page);
    await assertLegibleAndNoOverflow(page);
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.getByRole("button", { name: "Load the sample week" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Week Loom" })).toBeFocused({
      timeout: 10_000,
    });
    await expect(page.getByTestId("sandbox-empty-state")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Scan my week" })).toBeEnabled();

    await page.getByRole("button", { name: "Scan my week" }).click();
    await expect(page.getByTestId("loom-rail")).toContainText("Snags (8)", { timeout: 10_000 });
    await page.waitForLoadState("networkidle");
  });

  test("Interrupted fix renders Stopped safely wording at 1440px and 390px", async ({ page }) => {
    const basePatch = structuredClone(patchesFixture[0]) as ChangeSet;
    const interrupted: ChangeSet = {
      ...basePatch,
      id: "p_001",
      status: "interrupted",
      interruptedReason:
        "This fix stopped partway through. Nothing was changed. Plan again to retry.",
    };
    await page.route(`${MOCK_API_BASE}/api/patches`, async (route) => {
      await route.fulfill({
        status: 200,
        headers: CORS_HEADERS,
        contentType: "application/json",
        body: JSON.stringify([interrupted]),
      });
    });
    await page.route(`${MOCK_API_BASE}/api/patches/p_001`, async (route) => {
      await route.fulfill({
        status: 200,
        headers: CORS_HEADERS,
        contentType: "application/json",
        body: JSON.stringify(interrupted),
      });
    });
    await page.route(`${MOCK_API_BASE}/api/patches/p_001/settle`, async (route) => {
      await route.fulfill({
        status: 200,
        headers: CORS_HEADERS,
        contentType: "application/json",
        body: "[]",
      });
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${webBaseUrl}/app/patch/p_001`, { waitUntil: "networkidle" });
    await expect(page.getByTestId("patch-interrupted-state")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("patch-interrupted-message")).toHaveText(
      "This fix stopped partway through. Nothing was changed. Plan again to retry."
    );
    await expect(page.getByTestId("interrupted-plan-again-link")).toBeVisible();
    await assertNoLeakyPageText(page);
    await expectNoSeriousAxeViolations(page, "patch-interrupted @1440");

    await page.setViewportSize({ width: 390, height: 844 });
    await expectNoSeriousAxeViolations(page, "patch-interrupted @390");
    await assertLegibleAndNoOverflow(page);
  });

  test("Needs attention fix uses crimson problem style with knot and exact copy", async ({
    page,
  }) => {
    const basePatch = structuredClone(patchesFixture[0]) as ChangeSet;
    const stuck: ChangeSet = {
      ...basePatch,
      id: "p_001",
      status: "needs_attention",
      interruptedReason:
        "We couldn't finish undoing this fix. Check your calendar before doing anything else.",
    };
    await page.route(`${MOCK_API_BASE}/api/patches`, async (route) => {
      await route.fulfill({
        status: 200,
        headers: CORS_HEADERS,
        contentType: "application/json",
        body: JSON.stringify([stuck]),
      });
    });
    await page.route(`${MOCK_API_BASE}/api/patches/p_001`, async (route) => {
      await route.fulfill({
        status: 200,
        headers: CORS_HEADERS,
        contentType: "application/json",
        body: JSON.stringify(stuck),
      });
    });
    await page.route(`${MOCK_API_BASE}/api/patches/p_001/settle`, async (route) => {
      await route.fulfill({
        status: 200,
        headers: CORS_HEADERS,
        contentType: "application/json",
        body: "[]",
      });
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${webBaseUrl}/app/patch/p_001`, { waitUntil: "networkidle" });
    const card = page.getByTestId("patch-needs-attention-state");
    await expect(card).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("patch-needs-attention-message")).toHaveText(
      "We couldn't finish undoing this fix. Check your calendar before doing anything else."
    );
    await expect(card.locator("svg").first()).toBeVisible();
    await assertNoLeakyPageText(page);
    await expectNoSeriousAxeViolations(page, "patch-needs-attention @1440");

    await page.setViewportSize({ width: 390, height: 844 });
    await expectNoSeriousAxeViolations(page, "patch-needs-attention @390");
    await assertLegibleAndNoOverflow(page);
  });

  test("Expired send allows undo while sending and uncertain lock undo", async ({ page }) => {
    const sendPatch: ChangeSet = {
      ...(structuredClone(patchSendCreateFixture) as ChangeSet),
      id: "p_010",
      status: "merged",
      actions: (structuredClone(patchSendCreateFixture) as ChangeSet).actions.map((a) => ({
        ...a,
        id: a.id.replace(patchSendCreateFixture.id, "p_010"),
        status: "done" as const,
        compensation: { tool: "mail_cancel_send", args: { send_id: "s_010" } },
      })),
    };
    const baseSettle: SettleSendStatus = {
      sendId: "s_010",
      draftId: "d_neha_1",
      state: "expired",
      scheduledAt: "2026-12-05T10:00:00+00:00",
      dueAt: "2026-12-05T10:00:20+00:00",
      serverNow: "2026-12-05T10:10:00+00:00",
      remainingSeconds: 0,
      windowSeconds: 20,
      simulated: true,
    };

    await page.route(`${MOCK_API_BASE}/api/patches`, async (route) => {
      await route.fulfill({
        status: 200,
        headers: CORS_HEADERS,
        contentType: "application/json",
        body: JSON.stringify([sendPatch]),
      });
    });
    await page.route(`${MOCK_API_BASE}/api/patches/p_010`, async (route) => {
      await route.fulfill({
        status: 200,
        headers: CORS_HEADERS,
        contentType: "application/json",
        body: JSON.stringify(sendPatch),
      });
    });

    // 1. Expired -> undo button enabled
    await page.route(`${MOCK_API_BASE}/api/patches/p_010/settle`, async (route) => {
      await route.fulfill({
        status: 200,
        headers: CORS_HEADERS,
        contentType: "application/json",
        body: JSON.stringify([baseSettle]),
      });
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${webBaseUrl}/app/patch/p_010`, { waitUntil: "networkidle" });
    await expect(page.getByTestId("settle-outcome-text")).toContainText(
      "The send window expired before this message could go out. Nothing was sent.",
      { timeout: 10_000 }
    );
    await expect(page.getByTestId("undo-seam-ripper-button")).toBeEnabled();
    await assertNoLeakyPageText(page);
    await expectNoSeriousAxeViolations(page, "send-expired @1440");

    // 2. Sending -> undo locked
    await page.route(`${MOCK_API_BASE}/api/patches/p_010/settle`, async (route) => {
      await route.fulfill({
        status: 200,
        headers: CORS_HEADERS,
        contentType: "application/json",
        body: JSON.stringify([{ ...baseSettle, state: "sending" }]),
      });
    });
    await page.goto(`${webBaseUrl}/app/patch/p_010`, { waitUntil: "networkidle" });
    await expect(page.getByTestId("settle-outcome-text")).toContainText(
      "Sending this message now...",
      { timeout: 10_000 }
    );
    await expect(page.getByTestId("undo-seam-ripper-button")).toBeDisabled();
    await assertNoLeakyPageText(page);
    await expectNoSeriousAxeViolations(page, "send-sending @1440");

    // 3. Uncertain -> crimson knot + locked undo + no auto-retry
    await page.route(`${MOCK_API_BASE}/api/patches/p_010/settle`, async (route) => {
      await route.fulfill({
        status: 200,
        headers: CORS_HEADERS,
        contentType: "application/json",
        body: JSON.stringify([{ ...baseSettle, state: "uncertain" }]),
      });
    });
    await page.goto(`${webBaseUrl}/app/patch/p_010`, { waitUntil: "networkidle" });
    await expect(page.getByTestId("settle-outcome-text")).toContainText(
      "We couldn't confirm whether this message was sent. Check your Sent folder before trying again.",
      { timeout: 10_000 }
    );
    await expect(page.getByTestId("undo-seam-ripper-button")).toBeDisabled();
    await assertNoLeakyPageText(page);
    await expectNoSeriousAxeViolations(page, "send-uncertain @1440");
  });
});
