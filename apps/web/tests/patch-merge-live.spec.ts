import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import {
  assertLegibleAndNoOverflow,
  runAxeCheck,
  runCanonicalMergeAndReplanFlow,
  scanPlanAndOpenPatch,
} from "./helpers/merge-flow";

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

const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");
const WEB_ROOT = path.resolve(__dirname, "..");
const API_ROOT = path.join(REPO_ROOT, "services", "api");

function getApiPythonPath(): string {
  const candidates =
    process.platform === "win32"
      ? [path.join(API_ROOT, ".venv", "Scripts", "python.exe")]
      : [path.join(API_ROOT, ".venv", "bin", "python")];
  for (const candidate of candidates) {
    if (fs.existsSync(candidate)) {
      return candidate;
    }
  }
  throw new Error(`API virtualenv Python not found under ${API_ROOT}`);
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

async function stopChild(proc: ChildProcessWithoutNullStreams | null): Promise<void> {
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

test.describe("Live sandbox backend (mock mode) merge & replan e2e", () => {
  let tmpDir = "";
  let lifelintDb = "";
  let apiProc: ChildProcessWithoutNullStreams | null = null;
  let webProc: ChildProcessWithoutNullStreams | null = null;
  const apiLogs: string[] = [];
  const webLogs: string[] = [];
  const appendLog = (buf: string[], chunk: Buffer | string) => {
    buf.push(String(chunk));
    if (buf.length > 60) buf.splice(0, buf.length - 60);
  };
  let origNextEnv: string | null = null;
  let origTsconfig: string | null = null;
  let apiBaseUrl = "";
  const webBaseUrl = "http://127.0.0.1:3000";

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    const nextEnvPath = path.join(WEB_ROOT, "next-env.d.ts");
    const tsconfigPath = path.join(WEB_ROOT, "tsconfig.json");
    if (fs.existsSync(nextEnvPath)) origNextEnv = fs.readFileSync(nextEnvPath, "utf-8");
    if (fs.existsSync(tsconfigPath)) origTsconfig = fs.readFileSync(tsconfigPath, "utf-8");

    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lifelint-live-e2e-"));
    const workspaceDb = path.join(tmpDir, "workspace.db");
    lifelintDb = path.join(tmpDir, "lifelint.db");
    const liveDistRel = ".next-live-e2e";

    const apiPort = await getFreePort();
    apiBaseUrl = `http://127.0.0.1:${apiPort}`;

    const pythonExe = getApiPythonPath();
    apiProc = spawn(
      pythonExe,
      ["-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", String(apiPort)],
      {
        cwd: API_ROOT,
        env: {
          ...process.env,
          LLM_MODE: "mock",
          MCP_TRANSPORT: "inproc",
          WORKSPACE_DB: workspaceDb,
          LIFELINT_DB: lifelintDb,
          DEMO_NOW: "2026-12-01T09:00:00+05:30",
          SETTLE_SECONDS: "3",
        },
        stdio: "pipe",
      }
    );
    apiProc.stdout.on("data", (chunk) => appendLog(apiLogs, chunk));
    apiProc.stderr.on("data", (chunk) => appendLog(apiLogs, chunk));

    await waitForHttpOk(`${apiBaseUrl}/health`, 60_000);

    // Build production live bundle into isolated distDir so .next stays untouched
    const nextBin = path.join(WEB_ROOT, "node_modules", "next", "dist", "bin", "next");
    const liveEnv = {
      ...process.env,
      NEXT_DIST_DIR: liveDistRel,
      NEXT_PUBLIC_USE_FIXTURES: "0",
      NEXT_PUBLIC_API_URL: apiBaseUrl,
    };
    const buildRes = spawnSync(process.execPath, [nextBin, "build"], {
      cwd: WEB_ROOT,
      env: liveEnv,
      stdio: "pipe",
      encoding: "utf-8",
    });
    if (buildRes.status !== 0) {
      throw new Error(`next build for live e2e failed:\n${buildRes.stderr}\n${buildRes.stdout}`);
    }

    webProc = spawn(process.execPath, [nextBin, "start", "-H", "127.0.0.1", "-p", "3000"], {
      cwd: WEB_ROOT,
      env: liveEnv,
      stdio: "pipe",
    });
    webProc.stdout.on("data", (chunk) => appendLog(webLogs, chunk));
    webProc.stderr.on("data", (chunk) => appendLog(webLogs, chunk));
    await waitForHttpOk(`${webBaseUrl}/app`, 30_000);
  });

  const pendingUrls = new Set<string>();

  test.beforeEach(({ page }) => {
    pendingUrls.clear();
    page.on("request", (req) => pendingUrls.add(`${req.method()} ${req.url()}`));
    page.on("requestfinished", (req) => pendingUrls.delete(`${req.method()} ${req.url()}`));
    page.on("requestfailed", (req) => pendingUrls.delete(`${req.method()} ${req.url()}`));
  });

  test.afterEach(async ({}, testInfo) => {
    if (testInfo.status !== testInfo.expectedStatus) {
      console.error(`[live-e2e pending urls]\n${Array.from(pendingUrls).join("\n")}`);
      console.error(`[live-e2e api logs]\n${apiLogs.join("")}`);
      console.error(`[live-e2e web logs]\n${webLogs.join("")}`);
    }
  });

  test.afterAll(async () => {
    await stopChild(webProc);
    await stopChild(apiProc);
    if (origNextEnv !== null) {
      fs.writeFileSync(path.join(WEB_ROOT, "next-env.d.ts"), origNextEnv, "utf-8");
    }
    if (origTsconfig !== null) {
      fs.writeFileSync(path.join(WEB_ROOT, "tsconfig.json"), origTsconfig, "utf-8");
    }
    fs.rmSync(path.join(WEB_ROOT, ".next-live-e2e"), { recursive: true, force: true });
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("executes scan -> plan -> merge p_001 -> auto replan p_006..p_009 against live uvicorn mock backend and checks parity", async ({
    page,
  }) => {
    const resetRes = await fetch(`${apiBaseUrl}/api/seed/reset`, { method: "POST" });
    expect(resetRes.ok).toBe(true);

    const liveObs = await runCanonicalMergeAndReplanFlow(page, {
      mode: "live",
      baseUrl: webBaseUrl,
    });
    expect(liveObs.hasSampleBadge).toBe(false);

    // Hard reload on merged p_001 shows "This fix was merged." + Week Loom fallback link (never "applied or rolled back")
    await page.goto(`${webBaseUrl}/app/patch/p_001`, { waitUntil: "networkidle" });
    const coldMergedPreview = page.getByTestId("patch-week-preview");
    await expect(coldMergedPreview).toBeVisible();
    await expect(coldMergedPreview).toContainText("This fix was merged.");
    await expect(coldMergedPreview).not.toContainText(/applied or rolled back/i);
    await expect(page.getByTestId("merged-preview-loom-link")).toHaveAttribute("href", "/app");

    // Hard reload on p_002 against live SQLite persists superseded state & redirect
    await page.goto(`${webBaseUrl}/app/patch/p_002`, { waitUntil: "networkidle" });
    await expect(page.getByTestId("patch-superseded")).toBeVisible();
    await expect(page.getByTestId("superseded-next-fix-link")).toHaveAttribute(
      "href",
      "/app/patch/p_006"
    );

    // Inspect real SQLite-backed backend state directly
    const apiPatchesRes = await fetch(`${apiBaseUrl}/api/patches`);
    expect(apiPatchesRes.ok).toBe(true);
    const apiPatches = (await apiPatchesRes.json()) as Array<{
      id: string;
      status: string;
      graphVersion: number;
      verification: { scoreBefore: number; scoreAfter: number };
    }>;

    expect(apiPatches.find((p) => p.id === "p_001")?.status).toBe("merged");
    expect(apiPatches.filter((p) => p.status === "superseded").map((p) => p.id)).toEqual([
      "p_002",
      "p_003",
      "p_004",
      "p_005",
    ]);
    const replanned = apiPatches.filter((p) => p.status === "proposed");
    expect(replanned.map((p) => p.id)).toEqual(["p_006", "p_007", "p_008", "p_009"]);
    expect(replanned.every((p) => p.graphVersion === 2)).toBe(true);
    expect(replanned.map((p) => [p.verification.scoreBefore, p.verification.scoreAfter])).toEqual([
      [67, 85],
      [85, 91],
      [91, 97],
      [97, 100],
    ]);
  });

  test("holds needle on last step and shows Waiting for the server only after 1 second, while blocking duplicate POST calls", async ({
    page,
  }) => {
    const resetRes = await fetch(`${apiBaseUrl}/api/seed/reset`, { method: "POST" });
    expect(resetRes.ok).toBe(true);

    let mergePostCount = 0;
    await page.route("**/api/patches/p_001/merge", async (route) => {
      mergePostCount += 1;
      await new Promise((r) => setTimeout(r, 1450));
      await route.continue();
    });

    await scanPlanAndOpenPatch(page, "p_001");
    const mergeBtn = page.getByTestId("merge-fix-button");
    await mergeBtn.click();
    // Attempt a duplicate click via DOM while disabled
    await page.evaluate(() => {
      document.querySelector<HTMLButtonElement>('[data-testid="merge-fix-button"]')?.click();
    });

    await expect(mergeBtn).toHaveText("Merging...");
    await expect(mergeBtn).toBeDisabled();
    await expect(mergeBtn).toHaveAttribute("aria-busy", "true");

    // Before 1s: needle reaches last step (index 1) and "Waiting for the server..." is NOT shown yet
    await page.waitForTimeout(500);
    await expect(page.getByTestId("merge-stitch-needle")).toHaveAttribute("data-needle-step", "1");
    await expect(page.getByTestId("merge-waiting-server")).toHaveCount(0);

    // After 1s (while server is still delaying): "Waiting for the server..." appears and needle stays on step 2
    await expect(page.getByTestId("merge-waiting-server")).toHaveText("Waiting for the server...", {
      timeout: 1000,
    });
    await expect(page.getByTestId("merge-stitch-needle")).toHaveAttribute("data-needle-step", "1");

    // Server resolves -> settles cleanly to Merged state with only 1 HTTP merge POST sent
    await expect(page.getByTestId("patch-merged-state")).toBeVisible({ timeout: 5000 });
    await expect(page.getByRole("button", { name: /merg/i })).toHaveCount(0);
    expect(mergePostCount).toBe(1);
  });

  test("disables Merge fix on unapproved live p_003 and sends zero merge requests when clicked", async ({
    page,
  }) => {
    const resetRes = await fetch(`${apiBaseUrl}/api/seed/reset`, { method: "POST" });
    expect(resetRes.ok).toBe(true);

    let p3MergeRequests = 0;
    page.on("request", (req) => {
      if (req.url().includes("/api/patches/p_003/merge")) {
        p3MergeRequests += 1;
      }
    });

    await scanPlanAndOpenPatch(page, "p_003");
    const mergeBtn = page.getByTestId("merge-fix-button");
    await expect(mergeBtn).toBeDisabled();
    await expect(mergeBtn).toHaveAttribute("aria-disabled", "true");
    await expect(page.getByTestId("merge-approval-needed-reason")).toHaveText(
      "1 approval still needed"
    );

    await mergeBtn.click({ force: true });
    await mergeBtn.focus();
    await page.keyboard.press("Enter");

    const blockedBox = page.getByTestId("patch-merge-error");
    await expect(blockedBox).toBeVisible();
    await expect(blockedBox).toContainText(
      "Needs your OK: 'Project review, Prof. Mehta' is marked immovable on your calendar. Tick the box on step 1."
    );
    await expect(blockedBox).not.toContainText(/Approval required|Needs approval/i);
    expect(p3MergeRequests).toBe(0);
  });

  test("live settle countdown (SETTLE_SECONDS=3): cancel inside window, expiry to Sent, and reload truth", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();

    const resetRes = await fetch(`${apiBaseUrl}/api/seed/reset`, { method: "POST" });
    expect(resetRes.ok).toBe(true);

    await page.goto(`${webBaseUrl}/app`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Scan my week" }).click();
    await expect(page.getByRole("button", { name: "Scan my week" })).toBeEnabled({
      timeout: 15_000,
    });
    await page.getByRole("button", { name: "Plan fixes" }).click();
    await expect(page.getByTestId("fixes-ready-section")).toBeVisible({ timeout: 15_000 });

    await page.locator('[data-patch-card="p_005"] a').click();
    await expect(page).toHaveURL(/\/app\/patch\/p_005$/);
    await expect(page.getByTestId("patch-week-preview")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("send-reply-panel")).toHaveCount(0);

    await page.getByTestId("merge-fix-button").click();
    await expect(page.getByTestId("patch-merged-state")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("send-reply-panel")).toBeVisible();

    // Prepare first send patch and cancel inside the real 3s window.
    await page.getByTestId("prepare-send-button").click();
    await expect(page).toHaveURL(/\/app\/patch\/p_(?!005$)\d+$/, { timeout: 10_000 });
    const sendId1 = page.url().split("/").pop() ?? "";
    expect(sendId1).not.toBe("p_005");

    await expect(page.locator("main h1")).toHaveText("Send reply to Neha");
    await expect(page.getByTestId("stitch-plan")).toContainText(
      "Cannot be undone after the settle window"
    );
    await expect(page.getByTestId("merge-fix-button")).toBeDisabled();
    await page.locator('[data-testid^="approve-checkbox-"]').check();
    await expect(page.getByTestId("merge-fix-button")).toBeEnabled();
    await page.getByTestId("merge-fix-button").click();

    const countdown1 = page.getByTestId(`settle-countdown-${sendId1}`);
    await expect(countdown1).toHaveAttribute("data-settle-state", "scheduled", { timeout: 10_000 });
    await expect(page.getByTestId("settle-timer")).toHaveText(/^Sends in [123] s$/);
    await expect(page.getByTestId("settle-simulated-note")).toHaveText(
      "Sandbox: no real message is sent"
    );

    await page.getByTestId("settle-cancel-button").click();
    await expect(page.getByTestId("patch-reverted-state")).toBeVisible({ timeout: 5000 });
    await expect(page.getByTestId("patch-reverted-status")).toHaveText(
      "Send cancelled. Your draft is still saved and nothing was sent."
    );

    const settle1Res = await fetch(`${apiBaseUrl}/api/patches/${sendId1}/settle`);
    expect(settle1Res.ok).toBe(true);
    const settle1Body = (await settle1Res.json()) as Array<{
      state: string;
      windowSeconds: number;
    }>;
    expect(settle1Body[0]?.state).toBe("cancelled");
    expect(settle1Body[0]?.windowSeconds).toBe(3);

    // Draft returns to Prepare to send; prepare a second send patch and let the 3s window expire.
    await page.getByTestId("reverted-back-to-draft-link").click();
    await expect(page).toHaveURL(/\/app\/patch\/p_005$/);
    await expect(page.getByTestId("prepare-send-button")).toBeEnabled();
    await page.getByTestId("prepare-send-button").click();
    await expect(page).toHaveURL(/\/app\/patch\/p_(?!005$)\d+$/, { timeout: 10_000 });
    const sendId2 = page.url().split("/").pop() ?? "";
    expect(sendId2).not.toBe(sendId1);

    await page.locator('[data-testid^="approve-checkbox-"]').check();
    await page.getByTestId("merge-fix-button").click();

    const countdown2 = page.getByTestId(`settle-countdown-${sendId2}`);
    await expect(countdown2).toBeVisible({ timeout: 10_000 });
    await expect(countdown2).toHaveAttribute("data-settle-state", "sent", { timeout: 8000 });
    await expect(page.getByTestId("settle-outcome-text")).toHaveText(
      "Sent. This can no longer be undone."
    );
    await expect(page.getByTestId("settle-audit-link")).toHaveAttribute(
      "href",
      `/app/audit?patch=${sendId2}`
    );
    await expect(page.getByTestId("settle-cancel-button")).toHaveCount(0);
    await expect(page.getByTestId("sent-mail-recovery")).toContainText(
      "SENT MAIL CANNOT BE UNDONE"
    );
    await expect(page.getByTestId("undo-seam-ripper-button")).toBeDisabled();

    await page.getByTestId("merge-back-to-loom-link").click();
    await expect(page).toHaveURL(/\/app$/);
    const loomSendCard = page
      .getByTestId("fixes-send-status-section")
      .locator(`[data-send-card="${sendId2}"]`);
    await expect(loomSendCard).toBeVisible();
    await expect(loomSendCard).toContainText("Sent");
    await expect(loomSendCard).toContainText("Sent. This can no longer be undone.");
    await expect(page.getByTestId("week-loom-desktop")).not.toContainText("Sent");

    // Hard reload on /app and /app/patch/[sendId2] persists Sent truth from SQLite.
    await page.reload({ waitUntil: "networkidle" });
    await expect(
      page.getByTestId("fixes-send-status-section").locator(`[data-send-card="${sendId2}"]`)
    ).toContainText("Sent. This can no longer be undone.");

    await page.goto(`${webBaseUrl}/app/patch/${sendId2}`, { waitUntil: "networkidle" });
    await expect(page.getByTestId(`settle-countdown-${sendId2}`)).toHaveAttribute(
      "data-settle-state",
      "sent"
    );
    await expect(page.getByTestId("settle-outcome-text")).toHaveText(
      "Sent. This can no longer be undone."
    );
    await expect(page.getByTestId("settle-cancel-button")).toHaveCount(0);
    await expect(page.getByTestId("undo-seam-ripper-button")).toBeDisabled();

    // Draft patch p_005 is also permanently locked against undo in SQLite after send.
    await page.goto(`${webBaseUrl}/app/patch/p_005`, { waitUntil: "networkidle" });
    await expect(page.getByTestId("sent-mail-recovery")).toContainText(
      "SENT MAIL CANNOT BE UNDONE"
    );
    await expect(page.getByTestId("undo-seam-ripper-button")).toBeDisabled();

    await context.close();
  });

  test("live post-window cancel race returns 409 SETTLE_ALREADY_SENT and hard reload preserves Sent truth", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();

    const resetRes = await fetch(`${apiBaseUrl}/api/seed/reset`, { method: "POST" });
    expect(resetRes.ok).toBe(true);

    await page.goto(`${webBaseUrl}/app`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Scan my week" }).click();
    await expect(page.getByRole("button", { name: "Scan my week" })).toBeEnabled({
      timeout: 15_000,
    });
    await page.getByRole("button", { name: "Plan fixes" }).click();
    await expect(page.getByTestId("fixes-ready-section")).toBeVisible({ timeout: 15_000 });

    await page.locator('[data-patch-card="p_005"] a').click();
    await expect(page).toHaveURL(/\/app\/patch\/p_005$/);
    await expect(page.getByTestId("patch-week-preview")).toBeVisible({ timeout: 10_000 });
    await page.getByTestId("merge-fix-button").click();
    await expect(page.getByTestId("patch-merged-state")).toBeVisible({ timeout: 10_000 });

    await page.getByTestId("prepare-send-button").click();
    await expect(page).toHaveURL(/\/app\/patch\/p_(?!005$)\d+$/, { timeout: 10_000 });
    const sendId = page.url().split("/").pop() ?? "";

    // Hold background GET /settle polls after the merge fetch so Cancel stays clickable past the 3s window.
    let getSettleCount = 0;
    let holdPolls = true;
    let releasePolls: () => void = () => {};
    const pollsGate = new Promise<void>((resolve) => {
      releasePolls = resolve;
    });
    await page.route(`**/api/patches/${sendId}/settle`, async (route) => {
      getSettleCount += 1;
      if (holdPolls && getSettleCount >= 2) {
        await Promise.race([pollsGate, new Promise((r) => setTimeout(r, 8000))]);
      }
      await route.continue().catch(() => undefined);
    });

    await page.locator('[data-testid^="approve-checkbox-"]').check();
    await page.getByTestId("merge-fix-button").click();
    await expect(page.getByTestId(`settle-countdown-${sendId}`)).toHaveAttribute(
      "data-settle-state",
      "scheduled",
      { timeout: 10_000 }
    );
    await expect(page.getByTestId("settle-cancel-button")).toBeEnabled();

    // Wait past the 3s backend settle window while the UI still displays scheduled state.
    await page.waitForTimeout(3500);
    const revertResponsePromise = page.waitForResponse(
      (res) =>
        res.url().includes(`/api/patches/${sendId}/revert`) && res.request().method() === "POST"
    );
    await page.getByTestId("settle-cancel-button").click();
    const revertResponse = await revertResponsePromise;
    expect(revertResponse.status()).toBe(409);
    const revertBody = (await revertResponse.json()) as {
      error?: { code?: string; message?: string };
    };
    expect(revertBody.error?.code).toBe("SETTLE_ALREADY_SENT");
    holdPolls = false;
    releasePolls();

    await expect(page.getByTestId(`settle-countdown-${sendId}`)).toHaveAttribute(
      "data-settle-state",
      "sent",
      { timeout: 5000 }
    );
    await expect(page.getByTestId("settle-outcome-text")).toHaveText(
      "It was already sent. This can no longer be undone."
    );
    await expect(page.getByTestId("patch-merge-error")).toHaveCount(0);
    await expect(page.getByTestId("app-toast")).toHaveCount(0);
    await page.unroute(`**/api/patches/${sendId}/settle`);

    // Hard reload verifies persisted Sent state and intact audit hash chain.
    await page.goto(`${webBaseUrl}/app/patch/${sendId}`, { waitUntil: "networkidle" });
    await expect(page.getByTestId(`settle-countdown-${sendId}`)).toHaveAttribute(
      "data-settle-state",
      "sent"
    );
    await expect(page.getByTestId("settle-outcome-text")).toHaveText(
      "Sent. This can no longer be undone."
    );

    const auditRes = await fetch(`${apiBaseUrl}/api/audit`);
    expect(auditRes.ok).toBe(true);
    const auditBody = (await auditRes.json()) as {
      chainValid: boolean;
      entries: Array<{ event: string }>;
    };
    expect(auditBody.chainValid).toBe(true);
    expect(auditBody.entries.some((e) => e.event === "settle.sent")).toBe(true);

    await context.close();
  });

  test("live seam-ripper undo handles 409 recovery, >1s server wait, and persists reverted score 43 across reload", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
    });
    const page = await context.newPage();

    const resetRes = await fetch(`${apiBaseUrl}/api/seed/reset`, { method: "POST" });
    expect(resetRes.ok).toBe(true);

    await page.goto(`${webBaseUrl}/app`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Scan my week" }).click();
    await expect(page.getByRole("button", { name: "Scan my week" })).toBeEnabled({
      timeout: 15_000,
    });
    await page.getByRole("button", { name: "Plan fixes" }).click();
    await expect(page.getByTestId("fixes-ready-section")).toBeVisible({ timeout: 15_000 });

    await page.locator('[data-patch-card="p_001"] a').click();
    await expect(page).toHaveURL(/\/app\/patch\/p_001$/);
    await expect(page.getByTestId("patch-week-preview")).toBeVisible({ timeout: 10_000 });
    await page.getByTestId("merge-fix-button").click();
    await expect(page.getByTestId("patch-merged-state")).toBeVisible({ timeout: 10_000 });
    await expect(page.locator("header").getByLabel(/Week health:/)).toHaveAttribute(
      "aria-label",
      "Week health: 67 out of 100"
    );

    // First attempt returns a transient 409 error -> calm inline recovery UI without losing state.
    let revertCallCount = 0;
    await page.route("**/api/patches/p_001/revert", async (route) => {
      if (route.request().method() !== "POST") {
        await route.continue();
        return;
      }
      revertCallCount += 1;
      if (revertCallCount === 1) {
        await route.fulfill({
          status: 409,
          contentType: "application/json",
          body: JSON.stringify({
            error: { code: "REVERT_BLOCKED", message: "Revert temporarily blocked." },
          }),
        });
        return;
      }
      // Second attempt holds >1s so "Waiting for the server..." renders cleanly before SQLite revert completes.
      await new Promise((r) => setTimeout(r, 1250));
      await route.continue();
    });

    await page.getByTestId("undo-seam-ripper-button").click();
    await expect(page.getByTestId("patch-revert-error")).toBeVisible({ timeout: 5000 });
    await expect(page.getByTestId("revert-recovery-refresh")).toBeVisible();

    await page.getByTestId("undo-seam-ripper-button").click();
    await expect(page.getByTestId("undo-waiting-server")).toHaveText("Waiting for the server...", {
      timeout: 5000,
    });
    await expect(page.getByTestId("patch-reverted-state")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("patch-reverted-status")).toHaveText(
      "Changes undone. Your week is back as it was."
    );
    await expect(page.locator("header").getByLabel(/Week health:/)).toHaveAttribute(
      "aria-label",
      "Week health: 43 out of 100"
    );
    await page.unroute("**/api/patches/p_001/revert");

    // Hard reload verifies reverted status, 8 snags, and score 43 persisted in live SQLite.
    await page.reload({ waitUntil: "networkidle" });
    await expect(page.getByTestId("patch-reverted-state")).toBeVisible();
    await expect(page.locator("header").getByLabel(/Week health:/)).toHaveAttribute(
      "aria-label",
      "Week health: 43 out of 100"
    );
    await page.getByTestId("reverted-back-to-loom-link").click();
    await expect(page).toHaveURL(/\/app$/);
    await expect(page.getByTestId("loom-rail")).toContainText("Snags (8)");

    await context.close();
  });

  test("live GET /api/people excludes untrusted contacts and shows real names in counterparties, drafts, and /app/audit", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();

    const resetRes = await fetch(`${apiBaseUrl}/api/seed/reset`, { method: "POST" });
    expect(resetRes.ok).toBe(true);

    await page.goto(`${webBaseUrl}/app`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Scan my week" }).click();
    await expect(page.getByRole("button", { name: "Scan my week" })).toBeEnabled({
      timeout: 15_000,
    });

    // Live /api/people includes trusted contacts only and never returns emails or extracted untrusted IDs.
    const peopleRes = await fetch(`${apiBaseUrl}/api/people`);
    expect(peopleRes.ok).toBe(true);
    const peopleBody = (await peopleRes.json()) as { people: Record<string, string> };
    expect(peopleBody.people).toEqual({
      p_ananya: "Ananya Rao",
      p_dev: "Dev Kulkarni",
      p_mehta: "Prof. Mehta",
      p_neha: "Neha Sharma",
      p_rohan: "Rohan Iyer",
    });

    const rail = page.getByTestId("loom-rail");
    await expect(rail.locator('[data-snag-counterparty="v_002"]')).toHaveText("With Dev Kulkarni");
    await expect(rail.locator('[data-snag-counterparty="v_006"]')).toHaveCount(0);
    await expect(rail.locator('[data-snag-counterparty="v_007"]')).toHaveCount(0);

    await page.getByRole("button", { name: "Plan fixes" }).click();
    await expect(page.getByTestId("fixes-ready-section")).toBeVisible({ timeout: 15_000 });
    await page.locator('[data-patch-card="p_005"] a').click();
    await expect(page).toHaveURL(/\/app\/patch\/p_005$/);

    await expect(page.getByTestId("stitch-sentence-p_005_a_1")).toHaveText(
      "Draft a reply to Neha Sharma (nothing is sent)"
    );
    await expect(page.locator('[data-resolved-counterparty="v_008"]')).toHaveText(
      "With Neha Sharma"
    );

    await page.getByTestId("merge-fix-button").click();
    await expect(page.getByTestId("patch-merged-state")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("send-reply-panel")).toContainText(
      "Your draft to Neha Sharma is saved."
    );

    await page.getByTestId("merge-back-to-loom-link").click();
    await expect(page).toHaveURL(/\/app$/);
    await expect(page.locator('[data-draft-patch="p_005"]')).toContainText("To: Neha Sharma");

    // Live /app/audit resolves real trusted names across SQLite audit log even after cold load.
    await page.goto(`${webBaseUrl}/app/audit`, { waitUntil: "networkidle" });
    await expect(page.getByTestId("audit-entries-list")).toContainText(
      "Saved email draft to Neha Sharma"
    );
    await expect(page.getByTestId("audit-entries-list")).not.toContainText(/p_neha|@/);

    await context.close();
  });

  test("live /app/audit verifies chain, supports empty/loading/error-retry/Show-older states, and reports Chain broken at entry N on SQLite tamper", async ({
    browser,
  }) => {
    const shotDir = process.env.LIFELINT_SCREENSHOTS_DIR;
    const captureShot = async (page: import("@playwright/test").Page, name: string) => {
      if (!shotDir) return;
      fs.mkdirSync(shotDir, { recursive: true });
      await page.screenshot({ path: path.join(shotDir, name), fullPage: true });
    };

    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();

    // 1) Loading skeleton -> 500 error + Retry -> empty state via live HTTP route interception.
    let auditRouteCall = 0;
    await page.route("**/api/audit*", async (route) => {
      auditRouteCall += 1;
      if (auditRouteCall === 1) {
        await new Promise((resolve) => setTimeout(resolve, 250));
        await route.fulfill({
          status: 500,
          contentType: "application/json",
          body: JSON.stringify({ error: { code: "HTTP_500", message: "Audit store unavailable" } }),
        });
        return;
      }
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          entries: [],
          chainValid: true,
          firstBrokenSeq: null,
          isSample: false,
        }),
      });
    });

    await page.goto(`${webBaseUrl}/app/audit`, { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("audit-loading-skeleton")).toBeVisible();
    await expect(page.getByTestId("audit-error-state")).toBeVisible({ timeout: 5000 });
    await page.getByTestId("audit-retry-button").click();
    await expect(page.getByTestId("audit-empty-state")).toContainText(
      "Nothing has happened yet. Scan your week to start the trail."
    );
    await page.unroute("**/api/audit*");

    // 2) Pagination (> 50 entries) moves focus to the first newly revealed entry on "Show older".
    await page.route("**/api/audit*", async (route) => {
      const syntheticEntries = Array.from({ length: 62 }, (_, idx) => {
        const seq = idx + 1;
        return {
          seq,
          ts: "2026-12-01T09:00:00+05:30",
          actor: seq % 2 === 0 ? "user" : "system",
          event: "scan.started",
          payload: { batch: seq },
          hash: `hash${String(seq).padStart(4, "0")}abcdef1234`,
          prevHash: `prev${String(Math.max(0, seq - 1)).padStart(4, "0")}abcdef1234`,
        };
      });
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          entries: syntheticEntries,
          chainValid: true,
          firstBrokenSeq: null,
          isSample: false,
        }),
      });
    });

    await page.goto(`${webBaseUrl}/app/audit`, { waitUntil: "networkidle" });
    await expect(page.getByTestId("audit-entries-list").locator("li")).toHaveCount(50);
    await expect(page.getByTestId("audit-show-older-button")).toBeVisible();
    await page.getByTestId("audit-show-older-button").click();
    await expect(page.getByTestId("audit-entries-list").locator("li")).toHaveCount(62);
    // Item at index 50 (0-based) in descending seq order is seq = 12 (62 - 50).
    await expect(page.locator('[data-audit-seq="12"]')).toBeFocused();
    await page.unroute("**/api/audit*");

    // 3) Real live sandbox session: scan -> plan -> merge p_001 -> open audit -> "Chain verified".
    const resetRes = await fetch(`${apiBaseUrl}/api/seed/reset`, { method: "POST" });
    expect(resetRes.ok).toBe(true);

    await page.goto(`${webBaseUrl}/app`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Scan my week" }).click();
    await expect(page.getByRole("button", { name: "Scan my week" })).toBeEnabled({
      timeout: 15_000,
    });
    await page.getByRole("button", { name: "Plan fixes" }).click();
    await expect(page.getByTestId("fixes-ready-section")).toBeVisible({ timeout: 15_000 });
    await page.locator('[data-patch-card="p_001"] a').click();
    await expect(page).toHaveURL(/\/app\/patch\/p_001$/);
    await page.getByTestId("merge-fix-button").click();
    await expect(page.getByTestId("patch-merged-state")).toBeVisible({ timeout: 10_000 });

    const deepLink = page
      .getByTestId("patch-merged-state")
      .getByRole("link", { name: "View audit trail" });
    await expect(deepLink).toHaveAttribute("href", "/app/audit?patch=p_001");
    await deepLink.click();
    await expect(page).toHaveURL(/\/app\/audit\?patch=p_001$/);

    await expect(page.getByTestId("audit-chain-banner")).toHaveAttribute(
      "data-chain-status",
      "verified"
    );
    await expect(page.getByTestId("audit-chain-summary")).toContainText(
      /^\d+ entries\. Chain verified\.$/
    );
    await expect(page.getByTestId("audit-chain-banner")).toContainText(
      "Sandbox: nothing real is changed or sent."
    );
    await expect(page.getByTestId("audit-patch-filter-bar")).toBeVisible();
    await expect(page.getByTestId("audit-entries-list")).toContainText(
      'Finished stitching "Block time for promised deliverables"'
    );

    await page.getByTestId("audit-clear-patch-filter").click();
    await expect(page).toHaveURL(/\/app\/audit$/);
    await captureShot(page, "b13b-audit-verified-1440.png");

    await page.setViewportSize({ width: 390, height: 844 });
    await captureShot(page, "b13b-audit-verified-390.png");
    await page.setViewportSize({ width: 1440, height: 900 });

    // Filter by actor + search on live trail.
    await page.getByTestId("audit-actor-chip-executor").click();
    await expect(page.getByTestId("audit-entries-list")).toContainText(/calendar/i);
    await page.getByTestId("audit-actor-chip-all").click();
    await page.getByLabel("Search audit trail").fill("stitching");
    await expect(page.getByTestId("audit-entries-list")).toContainText("stitching");
    await page.getByTestId("audit-reset-filters").click();

    // 4) Tamper with one SQLite audit row and reload -> expect "Chain broken at entry N.".
    const tamperRes = spawnSync(
      getApiPythonPath(),
      [
        "-c",
        [
          "import sqlite3, sys",
          "conn = sqlite3.connect(sys.argv[1])",
          "row = conn.execute('SELECT seq FROM audit_log ORDER BY seq ASC LIMIT 1 OFFSET 4').fetchone()",
          "assert row is not None",
          "seq = int(row[0])",
          'conn.execute("UPDATE audit_log SET payload = \'{\\"tampered\\":true}\' WHERE seq = ?", (seq,))',
          "conn.commit()",
          "conn.close()",
          "print(seq)",
        ].join("\n"),
        lifelintDb,
      ],
      { encoding: "utf-8" }
    );
    expect(tamperRes.status, tamperRes.stderr).toBe(0);
    const tamperedSeq = Number(tamperRes.stdout.trim());
    expect(tamperedSeq).toBeGreaterThan(0);

    await page.reload({ waitUntil: "networkidle" });
    await expect(page.getByTestId("audit-chain-banner")).toHaveAttribute(
      "data-chain-status",
      "broken"
    );
    await expect(page.getByTestId("audit-chain-summary")).toHaveText(
      `Chain broken at entry ${tamperedSeq}.`
    );
    await captureShot(page, "b13b-audit-broken-1440.png");
    await page.setViewportSize({ width: 390, height: 844 });
    await captureShot(page, "b13b-audit-broken-390.png");

    // Reset seed cleanly so lifelintDb does not remain tampered.
    const postReset = await fetch(`${apiBaseUrl}/api/seed/reset`, { method: "POST" });
    expect(postReset.ok).toBe(true);

    await context.close();
  });

  test("B14b plain-language states: network failure, 500, 404, 409, >300ms and >5s slow loads, empty data, partial people, settle failure, focus, axe, and 390px layout", async ({
    browser,
  }) => {
    test.setTimeout(120_000);
    const shotDir = process.env.LIFELINT_SCREENSHOTS_DIR;
    const captureShot = async (page: Page, name: string) => {
      if (!shotDir) return;
      fs.mkdirSync(shotDir, { recursive: true });
      await page.screenshot({ path: path.join(shotDir, name), fullPage: true });
    };

    const resetRes = await fetch(`${apiBaseUrl}/api/seed/reset`, { method: "POST" });
    expect(resetRes.ok).toBe(true);

    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();

    // 1) Week Loom network failure (offline) -> exact plain text, focus on banner, Retry -> focus on h1
    await page.route("**/api/loom*", async (route) => {
      await route.abort("failed");
    });
    await page.goto(`${webBaseUrl}/app`, { waitUntil: "domcontentloaded" });
    const offlineBanner = page.getByTestId("loom-offline-banner");
    await expect(offlineBanner).toBeVisible({ timeout: 8000 });
    await expect(offlineBanner).toContainText(
      "Couldn't reach the server. Nothing was changed. Try again."
    );
    await expect(offlineBanner).toBeFocused();
    await assertNoLeakyPageText(page);
    await runAxeCheck(page);
    await assertLegibleAndNoOverflow(page);
    await captureShot(page, "b14b-offline-1440.png");
    await page.setViewportSize({ width: 390, height: 844 });
    await assertLegibleAndNoOverflow(page);
    await captureShot(page, "b14b-offline-390.png");
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.unroute("**/api/loom*");
    await page.getByTestId("loom-retry-button").click();
    await expect(page.getByTestId("loom-workspace")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByRole("heading", { level: 1, name: "Week Loom" })).toBeFocused();

    // 2) Week Loom 500 on fresh page -> exact plain text, role=alert, focus, axe, 390px, Retry
    const errPage = await context.newPage();
    await errPage.route("**/api/loom*", async (route) => {
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "HTTP_500", message: "Traceback: boom" } }),
      });
    });
    await errPage.goto(`${webBaseUrl}/app`, { waitUntil: "domcontentloaded" });
    const loomErr = errPage.getByTestId("loom-error-state");
    await expect(loomErr).toBeVisible({ timeout: 8000 });
    await expect(loomErr).toHaveAttribute("role", "alert");
    await expect(loomErr).toContainText(
      "Something went wrong on our side. Nothing was changed. Try again."
    );
    await expect(loomErr).toBeFocused();
    await assertNoLeakyPageText(errPage);
    await runAxeCheck(errPage);
    await assertLegibleAndNoOverflow(errPage);
    await captureShot(errPage, "b14b-error-1440.png");
    await errPage.setViewportSize({ width: 390, height: 844 });
    await assertLegibleAndNoOverflow(errPage);
    await captureShot(errPage, "b14b-error-390.png");
    await errPage.setViewportSize({ width: 1440, height: 900 });

    await errPage.unroute("**/api/loom*");
    await errPage.getByTestId("loom-retry-button").click();
    await expect(errPage.getByTestId("loom-workspace")).toBeVisible({ timeout: 10_000 });
    await expect(errPage.getByRole("heading", { level: 1, name: "Week Loom" })).toBeFocused();
    await errPage.close();

    // 3) Slow response (>300ms and >5s) -> delayed LoadingSkeleton appears with aria-busy & no live region
    const slowPage = await context.newPage();
    await slowPage.route("**/api/loom*", async (route) => {
      await new Promise((resolve) => setTimeout(resolve, 5200));
      await route.continue();
    });
    await slowPage.goto(`${webBaseUrl}/app`, { waitUntil: "domcontentloaded" });
    const skeleton = slowPage.getByTestId("loom-loading-skeleton");
    await expect(skeleton).toBeVisible({ timeout: 5000 });
    await expect(skeleton).toHaveAttribute("aria-busy", "true");
    await expect(skeleton).toHaveAttribute("data-skeleton-visible", "true", { timeout: 2000 });
    await captureShot(slowPage, "b14b-loading-1440.png");
    await slowPage.setViewportSize({ width: 390, height: 844 });
    await assertLegibleAndNoOverflow(slowPage);
    await captureShot(slowPage, "b14b-loading-390.png");
    await slowPage.setViewportSize({ width: 1440, height: 900 });
    await expect(slowPage.getByTestId("loom-workspace")).toBeVisible({ timeout: 10_000 });
    await slowPage.unroute("**/api/loom*");
    await slowPage.close();

    // 4) Empty week + partial people-map failure -> StaleBanner for names + Retry + screenshots
    const emptyPage = await context.newPage();
    await emptyPage.route("**/api/people*", async (route) => {
      await route.fulfill({ status: 500, contentType: "application/json", body: "{}" });
    });
    await emptyPage.route("**/api/loom*", async (route) => {
      const response = await route.fetch();
      const body = (await response.json()) as Record<string, unknown>;
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ ...body, events: [] }),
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
    await captureShot(emptyPage, "b14b-empty-1440.png");
    await emptyPage.setViewportSize({ width: 390, height: 844 });
    await assertLegibleAndNoOverflow(emptyPage);
    await captureShot(emptyPage, "b14b-empty-390.png");
    await emptyPage.setViewportSize({ width: 1440, height: 900 });

    await emptyPage.unroute("**/api/people*");
    await emptyPage.getByTestId("people-retry-button").click();
    await expect(emptyPage.getByTestId("people-partial-banner")).toHaveCount(0);
    await emptyPage.unroute("**/api/loom*");
    await emptyPage.close();

    // 5) Scan failure -> inline ErrorState near Scan my week, Retry succeeds & returns focus
    await page.route("**/api/scan", async (route) => {
      if (route.request().method() === "POST") {
        await route.fulfill({ status: 500, contentType: "application/json", body: "{}" });
        return;
      }
      await route.continue();
    });
    await page.getByRole("button", { name: "Scan my week" }).click();
    const scanErr = page.getByTestId("scan-error-state");
    await expect(scanErr).toBeVisible({ timeout: 8000 });
    await expect(scanErr).toContainText(
      "Something went wrong on our side. Nothing was changed. Try again."
    );
    await expect(scanErr).toBeFocused();
    await assertNoLeakyPageText(page);
    await page.unroute("**/api/scan");
    await page.getByTestId("scan-retry-button").click();
    await expect(scanErr).toHaveCount(0, { timeout: 15_000 });
    await expect(page.locator("#scan-week-button")).toBeFocused();

    // 6) Patch 404 -> exact plain text "That no longer exists."
    await page.goto(`${webBaseUrl}/app/patch/p_missing`, { waitUntil: "networkidle" });
    await expect(page.getByTestId("patch-not-found")).toContainText("That no longer exists.");
    await assertNoLeakyPageText(page);
    await runAxeCheck(page);

    // 7) Plan fixes -> open p_001 with preview 500 (Merge disabled) -> Retry -> preview 409 stale banner
    await page.goto(`${webBaseUrl}/app`, { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Plan fixes" }).click();
    await expect(page.getByTestId("fixes-ready-section")).toBeVisible({ timeout: 15_000 });

    await page.route("**/api/patches/p_001/preview", async (route) => {
      await route.fulfill({ status: 500, contentType: "application/json", body: "{}" });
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

    await page.unroute("**/api/patches/p_001/preview");
    await page.getByTestId("patch-preview-retry-button").click();
    await expect(page.getByTestId("patch-week-preview")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("merge-fix-button")).toBeEnabled();

    // 8) Settle countdown read failure -> shows "Couldn't check the send status. Try again." with Retry
    await page.goto(`${webBaseUrl}/app/patch/p_005`, { waitUntil: "networkidle" });
    await page.getByTestId("merge-fix-button").click();
    await expect(page.getByTestId("patch-merged-state")).toBeVisible({ timeout: 10_000 });
    await page.getByTestId("prepare-send-button").click();
    await expect(page).toHaveURL(/\/app\/patch\/p_(?!005$)\d+$/, { timeout: 10_000 });
    const sendId = page.url().split("/").pop() ?? "";
    await page.locator('[data-testid^="approve-checkbox-"]').check();

    await page.route(`**/api/patches/${sendId}/settle`, async (route) => {
      await route.fulfill({ status: 500, contentType: "application/json", body: "{}" });
    });
    await page.getByTestId("merge-fix-button").click();
    await expect(page.getByTestId(`settle-error-${sendId}`)).toContainText(
      "Couldn't check the send status. Try again.",
      { timeout: 10_000 }
    );
    await assertNoLeakyPageText(page);
    await page.unroute(`**/api/patches/${sendId}/settle`);
    await page.getByTestId("settle-retry-button").click();
    await expect(page.getByTestId(`settle-error-${sendId}`)).toHaveCount(0, { timeout: 8000 });

    // 9) Audit 500 -> focus on error -> Retry -> focus on h1 "Audit trail"
    const auditPage = await context.newPage();
    await auditPage.route("**/api/audit*", async (route) => {
      await route.fulfill({ status: 500, contentType: "application/json", body: "{}" });
    });
    await auditPage.goto(`${webBaseUrl}/app/audit`, { waitUntil: "domcontentloaded" });
    const auditErr = auditPage.getByTestId("audit-error-state");
    await expect(auditErr).toBeVisible({ timeout: 8000 });
    await expect(auditErr).toContainText(
      "Something went wrong on our side. Nothing was changed. Try again."
    );
    await expect(auditErr).toBeFocused();
    await assertNoLeakyPageText(auditPage);
    await auditPage.unroute("**/api/audit*");
    await auditPage.getByTestId("audit-retry-button").click();
    await expect(auditPage.getByTestId("audit-entries-list")).toBeVisible({ timeout: 8000 });
    await expect(auditPage.getByRole("heading", { level: 1, name: "Audit trail" })).toBeFocused();
    await auditPage.close();

    await context.close();
  });
});
