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

async function assertNoTextUnder12pxAndNoOverflow(page: Page) {
  const problems = await page.evaluate(() => {
    const issues: string[] = [];
    const overflow = document.documentElement.scrollWidth - window.innerWidth;
    if (overflow > 1) {
      issues.push(
        `Horizontal overflow: scrollWidth=${document.documentElement.scrollWidth} innerWidth=${window.innerWidth}`
      );
    }

    const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
    const seen = new Set<HTMLElement>();
    let node = walker.nextNode();
    while (node) {
      if (node.textContent && node.textContent.trim().length > 0) {
        const el = node.parentElement;
        if (el && !seen.has(el)) {
          seen.add(el);
          const style = getComputedStyle(el);
          const rect = el.getBoundingClientRect();
          const hidden =
            style.display === "none" ||
            style.visibility === "hidden" ||
            rect.width === 0 ||
            rect.height === 0 ||
            el.closest(".sr-only") !== null ||
            el.classList.contains("sr-only");
          if (!hidden) {
            const px = parseFloat(style.fontSize);
            if (px < 11.9) {
              issues.push(`Text <12px (${px}px): "${el.innerText.slice(0, 40)}"`);
            }
          }
        }
      }
      node = walker.nextNode();
    }
    return issues;
  });
  expect(problems).toEqual([]);
}

