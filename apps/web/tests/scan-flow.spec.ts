import path from "node:path";
import { expect, test, type Page } from "@playwright/test";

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

test.describe("Scan flow, lint-roller sweep, and progress chips (/app)", () => {
  test("shows disabled aria-busy Scan button, transform-only roller sweep, ordered chips, summary counts, focus retention, and zero jargon", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/app", { waitUntil: "networkidle" });
    await page.getByTestId("week-loom-desktop").waitFor({ state: "visible" });

    const scanBtn = page.locator("#scan-week-button");
    await expect(scanBtn).toHaveText("Scan my week");
    await expect(scanBtn).toHaveAttribute("aria-busy", "false");

    await scanBtn.focus();
    await scanBtn.click();

    // Immediately while scanning: button disabled + aria-busy + roller visible + steps rendered
    await expect(scanBtn).toBeDisabled();
    await expect(scanBtn).toHaveAttribute("aria-busy", "true");

    const roller = page.getByTestId("lint-roller-sweep");
    await expect(roller).toBeVisible();
    await expect(roller).toHaveAttribute("aria-hidden", "true");
    const rollerStyles = await roller.evaluate((el) => {
      const track = el.querySelector<HTMLElement>(".roller-sweep-track");
      return {
        pointerEvents: getComputedStyle(el).pointerEvents,
        transitionProperty: track ? getComputedStyle(track).transitionProperty : "",
      };
    });
    expect(rollerStyles.pointerEvents).toBe("none");
    expect(rollerStyles.transitionProperty).toContain("transform");

    // Plain-language step labels never leak MCP, extractor, or graph
    const panel = page.getByTestId("scan-progress-panel");
    await expect(panel).toBeVisible();
    const panelText = await panel.innerText();
    expect(panelText).not.toMatch(/\b(mcp|extractor|graph)\b/i);

    // Track step advancement in real DOM while scanning runs
    await expect(panel.locator('[data-scan-step="ingest"]')).toBeVisible();

    // When done: roller leaves grid, steps collapse to a compact summary line + "Show steps" toggle,
    // summary/toast do not overlap the grid or rail, and focus stays on Scan button
    await expect(scanBtn).toBeEnabled({ timeout: 5000 });
    await expect(scanBtn).toHaveAttribute("aria-busy", "false");
    await expect(scanBtn).toBeFocused();
    await expect(page.getByTestId("lint-roller-sweep")).toHaveCount(0);

    await expect(page.getByTestId("scan-summary-compact")).toHaveText(
      "Checked your week: 12 messages read, 8 snags found, 1 message set aside"
    );
    await expect(panel.locator("[data-scan-step]")).toHaveCount(0);

    const showStepsToggle = page.getByRole("button", { name: "Show steps" });
    await expect(showStepsToggle).toHaveAttribute("aria-expanded", "false");
    await showStepsToggle.click();
    await expect(showStepsToggle).toHaveAttribute("aria-expanded", "true");
    for (const stepId of ["ingest", "extract", "graph", "lint"]) {
      await expect(panel.locator(`[data-scan-step="${stepId}"]`)).toHaveAttribute(
        "data-scan-step-state",
        "done"
      );
    }
    await showStepsToggle.click();
    await expect(showStepsToggle).toHaveAttribute("aria-expanded", "false");
    await expect(panel.locator("[data-scan-step]")).toHaveCount(0);

    // Single live announcement path: scan-live-status is live; completion toast is visual-only above the grid
    await expect(page.getByTestId("scan-live-status")).toHaveText(
      "Scan finished. Found 8 snags, 1 message set aside."
    );
    await expect(page.locator('header [role="status"]')).toHaveCount(1);
    await expect(page.locator("header [aria-live]")).toHaveCount(1);
    const appToast = page.getByTestId("app-toast");
    await expect(appToast).toBeVisible();
    await expect(appToast).toContainText("Inspection complete.");
    await expect(appToast).toHaveAttribute("aria-hidden", "true");
    await expect(appToast.locator('[role="status"], [aria-live]')).toHaveCount(0);

    const overlapIssues = await page.evaluate(() => {
      const toastBox = document
        .querySelector<HTMLElement>('[data-testid="app-toast"]')
        ?.getBoundingClientRect();
      const gridBox = document
        .querySelector<HTMLElement>('[data-testid="week-loom-desktop"]')
        ?.getBoundingClientRect();
      const railBox = document
        .querySelector<HTMLElement>('[data-testid="loom-rail"]')
        ?.getBoundingClientRect();
      if (!toastBox || !gridBox || !railBox) return ["Missing toast/grid/rail boxes"];
      const intersects = (a: DOMRect, b: DOMRect) =>
        !(a.right <= b.left || a.left >= b.right || a.bottom <= b.top || a.top >= b.bottom);
      const issues: string[] = [];
      if (intersects(toastBox, gridBox)) issues.push("Toast overlaps desktop grid");
      if (intersects(toastBox, railBox)) issues.push("Toast overlaps snag rail");
      return issues;
    });
    expect(overlapIssues).toEqual([]);

    await expect(page.getByTestId("loom-rail").locator("[data-snag-rail-item]")).toHaveCount(8);
    await expect(page.getByTestId("week-loom-desktop").locator("[data-snag-pin]")).toHaveCount(5);

    // Ensure first rail card did not steal focus
    await expect(
      page.getByTestId("loom-rail").locator('[data-snag-card="v_001"] button')
    ).not.toBeFocused();

    await runAxeAndAssertNoSerious(page);
  });

  test("reduced motion disables roller transform sweep and pin pulse while keeping steps and summary", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    await page.goto("/app", { waitUntil: "networkidle" });

    const scanBtn = page.locator("#scan-week-button");
    await scanBtn.click();

    const roller = page.getByTestId("lint-roller-sweep");
    await expect(roller).toBeVisible();
    const reducedTrack = await roller.evaluate((el) => {
      const track = el.querySelector<HTMLElement>(".roller-sweep-track");
      if (!track) return null;
      const cs = getComputedStyle(track);
      return { transform: cs.transform, transitionDuration: cs.transitionDuration };
    });
    expect(reducedTrack).toEqual({ transform: "none", transitionDuration: "0s" });

    await expect(scanBtn).toBeEnabled();
    await expect(page.getByTestId("scan-summary-compact")).toHaveText(
      "Checked your week: 12 messages read, 8 snags found, 1 message set aside"
    );

    const pinAnimation = await page
      .getByTestId("week-loom-desktop")
      .locator('[data-snag-pin="v_001"]')
      .evaluate((el) => getComputedStyle(el).animationName);
    expect(pinAnimation).toBe("none");

    await context.close();
  });

  test("leaving /app mid-scan to /app/audit and returning logs zero errors and leaves scan un-stuck", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => {
      pageErrors.push(err.message);
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/app", { waitUntil: "networkidle" });

    const scanBtn = page.locator("#scan-week-button");
    await scanBtn.click();
    await expect(scanBtn).toBeDisabled();

    // Navigate away immediately mid-scan
    const appNav = page.locator('nav[aria-label="App"]');
    await appNav.getByRole("link", { name: "Audit" }).click();
    await expect(page).toHaveURL(/\/app\/audit$/);
    await expect(page.getByRole("heading", { level: 1, name: "Audit log" })).toBeVisible();
    await expect(page.locator("#scan-week-button")).toBeEnabled();

    // Navigate back to Week Loom and confirm it is not stuck scanning
    await appNav.getByRole("link", { name: "Week Loom" }).click();
    await expect(page).toHaveURL(/\/app$/);
    await expect(page.locator("#scan-week-button")).toBeEnabled();
    await expect(page.locator("#scan-week-button")).toHaveAttribute("aria-busy", "false");
    await expect(page.getByTestId("lint-roller-sweep")).toHaveCount(0);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
