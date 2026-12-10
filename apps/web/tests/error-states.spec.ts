import { spawn, type ChildProcess } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import type { ChangeSet, LoomResponse, PatchPreviewResponse } from "@contracts/types";
import auditFixture from "@contracts/fixtures/audit.json";
import loomFixture from "@contracts/fixtures/loom.json";
import patchEditMoveFixture from "@contracts/fixtures/patch-edit-move.json";
import patchSendCreateFixture from "@contracts/fixtures/patch-send-create.json";
import patchSendMergeFixture from "@contracts/fixtures/patch-send-merge.json";
import patchesFixture from "@contracts/fixtures/patches.json";
import peopleFixture from "@contracts/fixtures/people.json";
import scanFixture from "@contracts/fixtures/scan.json";
import seedResetFixture from "@contracts/fixtures/seed-reset.json";
import settleScheduledFixture from "@contracts/fixtures/settle-scheduled.json";
import violationsFixture from "@contracts/fixtures/violations.json";
import { assertLegibleAndNoOverflow, runAxeCheck } from "./helpers/merge-flow";

const WEB_ROOT = path.resolve(__dirname, "..");
const MOCK_API_BASE = "http://127.0.0.1:18999";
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

function createInitialMockState(): MockApiState {
  return {
    scanned: false,
    patches: [],
  };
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
      state.scanned = false;
      state.patches = [];
      return json(seedResetFixture);
    }

    if (method === "GET" && pathname === "/api/loom") {
      const loom = structuredClone(loomFixture) as LoomResponse;
      return json(loom);
    }

    if (method === "GET" && pathname === "/api/people") {
      return json(peopleFixture);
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

    if (method === "GET" && pathname === "/api/scan/events") {
      return route.fulfill({
        status: 200,
        headers: CORS_HEADERS,
        contentType: "text/event-stream",
        body: "",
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
      const preview = structuredClone(patchEditMoveFixture) as PatchPreviewResponse;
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

test.describe("Plain-language empty, loading, stale, and error states (route-mocked HttpClient)", () => {
  const distDirName = ".next-error-states-test";
  const distDirPath = path.join(WEB_ROOT, distDirName);
  const tsconfigPath = path.join(WEB_ROOT, "tsconfig.json");
  const nextEnvPath = path.join(WEB_ROOT, "next-env.d.ts");
  let origTsconfig: Buffer | null = null;
  let origNextEnv: Buffer | null = null;
  let webProc: ChildProcess | null = null;
  let webBaseUrl = "";

  test.beforeAll(async () => {
    test.setTimeout(90_000);
    if (fs.existsSync(tsconfigPath)) origTsconfig = fs.readFileSync(tsconfigPath);
    if (fs.existsSync(nextEnvPath)) origNextEnv = fs.readFileSync(nextEnvPath);

    const port = await getFreePort();
    webBaseUrl = `http://127.0.0.1:${port}`;
    webProc = spawn(
      process.execPath,
      [
        path.join(WEB_ROOT, "node_modules", "next", "dist", "bin", "next"),
        "dev",
        "-H",
        "127.0.0.1",
        "-p",
        String(port),
      ],
      {
        cwd: WEB_ROOT,
        env: {
          ...process.env,
          NEXT_PUBLIC_USE_FIXTURES: "0",
          NEXT_PUBLIC_API_URL: MOCK_API_BASE,
          NEXT_DIST_DIR: distDirName,
        },
        stdio: "ignore",
      }
    );

    await waitForHttpOk(`${webBaseUrl}/app`, 60_000);
  });

  test.afterAll(async () => {
    await stopChild(webProc);
    if (origTsconfig) fs.writeFileSync(tsconfigPath, origTsconfig);
    if (origNextEnv) fs.writeFileSync(nextEnvPath, origNextEnv);
    fs.rmSync(distDirPath, { recursive: true, force: true });
  });

  test("Week Loom handles offline failure, 500, >300ms/>5s slow loads, empty week, partial people failure, and scan failure with focus & axe", async ({
    browser,
  }) => {
    test.setTimeout(90_000);
    const state = createInitialMockState();
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });

    // 1) Week Loom network failure (offline) -> exact plain text, focus on banner, Retry -> focus on h1
    const page = await context.newPage();
    await installFixtureApiRoutes(page, state);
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
    await runAxeCheck(page);
    await assertLegibleAndNoOverflow(page);
    await page.setViewportSize({ width: 390, height: 844 });
    await assertLegibleAndNoOverflow(page);
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.unroute(`${MOCK_API_BASE}/api/loom*`);
    await page.getByTestId("loom-retry-button").click();
    await expect(page.getByTestId("loom-workspace")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole("heading", { level: 1, name: "Week Loom" })).toBeFocused();

    // 2) Week Loom 500 -> exact plain text, role=alert, focus, axe, 390px, Retry
    const errPage = await context.newPage();
    await installFixtureApiRoutes(errPage, state);
    await errPage.route(`${MOCK_API_BASE}/api/loom*`, async (route) => {
      await route.fulfill({
        status: 500,
        headers: CORS_HEADERS,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "HTTP_500", message: "Traceback: boom" } }),
      });
    });
    await errPage.goto(`${webBaseUrl}/app`, { waitUntil: "domcontentloaded" });
    const loomErr = errPage.getByTestId("loom-error-state");
    await expect(loomErr).toBeVisible({ timeout: 10_000 });
    await expect(loomErr).toHaveAttribute("role", "alert");
    await expect(loomErr).toContainText(
      "Something went wrong on our side. Nothing was changed. Try again."
    );
    await expect(loomErr).toBeFocused();
    await assertNoLeakyPageText(errPage);
    await runAxeCheck(errPage);
    await assertLegibleAndNoOverflow(errPage);
    await errPage.setViewportSize({ width: 390, height: 844 });
    await assertLegibleAndNoOverflow(errPage);
    await errPage.setViewportSize({ width: 1440, height: 900 });

    await errPage.unroute(`${MOCK_API_BASE}/api/loom*`);
    await errPage.getByTestId("loom-retry-button").click();
    await expect(errPage.getByTestId("loom-workspace")).toBeVisible({ timeout: 10_000 });
    await expect(errPage.getByRole("heading", { level: 1, name: "Week Loom" })).toBeFocused();
    await errPage.close();

    // 3) Slow response (>300ms and >5s) -> delayed LoadingSkeleton appears with aria-busy
    const slowPage = await context.newPage();
    await installFixtureApiRoutes(slowPage, state);
    await slowPage.route(`${MOCK_API_BASE}/api/loom*`, async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 5200));
      await route.fallback();
    });
    await slowPage.goto(`${webBaseUrl}/app`, { waitUntil: "domcontentloaded" });
    const skeleton = slowPage.getByTestId("loom-loading-skeleton");
    await expect(skeleton).toBeVisible({ timeout: 5000 });
    await expect(skeleton).toHaveAttribute("aria-busy", "true");
    await expect(skeleton).toHaveAttribute("data-skeleton-visible", "true", { timeout: 2000 });
    await slowPage.setViewportSize({ width: 390, height: 844 });
    await assertLegibleAndNoOverflow(slowPage);
    await slowPage.setViewportSize({ width: 1440, height: 900 });
    await expect(slowPage.getByTestId("loom-workspace")).toBeVisible({ timeout: 10_000 });
    await slowPage.unroute(`${MOCK_API_BASE}/api/loom*`);
    await slowPage.close();

    // 4) Empty week + partial people-map failure -> StaleBanner for names + Retry
    const emptyPage = await context.newPage();
    await installFixtureApiRoutes(emptyPage, state);
    await emptyPage.route(`${MOCK_API_BASE}/api/people*`, async (route) => {
      await route.fulfill({
        status: 500,
        headers: CORS_HEADERS,
        contentType: "application/json",
        body: "{}",
      });
    });
    await emptyPage.route(`${MOCK_API_BASE}/api/loom*`, async (route) => {
      const loom = structuredClone(loomFixture) as LoomResponse;
      loom.events = [];
      await route.fulfill({
        status: 200,
        headers: CORS_HEADERS,
        contentType: "application/json",
        body: JSON.stringify(loom),
      });
    });
    await emptyPage.goto(`${webBaseUrl}/app`, { waitUntil: "networkidle" });
    await expect(emptyPage.getByTestId("empty-week-banner")).toContainText(
      "The sandbox has no events this week."
    );
    await expect(emptyPage.getByTestId("people-partial-banner")).toContainText(
      "Some names couldn't be loaded. Try again."
    );
    await assertNoLeakyPageText(emptyPage);
    await runAxeCheck(emptyPage);
    await assertLegibleAndNoOverflow(emptyPage);
    await emptyPage.setViewportSize({ width: 390, height: 844 });
    await assertLegibleAndNoOverflow(emptyPage);

    await emptyPage.unroute(`${MOCK_API_BASE}/api/people*`);
    await emptyPage.getByTestId("people-retry-button").click();
    await expect(emptyPage.getByTestId("people-partial-banner")).toHaveCount(0);
    await emptyPage.close();

    // 5) Scan failure -> inline ErrorState near Scan my week, Retry succeeds & returns focus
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

    await context.close();
  });

  test("Patch 404, preview 500/409 stale banner with Merge disabled, settle read failure, and audit 500 retry", async ({
    browser,
  }) => {
    test.setTimeout(45_000);
    const state = createInitialMockState();
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    await installFixtureApiRoutes(page, state);

    // 1) Patch 404 -> exact plain text "That fix no longer exists."
    await page.goto(`${webBaseUrl}/app/patch/p_missing`, { waitUntil: "networkidle" });
    await expect(page.getByTestId("patch-not-found")).toContainText("That fix no longer exists.");
    await assertNoLeakyPageText(page);
    await runAxeCheck(page);

    // 2) Scan + plan -> open p_001 with preview 500 (Merge disabled) -> Retry -> preview 409 stale banner
    await page.goto(`${webBaseUrl}/app`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Scan my week" }).click();
    await expect(page.getByRole("button", { name: "Scan my week" })).toBeEnabled({
      timeout: 10_000,
    });
    await expect(page.getByRole("button", { name: "Plan fixes" })).toBeEnabled({ timeout: 10_000 });
    await page.getByRole("button", { name: "Plan fixes" }).click();
    await expect(page.getByTestId("fixes-ready-section")).toBeVisible({ timeout: 10_000 });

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

    // Now force 409 on p_002 preview -> stale preview state + Merge disabled with exact reason + Retry recovery
    await page.route(`${MOCK_API_BASE}/api/patches/p_002/preview`, async (route) => {
      await route.fulfill({
        status: 409,
        headers: CORS_HEADERS,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "STALE_GRAPH", message: "Graph version changed" } }),
      });
    });
    await page.goto(`${webBaseUrl}/app/patch/p_002`, { waitUntil: "networkidle" });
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

    // 3) Settle countdown read failure -> shows "Couldn't check the send status. Try again." with Retry
    await page.goto(`${webBaseUrl}/app/patch/p_005`, { waitUntil: "networkidle" });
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

    // 4) Audit 500 -> focus on error -> Retry -> focus on h1 "Audit trail"
    const auditPage = await context.newPage();
    await installFixtureApiRoutes(auditPage, state);
    await auditPage.route(`${MOCK_API_BASE}/api/audit*`, async (route) => {
      await route.fulfill({
        status: 500,
        headers: CORS_HEADERS,
        contentType: "application/json",
        body: "{}",
      });
    });
    await auditPage.goto(`${webBaseUrl}/app/audit`, { waitUntil: "domcontentloaded" });
    const auditErr = auditPage.getByTestId("audit-error-state");
    await expect(auditErr).toBeVisible({ timeout: 10_000 });
    await expect(auditErr).toContainText(
      "Something went wrong on our side. Nothing was changed. Try again."
    );
    await expect(auditErr).toBeFocused();
    await assertNoLeakyPageText(auditPage);
    await runAxeCheck(auditPage);
    await auditPage.unroute(`${MOCK_API_BASE}/api/audit*`);
    await auditPage.getByTestId("audit-retry-button").click();
    await expect(auditPage.getByTestId("audit-entries-list")).toBeVisible({ timeout: 8000 });
    await expect(auditPage.getByRole("heading", { level: 1, name: "Audit trail" })).toBeFocused();
    await auditPage.close();

    await context.close();
  });
});
