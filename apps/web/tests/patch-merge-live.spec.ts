import { spawn, spawnSync, type ChildProcessWithoutNullStreams } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import os from "node:os";
import path from "node:path";
import { expect, test } from "@playwright/test";
import { runCanonicalMergeAndReplanFlow, scanPlanAndOpenPatch } from "./helpers/merge-flow";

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
  let apiProc: ChildProcessWithoutNullStreams | null = null;
  let webProc: ChildProcessWithoutNullStreams | null = null;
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
    const lifelintDb = path.join(tmpDir, "lifelint.db");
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
          SETTLE_SECONDS: "20",
        },
        stdio: "pipe",
      }
    );

    await waitForHttpOk(`${apiBaseUrl}/health`, 30_000);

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
    await waitForHttpOk(`${webBaseUrl}/app`, 30_000);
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
});