test.describe("WeekLoom (/app)", () => {
  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 1440, height: 900 },
  ]) {
    test(`renders 7 day columns >=120px beside rail and readable side-by-side Wed overlap at ${viewport.width}px`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await page.goto("/app", { waitUntil: "networkidle" });
      await page.getByTestId("week-loom-desktop").waitFor({ state: "visible" });

      const loomBox = await page.getByTestId("week-loom").boundingBox();
      const railBox = await page.getByTestId("loom-rail").boundingBox();
      expect(loomBox).not.toBeNull();
      expect(railBox).not.toBeNull();
      // Rail sits side-by-side to the right of WeekLoom from 1280px up
      expect(railBox!.x).toBeGreaterThanOrEqual(loomBox!.x + loomBox!.width - 2);
      expect(Math.abs(railBox!.y - loomBox!.y)).toBeLessThan(12);

      // All 7 day columns >= 120px wide
      const dayCols = page.locator("[data-day-col]");
      await expect(dayCols).toHaveCount(7);
      const colCount = await dayCols.count();
      for (let i = 0; i < colCount; i += 1) {
        const box = await dayCols.nth(i).boundingBox();
        expect(box).not.toBeNull();
        expect(box!.width).toBeGreaterThanOrEqual(119.5);
      }

      // Past day (Mon 30 Nov) shows "earlier" tag; Today (Tue 1 Dec) shows "today" + Now marker
      const desktopGrid = page.getByTestId("week-loom-desktop");
      await expect(desktopGrid.getByText("Mon 30 Nov")).toBeVisible();
      await expect(desktopGrid.getByText("earlier")).toBeVisible();
      await expect(desktopGrid.getByText("today")).toBeVisible();
      await expect(desktopGrid.getByTestId("loom-now-marker")).toContainText("Now (sandbox clock)");

      // Wednesday overlap (Club sync + Client call, Rohan): side-by-side without overlapping boxes,
      // full title visible at >=13px, full accessible names preserved
      const clubSyncBtn = desktopGrid.getByRole("button", {
        name: "Club sync, Wednesday 2 Dec, 15:00 to 16:00, Campus, movable event",
      });
      const rohanCallBtn = desktopGrid.getByRole("button", {
        name: "Client call, Rohan, Wednesday 2 Dec, 15:30 to 16:30, Online, fixed event",
      });
      await expect(clubSyncBtn).toBeVisible();
      await expect(rohanCallBtn).toBeVisible();
      await expect(clubSyncBtn).toContainText("Club sync");
      await expect(rohanCallBtn).toContainText("Client call, Rohan");

      const clubBox = await clubSyncBtn.boundingBox();
      const rohanBox = await rohanCallBtn.boundingBox();
      expect(clubBox).not.toBeNull();
      expect(rohanBox).not.toBeNull();
      const separatedHorizontally =
        clubBox!.x + clubBox!.width <= rohanBox!.x + 1 ||
        rohanBox!.x + rohanBox!.width <= clubBox!.x + 1;
      expect(separatedHorizontally).toBe(true);

      // Event title text is at least 13px
      const rohanTitleSize = await rohanCallBtn
        .locator("span")
        .first()
        .evaluate((el) => parseFloat(getComputedStyle(el).fontSize));
      expect(rohanTitleSize).toBeGreaterThanOrEqual(12.9);

      // Work block has dashed border
      const focusCard = desktopGrid.locator('[data-event-id="e10"] [data-loom-card]');
      const borderStyle = await focusCard.evaluate((el) => getComputedStyle(el).borderStyle);
      expect(borderStyle).toContain("dashed");

      await assertNoTextUnder12pxAndNoOverflow(page);
      if (viewport.width === 1440) {
        await runAxeAndAssertNoSerious(page);
      }
    });
  }

  test("places rail below grid at 1024px while keeping 7 columns >= 120px", async ({ page }) => {
    await page.setViewportSize({ width: 1024, height: 768 });
    await page.goto("/app", { waitUntil: "networkidle" });
    await page.getByTestId("week-loom-desktop").waitFor({ state: "visible" });

    const loomBox = await page.getByTestId("week-loom").boundingBox();
    const railBox = await page.getByTestId("loom-rail").boundingBox();
    expect(loomBox).not.toBeNull();
    expect(railBox).not.toBeNull();
    expect(railBox!.y).toBeGreaterThanOrEqual(loomBox!.y + loomBox!.height - 2);

    const dayCols = page.locator("[data-day-col]");
    for (let i = 0; i < 7; i += 1) {
      const box = await dayCols.nth(i).boundingBox();
      expect(box!.width).toBeGreaterThanOrEqual(119.5);
    }

    await assertNoTextUnder12pxAndNoOverflow(page);
  });

  test("roving keyboard navigation, selection ring, and aria-live selected event strip", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/app", { waitUntil: "networkidle" });
    const desktopGrid = page.getByTestId("week-loom-desktop");
    await desktopGrid.waitFor({ state: "visible" });

    const strip = page.getByTestId("selected-event-strip");
    await expect(strip).toHaveAttribute("aria-live", "polite");
    await expect(strip).toContainText("Select or focus an event");

    const mondayBtn = desktopGrid.getByRole("button", {
      name: "Weekly planning, Monday 30 Nov, 10:00 to 11:00, Online, fixed event",
    });
    await expect(mondayBtn).toHaveAttribute("tabindex", "0");
    await mondayBtn.focus();

    await expect(strip).toContainText("Weekly planning");
    await expect(strip).toContainText("Monday 30 Nov");
    await expect(strip).toContainText("fixed event");

    // ArrowRight moves to Tuesday 10:00
    await page.keyboard.press("ArrowRight");
    await expect(strip).toContainText("Team standup");

    // ArrowDown moves within Tuesday to Focus: portfolio (work block)
    await page.keyboard.press("ArrowDown");
    await expect(strip).toContainText("Focus: portfolio");
    await expect(strip).toContainText("movable work block");

    // ArrowRight moves from Tue 14:00 to closest Wed event (Club sync at 15:00)
    await page.keyboard.press("ArrowRight");
    await expect(strip).toContainText("Club sync");

    // Enter selects the event and keeps full details + selection state
    await page.keyboard.press("Enter");
    const clubBtn = desktopGrid.getByRole("button", {
      name: "Club sync, Wednesday 2 Dec, 15:00 to 16:00, Campus, movable event",
    });
    await expect(clubBtn).toHaveAttribute("aria-pressed", "true");
    await expect(strip).toContainText("Selected");
    await expect(strip).toContainText("Campus");

    // End jumps to last event (Dentist on Fri); Home jumps back to Weekly planning on Mon
    await page.keyboard.press("End");
    await expect(strip).toContainText("Dentist");
    await page.keyboard.press("Home");
    await expect(strip).toContainText("Weekly planning");
  });

  test("mobile 390px shows stacked day list, selection strip, reduced motion, and passes axe", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    await page.goto("/app", { waitUntil: "networkidle" });

    const mobileList = page.getByTestId("week-loom-mobile");
    await expect(mobileList).toBeVisible();
    await expect(page.getByTestId("week-loom-desktop")).toBeHidden();

    // 7 day sections exist in mobile stacked view
    await expect(mobileList.locator("section")).toHaveCount(7);
    await expect(mobileList.getByText("Monday 30 Nov")).toBeVisible();
    await expect(mobileList.getByText("earlier")).toBeVisible();
    await expect(mobileList.getByText("today")).toBeVisible();

    const designBtn = mobileList.getByRole("button", {
      name: "Design review, Wednesday 2 Dec, 10:00 to 11:00, Indiranagar Studio, fixed event",
    });
    await designBtn.click();
    await expect(designBtn).toHaveAttribute("aria-pressed", "true");

    const strip = page.getByTestId("selected-event-strip");
    await expect(strip).toContainText("Design review");
    await expect(strip).toContainText("Indiranagar Studio");
    await expect(strip).toContainText("fixed event");

    await assertNoTextUnder12pxAndNoOverflow(page);
    await runAxeAndAssertNoSerious(page);
    await context.close();
  });
});
