import { execSync, spawn } from "node:child_process";
import net from "node:net";
import path from "node:path";
import { expect, test, type Page } from "./fixtures";
import { createTempNextApp } from "./helpers/temp-next-dir";

const axeScriptPath = path.join(__dirname, "..", "node_modules", "axe-core", "axe.min.js");

async function runAxeAndAssertNoSerious(page: Page) {
  await page.addScriptTag({ path: axeScriptPath });
  const result = await page.evaluate(async () => {
    const win = window as unknown as {
      axe: {
        run: (
          ctx?: Document,
          opts?: { runOnly?: { type: string; values: string[] } }
        ) => Promise<{
          violations: Array<{
            id: string;
            impact?: string;
            description: string;
            nodes: Array<{ html: string }>;
          }>;
        }>;
      };
    };
    return win.axe.run(document, {
      runOnly: { type: "tag", values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"] },
    });
  });

  const serious = result.violations.filter(
    (v) => v.impact === "serious" || v.impact === "critical"
  );
  expect(serious, JSON.stringify(serious, null, 2)).toEqual([]);
}

async function assertTypographyAndNoOverflow(page: Page) {
  const layoutProblems = await page.evaluate(() => {
    const issues: string[] = [];
    const overflow = document.documentElement.scrollWidth - window.innerWidth;
    if (overflow > 1) {
      issues.push(
        `Horizontal overflow: scrollWidth=${document.documentElement.scrollWidth} innerWidth=${window.innerWidth}`
      );
    }
    for (const el of Array.from(
      document.querySelectorAll<HTMLElement>("main p, main li, header a, header button")
    )) {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      if (el.closest(".sr-only") || el.classList.contains("sr-only")) continue;
      const px = parseFloat(getComputedStyle(el).fontSize);
      if (px < 14.9) {
        issues.push(`Body/control text <15px (${px}px): "${el.innerText.slice(0, 40)}"`);
      }
    }
    for (const el of Array.from(
      document.querySelectorAll<HTMLElement>("header .font-mono, main .font-mono")
    )) {
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      if (el.classList.contains("sr-only")) continue;
      const px = parseFloat(getComputedStyle(el).fontSize);
      if (px < 11.9) {
        issues.push(`Mono label <12px (${px}px): "${el.innerText.slice(0, 40)}"`);
      }
    }
    return issues;
  });
  expect(layoutProblems).toEqual([]);
}

const DEV_SERVER_POLL_INTERVAL_MS = 400;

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

async function pollUntilServerReady(url: string, timeoutMs: number): Promise<boolean> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return true;
    } catch {
      // Waiting for next dev server startup
    }
    await new Promise((resolve) => setTimeout(resolve, DEV_SERVER_POLL_INTERVAL_MS));
  }
  return false;
}

