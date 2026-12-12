import { spawn, spawnSync, type ChildProcess } from "node:child_process";
import net from "node:net";
import { expect, expectErrors, test, type Page } from "./fixtures";
import {
  expectNoSeriousAxeViolations,
  runRawAxeAudit,
  type AxeViolationSummary,
} from "./helpers/axe-sweep";
import { createTempNextApp, type TempNextApp } from "./helpers/temp-next-dir";

const VIEWPORTS = [
  { name: "1440", width: 1440, height: 900 },
  { name: "390", width: 390, height: 844 },
] as const;

async function sweepBothViewports(
  page: Page,
  stateLabel: string,
  recorder: AxeViolationSummary[]
): Promise<void> {
  for (const vp of VIEWPORTS) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await expectNoSeriousAxeViolations(page, `${stateLabel} @${vp.name}`, recorder);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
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

async function pollUntilReady(url: string, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return true;
    } catch {
      // Wait for next dev server startup
    }
    await new Promise((resolve) => setTimeout(resolve, 400));
  }
  return false;
}

test.describe("Axe WCAG A/AA sweep across fixture routes and states", () => {
  test("landing, Week Loom (empty/scanned/plan ready/reduced-motion), patch lifecycle, send/sent/cancelled, audit sample, and 404 boundaries at 1440 and 390", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const minorModFindings: AxeViolationSummary[] = [];
    const checkedStates: string[] = [];
    const recordState = async (stateLabel: string) => {
      await sweepBothViewports(page, stateLabel, minorModFindings);
      checkedStates.push(`${stateLabel} @1440`, `${stateLabel} @390`);
    };

    // 1. Landing journey /:
    //    False-positive guard: GSAP ScrollTrigger in JourneyTrack.tsx sets `[data-scroll-reveal='text']`
    //    to `opacity: 0.08` while offscreen (`toggleActions: "play none none reverse"`). Exclude only
    //    that selector from the static scroll-y=0 contrast pass while auditing all non-contrast rules
    //    on it, AND verify `#chapter-safety` passes full contrast once scrolled cleanly into view.
    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto("/", { waitUntil: "networkidle" });
      await expect(page.locator("main")).toBeVisible();
      await expectNoSeriousAxeViolations(page, `landing @${vp.name}`, minorModFindings, {
        excludeContrastSelectors: [
          {
            selector: "[data-scroll-reveal='text']",
            reason:
              "Offscreen GSAP scroll-reveal blocks start at opacity 0.08 until scrolled into view",
          },
        ],
      });
      await page.locator("#chapter-safety").scrollIntoViewIfNeeded();
      await page.waitForFunction(() => {
        const els = Array.from(
          document.querySelectorAll<HTMLElement>("#chapter-safety [data-scroll-reveal='text']")
        );
        return els.length > 0 && els.every((el) => Number(getComputedStyle(el).opacity) >= 0.99);
      });
      const safetyViolations = await runRawAxeAudit(page, [], "#chapter-safety");
      const safetySerious = safetyViolations.filter(
        (v) => v.impact === "serious" || v.impact === "critical"
      );
      expect(safetySerious, `landing #chapter-safety @${vp.name}`).toEqual([]);
      checkedStates.push(`landing @${vp.name}`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });

    // Install fake clock for /app -> send countdown -> sent -> cancelled lifecycle
    await page.clock.install();

    // 2. /app empty
    await page.goto("/app", { waitUntil: "networkidle" });
    await expect(page.getByText("THE LOOM · NOT SCANNED YET")).toBeVisible();
    await recordState("app-empty");

    // 3. /app scanned + reduced motion once for Week Loom
    await page.getByRole("button", { name: "Scan my week" }).click();
    await expect(page.getByLabel("Week health: 43 out of 100")).toBeVisible({ timeout: 15_000 });
    await recordState("app-scanned");

    await page.emulateMedia({ reducedMotion: "reduce" });
    await expectNoSeriousAxeViolations(page, "app-scanned-reduced-motion @1440", minorModFindings);
    checkedStates.push("app-scanned-reduced-motion @1440");
    await page.emulateMedia({ reducedMotion: "no-preference" });

    // 4. /app plan ready
    await page.getByRole("button", { name: "Plan fixes" }).click();
    await expect(page.getByTestId("fixes-ready-section")).toBeVisible({ timeout: 15_000 });
    await recordState("app-plan-ready");

    // 5. Patch page before edit, with edit dialog open, after edit, and merged
    await page.locator('[data-patch-card="p_001"] a').click();
    await expect(page).toHaveURL(/\/app\/patch\/p_001$/);
    await expect(page.getByTestId("stitch-plan")).toBeVisible();
    await recordState("patch-before-edit");

    await page.getByTestId("edit-action-btn-p_001_a_1").click();
    const editDialog = page.getByTestId("action-edit-dialog");
    await expect(editDialog).toBeVisible();
    await recordState("patch-edit-dialog-open");

    await editDialog.locator("#edit-event-start").selectOption("18:00");
    await editDialog.locator("#edit-event-end").selectOption("19:00");
    await editDialog.getByRole("button", { name: "Test this change" }).click();
    await expect(page.getByTestId("apply-action-edit-button")).toBeEnabled();
    await page.getByTestId("apply-action-edit-button").click();
    await expect(page.getByTestId("stitch-edited-tag-p_001_a_1")).toHaveText("Edited");
    await recordState("patch-after-edit");

    await page.getByTestId("merge-fix-button").click();
    await expect(page.getByTestId("patch-merged-state")).toBeVisible({ timeout: 15_000 });
    await recordState("patch-merged");

    // 6. Send lifecycle: sending countdown -> sent
    await page.getByTestId("merge-back-to-loom-link").click();
    await expect(page).toHaveURL(/\/app$/);
    await page
      .locator("[data-patch-card]", { hasText: "Draft reply to Neha's portfolio request" })
      .locator("a")
      .click();
    await expect(page.getByTestId("merge-fix-button")).toBeEnabled();
    await page.getByTestId("merge-fix-button").click();
    await expect(page.getByTestId("prepare-send-button")).toBeEnabled({ timeout: 10_000 });
    await page.getByTestId("prepare-send-button").click();
    await expect(page.locator("main h1")).toHaveText("Send reply to Neha");
    const sendPatchId = page.url().split("/").pop() ?? "";
    await page.locator('[data-testid^="approve-checkbox-"]').check();
    await page.getByTestId("merge-fix-button").click();

    await expect(page.getByTestId(`settle-countdown-${sendPatchId}`)).toHaveAttribute(
      "data-settle-state",
      "scheduled",
      { timeout: 10_000 }
    );
    await recordState("patch-sending-countdown");

    await page.clock.fastForward(21_000);
    await expect(page.getByTestId("patch-merged-state")).toContainText("Sent", { timeout: 10_000 });
    await recordState("patch-sent");

    // 7. Fresh cycle for cancelled send state
    await page.goto("/app", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Reset sandbox week" }).click();
    await page
      .getByRole("region", { name: "Confirm sandbox reset" })
      .getByRole("button", { name: "Confirm" })
      .click();
    await page.getByRole("button", { name: "Scan my week" }).click();
    await expect(page.getByLabel("Week health: 43 out of 100")).toBeVisible({ timeout: 15_000 });
    await page.getByRole("button", { name: "Plan fixes" }).click();
    await expect(page.getByTestId("fixes-ready-section")).toBeVisible({ timeout: 15_000 });
    await page.locator('[data-patch-card="p_005"] a').click();
    await page.getByTestId("merge-fix-button").click();
    await page.getByTestId("prepare-send-button").click();
    await page.locator('[data-testid^="approve-checkbox-"]').check();
    await page.getByTestId("merge-fix-button").click();
    await expect(page.getByTestId("settle-cancel-button")).toBeVisible({ timeout: 10_000 });
    await page.clock.fastForward(4_000);
    await page.getByTestId("settle-cancel-button").click();
    await expect(page.getByTestId("patch-reverted-state")).toContainText("Cancelled", {
      timeout: 10_000,
    });
    await recordState("patch-cancelled");

    // 8. Audit page in sample mode
    await page.goto("/app/audit", { waitUntil: "networkidle" });
    await expect(page.getByTestId("audit-chain-summary")).toContainText("Sample data.");
    await recordState("audit-sample");

    // 9. /app not-found boundary and root not-found page
    expectErrors([/HTTP status 404/i, /Failed to load resource/i]);
    await page.goto("/app/does-not-exist", { waitUntil: "networkidle" });
    await expect(page.getByTestId("app-not-found-boundary")).toBeVisible();
    await recordState("app-not-found");

    await page.goto("/this-seam-does-not-exist", { waitUntil: "networkidle" });
    await expect(page.locator("main h1")).toContainText("This seam ends here");
    await recordState("root-not-found");

    if (minorModFindings.length > 0) {
      console.log("[axe minor/moderate fixture findings]", JSON.stringify(minorModFindings));
    }
    console.log("[axe fixture states swept]", checkedStates.join(", "));
  });
});

