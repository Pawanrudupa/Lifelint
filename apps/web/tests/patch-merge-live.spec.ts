import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { getZonedParts } from "../src/lib/loom-layout";
import { expect, expectErrors, test, waitForIdleNetwork } from "./fixtures";
import { expectNoSeriousAxeViolations, type AxeViolationSummary } from "./helpers/axe-sweep";
import { runGoldenPathJourney } from "./helpers/golden-path";
import {
  assertMobile390LayoutAndTargets,
  type SmallButtonFinding,
} from "./helpers/golden-path-variants";
import { runCanonicalMergeAndReplanFlow, scanPlanAndOpenPatch } from "./helpers/merge-flow";
import { createTempNextApp, type TempNextApp } from "./helpers/temp-next-dir";

/** Deliberate route delays / timing thresholds under test in live mode. */
const LIVE_MERGE_SLOW_SERVER_DELAY_MS = 1450;
const LIVE_REVERT_SLOW_SERVER_DELAY_MS = 1250;
const LIVE_SETTLE_EXPIRE_RACE_POLL_HOLD_MS = 8000;
const LIVE_SETTLE_WINDOW_WAIT_MS = 3500;
const LIVE_AUDIT_SKELETON_DELAY_MS = 250;

const REPO_ROOT = path.resolve(__dirname, "..", "..", "..");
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
  let stagedApp: TempNextApp | null = null;
  let apiProc: ChildProcessWithoutNullStreams | null = null;
  let webProc: ChildProcessWithoutNullStreams | null = null;
  const apiLogs: string[] = [];
  const webLogs: string[] = [];
  const appendLog = (buf: string[], chunk: Buffer | string) => {
    buf.push(String(chunk));
    if (buf.length > 60) buf.splice(0, buf.length - 60);
  };
  let apiBaseUrl = "";
  const webBaseUrl = "http://127.0.0.1:3000";

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "lifelint-live-e2e-"));
    const workspaceDb = path.join(tmpDir, "workspace.db");
    lifelintDb = path.join(tmpDir, "lifelint.db");
    stagedApp = createTempNextApp("lifelint-live-web-");

    const apiPort = await getFreePort();
    apiBaseUrl = `http://127.0.0.1:${apiPort}`;

    const pythonExe = getApiPythonPath();
    // On Windows, ProactorEventLoop + httptools can stall/drop concurrent loopback HTTP/1.1 bursts
    // (e.g., 5-6 parallel fetches from loadWorkspace/fetchPatch). Use SelectorEventLoop + h11 on win32.
    const uvicornArgs =
      process.platform === "win32"
        ? [
            "-c",
            "import sys, uvicorn; uvicorn.run('app.main:app', host='127.0.0.1', port=int(sys.argv[1]), loop='asyncio:SelectorEventLoop', http='h11')",
            String(apiPort),
          ]
        : ["-m", "uvicorn", "app.main:app", "--host", "127.0.0.1", "--port", String(apiPort)];
    apiProc = spawn(pythonExe, uvicornArgs, {
      cwd: API_ROOT,
      env: {
        ...process.env,
        PYTHONUNBUFFERED: "1",
        LLM_MODE: "mock",
        MCP_TRANSPORT: "inproc",
        WORKSPACE_DB: workspaceDb,
        LIFELINT_DB: lifelintDb,
        SANDBOX_NOW: "2026-12-01T09:00:00+05:30",
        SETTLE_SECONDS: "3",
      },
      stdio: "pipe",
    });
    apiProc.stdout.on("data", (chunk) => appendLog(apiLogs, chunk));
    apiProc.stderr.on("data", (chunk) => appendLog(apiLogs, chunk));

    await waitForHttpOk(`${apiBaseUrl}/health`, 60_000);

    // Build production live bundle inside the staged temp app directory so tracked files stay clean
    const liveEnv = {
      ...process.env,
      NEXT_PUBLIC_USE_FIXTURES: "0",
      NEXT_PUBLIC_API_URL: apiBaseUrl,
      NEXT_PUBLIC_DEV_TOOLS: "1",
    };
    const buildRes = spawnSync(process.execPath, [stagedApp.nextBin, "build"], {
      cwd: stagedApp.appDir,
      env: liveEnv,
      stdio: "pipe",
      encoding: "utf-8",
    });
    if (buildRes.status !== 0) {
      throw new Error(`next build for live e2e failed:\n${buildRes.stderr}\n${buildRes.stdout}`);
    }

    webProc = spawn(
      process.execPath,
      [stagedApp.nextBin, "start", "-H", "127.0.0.1", "-p", "3000"],
      {
        cwd: stagedApp.appDir,
        env: liveEnv,
        stdio: "pipe",
      }
    );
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
    stagedApp?.cleanup();
    if (tmpDir) {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    }
  });

  test("live first-run empty sandbox returns 409 SANDBOX_EMPTY, loads sample week, focuses h1, and scans 8 snags", async ({
    page,
  }) => {
    const emptyScanRes = await fetch(`${apiBaseUrl}/api/scan`, { method: "POST" });
    expect(emptyScanRes.status).toBe(409);
    const emptyScanBody = (await emptyScanRes.json()) as {
      error: { code: string; message: string };
    };
    expect(emptyScanBody.error.code).toBe("SANDBOX_EMPTY");
    expect(emptyScanBody.error.message).toBe("The sandbox is empty. Load the sample week first.");

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${webBaseUrl}/app`, { waitUntil: "networkidle" });
    await expect(page.getByTestId("sandbox-empty-state")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("sandbox-empty-state")).toContainText("The sandbox is empty.");
    await expect(page.getByRole("button", { name: "Scan my week" })).toBeDisabled();
    await expect(page.getByTestId("scan-disabled-reason")).toHaveText(
      "Load the sample week first to scan."
    );
    await expect(page.locator("body")).not.toContainText("Nothing is snagging");
    await expect(page.locator('[aria-label="Week health: not scanned yet"]')).toBeVisible();
    await expectNoSeriousAxeViolations(page, "live-empty-sandbox-1440");

    await page.setViewportSize({ width: 390, height: 844 });
    const findings: SmallButtonFinding[] = [];
    await assertMobile390LayoutAndTargets(page, "live-empty-sandbox", findings);
    expect(findings).toEqual([]);
    await expectNoSeriousAxeViolations(page, "live-empty-sandbox-390");
    await page.setViewportSize({ width: 1440, height: 900 });

    await page.getByRole("button", { name: "Load the sample week" }).click();
    await expect(page.getByRole("heading", { level: 1, name: "Week Loom" })).toBeFocused({
      timeout: 10_000,
    });
    await expect(page.getByTestId("sandbox-empty-state")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Scan my week" })).toBeEnabled();

    await page.getByRole("button", { name: "Scan my week" }).click();
    await expect(page.getByTestId("loom-rail")).toContainText("Snags (8)", { timeout: 15_000 });
    await expect(page.getByRole("button", { name: "Scan my week" })).toBeEnabled({
      timeout: 15_000,
    });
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
      await new Promise((r) => setTimeout(r, LIVE_MERGE_SLOW_SERVER_DELAY_MS));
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

    // On step 2 before 1s elapses: needle holds step 1 and "Waiting for the server..." is NOT shown yet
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
    await waitForIdleNetwork(page);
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
    await waitForIdleNetwork(page);

    await context.close();
  });

  test("live post-window cancel race returns 409 SETTLE_ALREADY_SENT and hard reload preserves Sent truth", async ({
    browser,
  }) => {
    expectErrors(["409 (Conflict)"]);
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
        await Promise.race([
          pollsGate,
          new Promise((r) => setTimeout(r, LIVE_SETTLE_EXPIRE_RACE_POLL_HOLD_MS)),
        ]);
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
    await page.waitForTimeout(LIVE_SETTLE_WINDOW_WAIT_MS);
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
    expectErrors(["409 (Conflict)"]);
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
      await new Promise((r) => setTimeout(r, LIVE_REVERT_SLOW_SERVER_DELAY_MS));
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
    await waitForIdleNetwork(page);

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
    expectErrors(["500 (Internal Server Error)"]);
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
        await new Promise((resolve) => setTimeout(resolve, LIVE_AUDIT_SKELETON_DELAY_MS));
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
    const liveAxeMinorMod: AxeViolationSummary[] = [];
    await expectNoSeriousAxeViolations(page, "live-audit-verified @1440", liveAxeMinorMod);
    await captureShot(page, "b13b-audit-verified-1440.png");

    await page.setViewportSize({ width: 390, height: 844 });
    await expectNoSeriousAxeViolations(page, "live-audit-verified @390", liveAxeMinorMod);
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
    await expectNoSeriousAxeViolations(page, "live-audit-broken @1440", liveAxeMinorMod);
    await captureShot(page, "b13b-audit-broken-1440.png");
    await page.setViewportSize({ width: 390, height: 844 });
    await expectNoSeriousAxeViolations(page, "live-audit-broken @390", liveAxeMinorMod);
    await captureShot(page, "b13b-audit-broken-390.png");
    if (liveAxeMinorMod.length > 0) {
      console.log("[axe minor/moderate live audit findings]", JSON.stringify(liveAxeMinorMod));
    }

    // Reset seed cleanly so lifelintDb does not remain tampered.
    const postReset = await fetch(`${apiBaseUrl}/api/seed/reset`, { method: "POST" });
    expect(postReset.ok).toBe(true);

    await context.close();
  });

  test("live 390px mobile golden path: zero overflow, reachable controls, and primary buttons >= 44px", async ({
    page,
  }) => {
    const smallButtons: SmallButtonFinding[] = [];
    try {
      await runGoldenPathJourney(page, {
        mode: "live",
        baseUrl: webBaseUrl,
        viewport: { width: 390, height: 844 },
        onStep: async (stepName, activePage) => {
          await assertMobile390LayoutAndTargets(activePage, stepName, smallButtons);
        },
      });
      if (smallButtons.length > 0) {
        console.log("[390px live primary buttons < 44px]", JSON.stringify(smallButtons));
      }
      expect(smallButtons).toEqual([]);
    } finally {
      await fetch(`${apiBaseUrl}/api/seed/reset`, { method: "POST" });
    }
  });

  test("canonical golden path end to end (temp SQLite, mock LLM, SETTLE_SECONDS=3, dev tools on, tamper check last)", async ({
    page,
  }) => {
    try {
      await runGoldenPathJourney(page, {
        mode: "live",
        baseUrl: webBaseUrl,
        viewport: { width: 1440, height: 900 },
        afterAuditVerified: async (auditPage) => {
          const tamperRes = spawnSync(
            getApiPythonPath(),
            [
              "-c",
              [
                "import sqlite3, sys",
                "conn = sqlite3.connect(sys.argv[1])",
                "row = conn.execute('SELECT seq FROM audit_log ORDER BY seq ASC LIMIT 1 OFFSET 1').fetchone()",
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

          await auditPage.reload({ waitUntil: "networkidle" });
          await expect(auditPage.getByTestId("audit-chain-banner")).toHaveAttribute(
            "data-chain-status",
            "broken"
          );
          await expect(auditPage.getByTestId("audit-chain-summary")).toHaveText(
            `Chain broken at entry ${tamperedSeq}.`
          );
        },
      });
    } finally {
      await fetch(`${apiBaseUrl}/api/seed/reset`, { method: "POST" });
    }
  });

  test("live settings drive invariants and solver working hours (end to end)", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();

    try {
      const resetSeed = await fetch(`${apiBaseUrl}/api/seed/reset`, { method: "POST" });
      expect(resetSeed.ok).toBe(true);
      const resetSettings = await fetch(`${apiBaseUrl}/api/settings/reset`, { method: "POST" });
      expect(resetSettings.ok).toBe(true);

      await page.goto(`${webBaseUrl}/app/settings`, { waitUntil: "networkidle" });
      await expect(page.getByTestId("settings-form")).toBeVisible({ timeout: 10_000 });

      // Narrow Wednesday working hours to 10:00-16:00 and turn off NO_OVERLAP
      await page.getByTestId("hours-wed-start").selectOption("10:00");
      await page.getByTestId("hours-wed-end").selectOption("16:00");
      await page.getByTestId("rule-toggle-NO_OVERLAP").uncheck();
      await page.getByTestId("settings-save-button").click();
      await expect(page.getByTestId("settings-live-status")).toHaveText(
        "Saved. Scan again to apply your new rules.",
        { timeout: 10_000 }
      );

      // Scan again -> 7 snags (overlap suppressed)
      await page.getByTestId("settings-scan-again-button").click();
      await expect(page).toHaveURL(/\/app$/, { timeout: 15_000 });
      await expect(page.getByTestId("loom-rail")).toContainText("Snags (7)", { timeout: 15_000 });
      await expect(page.getByTestId("loom-rail")).not.toContainText("Double-booked:");

      // Plan fixes -> verify Fix 1 schedules its Wednesday work block strictly within 10:00-16:00
      await page.getByRole("button", { name: "Plan fixes" }).click();
      await expect(page.getByTestId("fixes-ready-section")).toBeVisible({ timeout: 15_000 });
      const patchesRes = await fetch(`${apiBaseUrl}/api/patches`);
      expect(patchesRes.ok).toBe(true);
      const patches = (await patchesRes.json()) as Array<{
        id: string;
        actions: Array<{ tool: string; args: Record<string, unknown> }>;
      }>;
      const wedBlocks = patches
        .flatMap((p) => p.actions)
        .filter((a) => {
          if (a.tool !== "calendar_create_event" || typeof a.args.start !== "string") {
            return false;
          }
          const startMs = Date.parse(a.args.start);
          return (
            !Number.isNaN(startMs) && getZonedParts(startMs, "Asia/Kolkata").dayKey === "2026-12-02"
          );
        });
      expect(wedBlocks.length).toBeGreaterThan(0);
      for (const action of wedBlocks) {
        const startIso = String(action.args.start);
        const endIso = String(action.args.end);
        expect(startIso.endsWith("+00:00") || startIso.endsWith("Z")).toBe(true);
        const startParts = getZonedParts(Date.parse(startIso), "Asia/Kolkata");
        const endParts = getZonedParts(Date.parse(endIso), "Asia/Kolkata");
        expect(startParts.hour * 60 + startParts.minute).toBeGreaterThanOrEqual(10 * 60);
        expect(endParts.hour * 60 + endParts.minute).toBeLessThanOrEqual(16 * 60);
      }

      // Reload /app/settings -> confirms SQLite persistence
      await page.goto(`${webBaseUrl}/app/settings`, { waitUntil: "networkidle" });
      await expect(page.getByTestId("hours-wed-start")).toHaveValue("10:00");
      await expect(page.getByTestId("hours-wed-end")).toHaveValue("16:00");
      await expect(page.getByTestId("rule-toggle-NO_OVERLAP")).not.toBeChecked();
    } finally {
      await fetch(`${apiBaseUrl}/api/settings/reset`, { method: "POST" });
      await fetch(`${apiBaseUrl}/api/seed/reset`, { method: "POST" });
      await context.close();
    }
  });

  test("forced 500 with dev tools on shows plain message and reveals requestId only inside Developer details", async ({
    page,
  }) => {
    expectErrors(["500 (Internal Server Error)"]);
    const forcedRequestId = "01JF9M8K2N3P4Q5R6S7T8V9W0X";
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.route(`${apiBaseUrl}/api/loom*`, async (route) => {
      await route.fulfill({
        status: 500,
        headers: {
          "Access-Control-Allow-Origin": webBaseUrl,
          "Access-Control-Allow-Credentials": "true",
          "Access-Control-Expose-Headers": "X-Request-ID",
          "X-Request-ID": forcedRequestId,
        },
        contentType: "application/json",
        body: JSON.stringify({
          error: {
            code: "INTERNAL_ERROR",
            message: "Something went wrong on our side. Nothing was changed. Try again.",
            requestId: forcedRequestId,
          },
        }),
      });
    });

    await page.goto(`${webBaseUrl}/app`, { waitUntil: "domcontentloaded" });
    const loomErr = page.getByTestId("loom-error-state");
    await expect(loomErr).toBeVisible({ timeout: 10_000 });
    await expect(loomErr).toContainText(
      "Something went wrong on our side. Nothing was changed. Try again."
    );
    await expect(loomErr).not.toContainText(forcedRequestId);

    const toggle = loomErr.getByTestId("developer-details-toggle");
    await expect(toggle).toBeVisible();
    await expect(toggle).toHaveAttribute("aria-expanded", "false");
    await toggle.click();

    await expect(toggle).toHaveAttribute("aria-expanded", "true");
    const panel = loomErr.getByTestId("developer-details-panel");
    await expect(panel).toBeVisible();
    await expect(panel).toContainText(`requestId=${forcedRequestId}`);
    await expect(panel).toContainText("code=INTERNAL_ERROR");

    await page.unroute(`${apiBaseUrl}/api/loom*`);
  });
});
