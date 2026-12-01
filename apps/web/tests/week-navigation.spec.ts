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

test.describe("Week navigation, off-week snag jumps, and empty week (/app)", () => {
  test("keyboard Previous/Next/This week navigation keeps focus, updates aria-live and URL, and shows pins 6 & 7 on empty Next week", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/app", { waitUntil: "networkidle" });
    await page.getByTestId("week-loom-desktop").waitFor({ state: "visible" });

    // Scan first so off-week snags 6 & 7 exist
    await page.getByRole("button", { name: "Scan my week" }).click();
    await expect(page.getByTestId("unanchored-snags-note")).toContainText(
      "3 snags are not on this grid"
    );

    const weekNav = page.getByRole("group", { name: "Week navigation" });
    const nextBtn = weekNav.getByRole("button", { name: "Next week", exact: true });
    const prevBtn = weekNav.getByRole("button", { name: "Previous week", exact: true });
    const thisBtn = weekNav.getByRole("button", { name: "This week", exact: true });

    await expect(nextBtn).toBeVisible();
    await expect(prevBtn).toBeVisible();
    await expect(thisBtn).toBeVisible();

    // Navigate to Next week via keyboard Enter and verify focus stays on Next week button
    await nextBtn.focus();
    await page.keyboard.press("Enter");

    await expect(
      page.getByRole("heading", { level: 2, name: "Week of 7 to 13 Dec 2026" })
    ).toBeVisible();
    await expect(page).toHaveURL(/\?week=2026-12-07$/);
    await expect(nextBtn).toBeFocused();
    await expect(page.getByTestId("week-live-status")).toHaveText(
      "Showing week of 7 to 13 Dec 2026"
    );

    // Sandbox empty-week copy + buttons remain usable
    await expect(page.getByTestId("empty-week-banner")).toHaveText(
      "The sandbox has no events this week."
    );
    await expect(nextBtn).toBeEnabled();
    await expect(prevBtn).toBeEnabled();
    await expect(thisBtn).toBeEnabled();

    // Header unanchored count accurately reflects 6 off-week/no-time snags (v_001..v_005, v_008)
    await expect(page.getByTestId("unanchored-snags-note")).toContainText(
      "6 snags are not on this grid"
    );

    // Grid shows clamped pin 6 (Mon 7 Dec 23:59) and pin 7 (Wed 9 Dec 09:00)
    const desktopGrid = page.getByTestId("week-loom-desktop");
    await expect(desktopGrid.locator("[data-snag-pin]")).toHaveCount(2);

    const pin6 = desktopGrid.locator('[data-snag-pin="v_006"]');
    const pin7 = desktopGrid.locator('[data-snag-pin="v_007"]');
    await expect(pin6).toBeVisible();
    await expect(pin7).toBeVisible();

    const pin6Slot = desktopGrid.locator('[data-snag-slot="v_006"]');
    await expect(pin6Slot).toHaveAttribute("data-clamped-edge", "bottom");
    const pin6Aria = await pin6.getAttribute("aria-label");
    expect(pin6Aria).toContain("due 23:59");
    await expect(pin6Slot).toContainText("6");

    // Previous week via keyboard returns to 30 Nov to 6 Dec and keeps focus on Previous week button
    await prevBtn.focus();
    await page.keyboard.press("Enter");
    await expect(
      page.getByRole("heading", { level: 2, name: "Week of 30 Nov to 6 Dec 2026" })
    ).toBeVisible();
    await expect(page).toHaveURL(/\?week=2026-11-30$/);
    await expect(prevBtn).toBeFocused();
    await expect(desktopGrid.locator("[data-snag-pin]")).toHaveCount(5);

    // Browser Back and Forward move between weeks cleanly
    await page.goBack();
    await expect(page).toHaveURL(/\?week=2026-12-07$/);
    await expect(
      page.getByRole("heading", { level: 2, name: "Week of 7 to 13 Dec 2026" })
    ).toBeVisible();
    await expect(desktopGrid.locator("[data-snag-pin]")).toHaveCount(2);

    await page.goForward();
    await expect(page).toHaveURL(/\?week=2026-11-30$/);
    await expect(
      page.getByRole("heading", { level: 2, name: "Week of 30 Nov to 6 Dec 2026" })
    ).toBeVisible();
    await expect(desktopGrid.locator("[data-snag-pin]")).toHaveCount(5);

    // Jump to Next week then back via "This week" with keyboard Enter, keeping focus on "This week"
    await nextBtn.click();
    await expect(page).toHaveURL(/\?week=2026-12-07$/);
    await thisBtn.focus();
    await page.keyboard.press("Enter");
    await expect(page).toHaveURL(/\?week=2026-11-30$/);
    await expect(thisBtn).toBeFocused();

    await runAxeAndAssertNoSerious(page);
  });

  test("Show this week on off-week snags jumps to that week, selects the snag, and passes axe on Next week", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/app", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Scan my week" }).click();

    const rail = page.getByTestId("loom-rail");
    const card6 = rail.locator('[data-snag-card="v_006"]');
    await expect(card6.getByRole("button", { name: "Show this week" })).toBeVisible();

    // v_008 has no time -> must NOT show "Show this week"
    await expect(
      rail.locator('[data-snag-card="v_008"]').getByRole("button", { name: "Show this week" })
    ).toHaveCount(0);

    // Click "Show this week" on v_006 -> loads Week of 7 to 13 Dec and selects v_006
    await card6.getByRole("button", { name: "Show this week" }).click();
    await expect(page).toHaveURL(/\?week=2026-12-07$/);
    await expect(
      page.getByRole("heading", { level: 2, name: "Week of 7 to 13 Dec 2026" })
    ).toBeVisible();
    await expect(card6.locator("button").first()).toHaveAttribute("aria-pressed", "true");
    await expect(
      page.getByTestId("week-loom-desktop").locator('[data-snag-pin="v_006"]')
    ).toHaveAttribute("aria-pressed", "true");

    // Accessibility check on the Next week view (clamped pins + empty grid + 5 Show this week buttons)
    await runAxeAndAssertNoSerious(page);

    // From Next week, v_001 is now off-week and offers "Show this week" -> jumps back and selects v_001
    const card1 = rail.locator('[data-snag-card="v_001"]');
    await card1.getByRole("button", { name: "Show this week" }).click();
    await expect(page).toHaveURL(/\?week=2026-11-30$/);
    await expect(card1.locator("button").first()).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("unanchored-snags-note")).toContainText(
      "3 snags are not on this grid"
    );
  });

  test("bad ?week query falls back to current sandbox week, and 390px + reduced motion work cleanly", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();

    // Non-Monday date / bad string falls back cleanly to 2026-11-30
    await page.goto("/app?week=not-a-valid-week", { waitUntil: "networkidle" });
    await expect(
      page.getByRole("heading", { level: 2, name: "Week of 30 Nov to 6 Dec 2026" })
    ).toBeVisible();
    await expect(page).toHaveURL(/\?week=2026-11-30$/);

    await page.getByRole("button", { name: "Scan my week" }).click();
    await page.getByRole("button", { name: "Next week" }).click();
    await expect(
      page.getByRole("heading", { level: 2, name: "Week of 7 to 13 Dec 2026" })
    ).toBeVisible();
    await expect(page.getByTestId("empty-week-banner")).toHaveText(
      "The sandbox has no events this week."
    );
    await expect(page.getByTestId("week-loom-mobile")).toContainText("Snags on this day");

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    );
    expect(overflow).toBeLessThanOrEqual(1);

    await runAxeAndAssertNoSerious(page);
    await context.close();
  });
});