test.describe("Axe WCAG A/AA sweep across offline and HTTP 500 states", () => {
  let staged: TempNextApp | null = null;
  let devProc: ChildProcess | null = null;
  let webBaseUrl = "";

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    staged = createTempNextApp("lifelint-axe-http-");
    const port = await getFreePort();
    webBaseUrl = `http://127.0.0.1:${port}`;
    const serverEnv = {
      ...process.env,
      NEXT_PUBLIC_USE_FIXTURES: "0",
      NEXT_PUBLIC_API_URL: webBaseUrl,
    };

    const buildRes = spawnSync(process.execPath, [staged.nextBin, "build"], {
      cwd: staged.appDir,
      env: serverEnv,
      stdio: "pipe",
      encoding: "utf-8",
    });
    if (buildRes.status !== 0) {
      throw new Error(`Axe HTTP build failed:\n${buildRes.stderr}\n${buildRes.stdout}`);
    }

    devProc = spawn(
      process.execPath,
      [staged.nextBin, "start", "-H", "127.0.0.1", "-p", String(port)],
      {
        cwd: staged.appDir,
        env: serverEnv,
        stdio: "ignore",
      }
    );

    const ready = await pollUntilReady(`${webBaseUrl}/app`, 45_000);
    expect(ready, "Server for axe offline/error sweep did not become ready").toBe(true);
  });

  test.afterAll(async () => {
    if (devProc) {
      devProc.kill("SIGKILL");
      if (devProc.exitCode === null && devProc.signalCode === null) {
        await Promise.race([
          new Promise<void>((resolve) => devProc?.once("exit", () => resolve())),
          new Promise<void>((resolve) => setTimeout(resolve, 2_000)),
        ]);
      }
    }
    staged?.cleanup();
  });

  test("offline banner, 500 error states, and /app error boundary pass axe at 1440 and 390", async ({
    page,
  }) => {
    const minorModFindings: AxeViolationSummary[] = [];

    expectErrors([
      /net::ERR_FAILED/i,
      /Failed to load resource/i,
      /HTTP status 500/i,
      /Cannot read properties of undefined/i,
      /is not iterable/i,
      /error occurred/i,
    ]);

    // 1. Offline banner on /app
    await page.route("**/api/**", async (route) => {
      await route.abort("failed");
    });
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${webBaseUrl}/app`, { waitUntil: "networkidle" });
    await expect(page.getByTestId("loom-offline-banner")).toBeVisible({ timeout: 15_000 });
    await sweepBothViewports(page, "app-offline", minorModFindings);
    await page.unroute("**/api/**");

    // 2. 500 ErrorState on /app
    await page.route("**/api/loom**", async (route) => {
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "HTTP_500", message: "boom" } }),
      });
    });
    await page.route("**/api/people**", async (route) => {
      await route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
    });
    await page.goto(`${webBaseUrl}/app`, { waitUntil: "networkidle" });
    await expect(page.getByTestId("loom-error-state")).toBeVisible({ timeout: 15_000 });
    await sweepBothViewports(page, "app-error-500", minorModFindings);
    await page.unroute("**/api/loom**");

    // 3. 500 ErrorState on /app/audit
    await page.route("**/api/audit**", async (route) => {
      await route.fulfill({
        status: 500,
        contentType: "application/json",
        body: JSON.stringify({ error: { code: "HTTP_500", message: "boom" } }),
      });
    });
    await page.goto(`${webBaseUrl}/app/audit`, { waitUntil: "networkidle" });
    await expect(page.getByTestId("audit-error-state")).toBeVisible({ timeout: 15_000 });
    await sweepBothViewports(page, "audit-error-500", minorModFindings);
    await page.unroute("**/api/audit**");

    // 4. App render error boundary (/app/error.tsx) triggered by malformed loom payload lacking days[]
    await page.route("**/api/loom**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({
          now: "2026-12-01T09:00:00+05:30",
          score: 43,
          violations: [],
          commitments: [],
        }),
      });
    });
    await page.route("**/api/score**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ score: 43, breakdown: { high: 0, medium: 0, low: 0 } }),
      });
    });
    await page.route("**/api/patches**", async (route) => {
      await route.fulfill({ status: 200, contentType: "application/json", body: "[]" });
    });
    await page.route("**/api/audit**", async (route) => {
      await route.fulfill({
        status: 200,
        contentType: "application/json",
        body: JSON.stringify({ entries: [], chainValid: true, firstBrokenSeq: null }),
      });
    });
    await page.goto(`${webBaseUrl}/app`, { waitUntil: "networkidle" });
    await expect(page.getByTestId("app-error-boundary")).toBeVisible({ timeout: 15_000 });
    await sweepBothViewports(page, "app-error-boundary", minorModFindings);

    if (minorModFindings.length > 0) {
      console.log("[axe minor/moderate offline/500 findings]", JSON.stringify(minorModFindings));
    }
  });
});