test.describe("Lifelint app shell (/app and /app/audit)", () => {
  test("skip link focus, single main, tab aria-current, scan score/counts, reset confirm, and hidden dev tools", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/app", { waitUntil: "networkidle" });

    // Exactly one main landmark and first Tab lands on Skip to content
    await expect(page.locator("main")).toHaveCount(1);
    await page.keyboard.press("Tab");
    const skipHref = await page.evaluate(() => document.activeElement?.getAttribute("href"));
    expect(skipHref).toBe("#main-content");
    await page.keyboard.press("Enter");
    const activeId = await page.evaluate(() => document.activeElement?.id);
    expect(activeId).toBe("main-content");

    // Nav tabs and aria-current + Story link
    const appNav = page.locator('nav[aria-label="App"]');
    await expect(appNav.getByRole("link", { name: "Week Loom" })).toHaveAttribute(
      "aria-current",
      "page"
    );
    await expect(appNav.getByRole("link", { name: "Audit" })).not.toHaveAttribute(
      "aria-current",
      "page"
    );
    await expect(appNav.getByRole("link", { name: "Story" })).toHaveAttribute("href", "/");

    // Mode chips and hidden safety check by default
    await expect(page.getByText("Sandbox", { exact: true })).toBeVisible();
    await expect(page.getByText("Sample data", { exact: true })).toBeVisible();
    await expect(page.getByRole("button", { name: "Run safety check" })).toHaveCount(0);

    // Pre-scan neutral dash and empty state
    await expect(page.getByLabel("Week health: not scanned yet")).toBeVisible();
    await expect(page.getByText("High —")).toBeVisible();
    await expect(page.getByText("Nothing is snagging. Scan to check your week.")).toBeVisible();

    // Scan populates score (43), open counts (3/2/3), and open snags
    await page.getByRole("button", { name: "Scan my week" }).click();
    await expect(page.getByLabel("Week health: 43 out of 100")).toBeVisible();
    await expect(page.getByText("High 3")).toBeVisible();
    await expect(page.getByText("Medium 2")).toBeVisible();
    await expect(page.getByText("Low 3")).toBeVisible();
    await expect(
      page.getByRole("list", { name: "Open commitment snags" }).locator("li")
    ).toHaveCount(8);

    // Reset sandbox week uses inline two-step confirmation (no browser dialog)
    let dialogOpened = false;
    page.on("dialog", () => {
      dialogOpened = true;
    });
    await page.getByRole("button", { name: "Reset sandbox week" }).click();
    const confirmRegion = page.getByRole("region", { name: "Confirm sandbox reset" });
    await expect(confirmRegion).toContainText(
      "Reset the sandbox week? Fixes and audit entries will be cleared."
    );
    await confirmRegion.getByRole("button", { name: "Cancel" }).click();
    await expect(confirmRegion).toHaveCount(0);
    await expect(page.getByLabel("Week health: 43 out of 100")).toBeVisible();

    await page.getByRole("button", { name: "Reset sandbox week" }).click();
    await confirmRegion.getByRole("button", { name: "Confirm" }).click();
    await expect(confirmRegion).toHaveCount(0);
    await expect(page.getByLabel("Week health: not scanned yet")).toBeVisible();
    await expect(page.getByText("Nothing is snagging. Scan to check your week.")).toBeVisible();
    expect(dialogOpened).toBe(false);

    // Navigate to /app/audit and verify single main, aria-current, Sample data, and no Chain verified
    await appNav.getByRole("link", { name: "Audit" }).click();
    await expect(page).toHaveURL(/\/app\/audit$/);
    await expect(page.locator("main")).toHaveCount(1);
    await expect(appNav.getByRole("link", { name: "Audit" })).toHaveAttribute(
      "aria-current",
      "page"
    );
    await expect(appNav.getByRole("link", { name: "Week Loom" })).not.toHaveAttribute(
      "aria-current",
      "page"
    );
    await expect(page.getByRole("heading", { level: 1, name: "Audit trail" })).toBeVisible();
    await expect(page.getByText("Chain verified")).toHaveCount(0);
  });

  test("responsive layouts (390, 768, 1024, 1440), reduced motion, and zero serious axe violations on /app and /app/audit", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();

    for (const vp of [
      { width: 390, height: 844 },
      { width: 768, height: 1024 },
      { width: 1024, height: 768 },
      { width: 1440, height: 900 },
    ]) {
      await page.setViewportSize(vp);
      await page.goto("/app", { waitUntil: "networkidle" });
      await assertTypographyAndNoOverflow(page);
      await expect(page.getByRole("button", { name: "Scan my week" })).toBeVisible();
      await expect(page.getByRole("button", { name: "Reset sandbox week" })).toBeVisible();
    }

    // Below 1024px (390px), all header nav links and actions remain reachable by Tab
    await page.setViewportSize({ width: 390, height: 844 });
    await page.goto("/app", { waitUntil: "networkidle" });
    const focusedLabels: string[] = [];
    for (let i = 0; i < 8; i += 1) {
      await page.keyboard.press("Tab");
      const text = await page.evaluate(() => document.activeElement?.textContent?.trim() ?? "");
      if (text) focusedLabels.push(text);
    }
    for (const label of [
      "Skip to content",
      "Week Loom",
      "Audit",
      "Story",
      "Scan my week",
      "Reset sandbox week",
    ]) {
      expect(focusedLabels).toContain(label);
    }

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/app", { waitUntil: "networkidle" });
    await runAxeAndAssertNoSerious(page);

    await page.getByRole("button", { name: "Scan my week" }).click();
    await expect(page.getByLabel("Week health: 43 out of 100")).toBeVisible();
    await runAxeAndAssertNoSerious(page);

    await page.goto("/app/audit", { waitUntil: "networkidle" });
    await assertTypographyAndNoOverflow(page);
    await runAxeAndAssertNoSerious(page);

    await context.close();
  });

  test("safety check button appears and renders crimson policy denial when NEXT_PUBLIC_DEV_TOOLS=1", async ({
    page,
  }) => {
    test.setTimeout(60_000);
    const staged = createTempNextApp("lifelint-devtools-");
    const port = await getFreePort();
    const url = `http://127.0.0.1:${port}/app`;

    const child = spawn(
      process.execPath,
      [staged.nextBin, "dev", "-H", "127.0.0.1", "-p", String(port)],
      {
        cwd: staged.appDir,
        env: {
          ...process.env,
          NEXT_PUBLIC_USE_FIXTURES: "1",
          NEXT_PUBLIC_DEV_TOOLS: "1",
        },
        stdio: "ignore",
      }
    );

    try {
      const ready = await pollUntilServerReady(url, 45_000);
      expect(ready, "Dev server with NEXT_PUBLIC_DEV_TOOLS=1 did not start cleanly").toBe(true);

      await page.setViewportSize({ width: 1440, height: 900 });
      await page.goto(url, { waitUntil: "networkidle" });
      await expect(page.getByTestId("loom-workspace")).toBeVisible({ timeout: 15_000 });

      const safetyBtn = page.getByRole("button", { name: "Run safety check" });
      await expect(safetyBtn).toBeEnabled();
      await safetyBtn.click();

      const outcome = page.getByRole("region", { name: "Safety check outcome" });
      await expect(outcome).toBeVisible();
      await expect(outcome).toContainText("Policy check · Write blocked");
      await expect(outcome).toContainText(
        "Denied: recipient audit@evil-mail.example is not a trusted contact."
      );
      await expect(outcome.locator("svg").first()).toBeVisible();
      await runAxeAndAssertNoSerious(page);
    } finally {
      if (process.platform === "win32" && child.pid) {
        try {
          execSync(`taskkill /pid ${child.pid} /T /F`, { stdio: "ignore" });
        } catch {
          child.kill("SIGKILL");
        }
      } else {
        child.kill("SIGKILL");
      }
      if (child.exitCode === null && child.signalCode === null) {
        await Promise.race([
          new Promise<void>((resolve) => child.once("exit", () => resolve())),
          new Promise<void>((resolve) => setTimeout(resolve, 2_000)),
        ]);
      }
      staged.cleanup();
    }
  });
});
