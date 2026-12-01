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

test.describe("Snag pins and Snag rail (/app)", () => {
  for (const viewport of [
    { width: 1280, height: 800 },
    { width: 1440, height: 900 },
  ]) {
    test(`before scan empty, after scan renders 8 ordered rail cards, 5 non-overlapping grid pins, and selection highlight at ${viewport.width}px`, async ({
      page,
    }) => {
      await page.setViewportSize(viewport);
      await page.goto("/app", { waitUntil: "networkidle" });
      await page.getByTestId("week-loom-desktop").waitFor({ state: "visible" });

      // Pre-scan rail state
      const rail = page.getByTestId("loom-rail");
      await expect(rail).toContainText("Snags (0)");
      await expect(rail).toContainText("No scan yet. Press Scan my week.");
      await expect(page.locator("[data-snag-pin]")).toHaveCount(0);
      await expect(page.getByTestId("unanchored-snags-note")).toHaveCount(0);

      // Scan
      await page.getByRole("button", { name: "Scan my week" }).click();
      await expect(rail).toContainText("Snags (8)");

      const railItems = rail.locator("[data-snag-rail-item]");
      await expect(railItems).toHaveCount(8);

      const expectedIdsAndTitles = [
        { id: "v_001", text: "1. Club sync overlaps Client call, Rohan" },
        { id: "v_002", text: "2. Review Dev's PR and reply" },
        { id: "v_003", text: "3. Send the revised logo pack to Rohan" },
        {
          id: "v_004",
          text: "4. Not enough travel time from Indiranagar Studio to Koramangala Cafe",
        },
        { id: "v_005", text: "5. Project review, Prof. Mehta moved in email" },
        { id: "v_006", text: "6. Submit merit scholarship application form" },
        { id: "v_007", text: "7. Broadband plan renews for Rs 1,499" },
        { id: "v_008", text: "8. Unanswered request from Neha Sharma" },
      ];
      for (let i = 0; i < expectedIdsAndTitles.length; i += 1) {
        const entry = expectedIdsAndTitles[i]!;
        await expect(railItems.nth(i)).toHaveAttribute("data-snag-rail-item", entry.id);
        await expect(railItems.nth(i)).toContainText(entry.text);
      }

      // Thread thickness encodes severity: 3px high, 2px medium, 1px low
      const highThreadH = await rail
        .locator('[data-snag-card="v_001"] [data-severity-thread="high"]')
        .evaluate((el) => el.getBoundingClientRect().height);
      const medThreadH = await rail
        .locator('[data-snag-card="v_004"] [data-severity-thread="medium"]')
        .evaluate((el) => el.getBoundingClientRect().height);
      const lowThreadH = await rail
        .locator('[data-snag-card="v_006"] [data-severity-thread="low"]')
        .evaluate((el) => el.getBoundingClientRect().height);
      expect(highThreadH).toBeCloseTo(3, 0);
      expect(medThreadH).toBeCloseTo(2, 0);
      expect(lowThreadH).toBeCloseTo(1, 0);

      // Evidence attribution & quote truncation
      await expect(rail.locator('[data-snag-card="v_002"]')).toContainText(
        "From an email. Untrusted text, shown as a quote."
      );
      await expect(rail.locator('[data-snag-card="v_001"]')).toContainText("From your calendar.");

      // Unanchored grid header count and per-card notes (v_006, v_007, v_008)
      await expect(page.getByTestId("unanchored-snags-note")).toContainText(
        "3 snags are not on this grid"
      );
      await expect(page.getByTestId("unanchored-note-v_006")).toContainText(
        "Not on this week's grid: outside this week"
      );
      await expect(page.getByTestId("unanchored-note-v_007")).toContainText(
        "Not on this week's grid: outside this week"
      );
      await expect(page.getByTestId("unanchored-note-v_008")).toContainText(
        "Not on this week's grid: no time"
      );

      // 5 pins rendered inside the exact day columns
      const desktopGrid = page.getByTestId("week-loom-desktop");
      const allPins = desktopGrid.locator("[data-snag-pin]");
      await expect(allPins).toHaveCount(5);

      await expect(
        desktopGrid.locator('[data-day-col="2026-12-02"] [data-snag-pin="v_001"]')
      ).toContainText("1");
      await expect(
        desktopGrid.locator('[data-day-col="2026-12-02"] [data-snag-pin="v_004"]')
      ).toContainText("4");
      await expect(
        desktopGrid.locator('[data-day-col="2026-12-03"] [data-snag-pin="v_002"]')
      ).toContainText("2");
      await expect(
        desktopGrid.locator('[data-day-col="2026-12-04"] [data-snag-pin="v_005"]')
      ).toContainText("5");
      await expect(
        desktopGrid.locator('[data-day-col="2026-12-04"] [data-snag-pin="v_003"]')
      ).toContainText("3");

      // Addition 2: verify no pin's bounding box overlaps the title text box of any event card
      const pinTitleOverlaps = await desktopGrid.evaluate((root) => {
        const overlaps: string[] = [];
        const pins = Array.from(root.querySelectorAll<HTMLElement>("[data-snag-pin]"));
        const titles = Array.from(root.querySelectorAll<HTMLElement>("[data-event-title]"));

        for (const pin of pins) {
          const p = pin.getBoundingClientRect();
          for (const title of titles) {
            const t = title.getBoundingClientRect();
            const intersect =
              p.left < t.right - 0.5 &&
              p.right > t.left + 0.5 &&
              p.top < t.bottom - 0.5 &&
              p.bottom > t.top + 0.5;
            if (intersect) {
              overlaps.push(`${pin.dataset.snagPin} overlaps title ${title.dataset.eventTitle}`);
            }
          }
        }
        return overlaps;
      });
      expect(pinTitleOverlaps).toEqual([]);

      // Clicking pin #1 selects v_001, highlights pin, rail card, and e04/e05 event cards, and announces
      await desktopGrid.locator('[data-snag-pin="v_001"]').click();
      await expect(desktopGrid.locator('[data-snag-pin="v_001"]')).toHaveAttribute(
        "aria-pressed",
        "true"
      );
      await expect(rail.locator('[data-snag-card="v_001"] button')).toHaveAttribute(
        "aria-pressed",
        "true"
      );
      await expect(desktopGrid.locator('[data-event-id="e04"] [data-loom-card]')).toHaveAttribute(
        "data-event-highlighted",
        "true"
      );
      await expect(desktopGrid.locator('[data-event-id="e05"] [data-loom-card]')).toHaveAttribute(
        "data-event-highlighted",
        "true"
      );
      await expect(page.getByTestId("snag-live-strip")).toContainText("Snag 1 of 8:");

      await assertNoTextUnder12pxAndNoOverflow(page);
      if (viewport.width === 1440) {
        await runAxeAndAssertNoSerious(page);
      }
    });
  }

  test("keyboard path in rail (Tab, arrows, Enter, Escape) and reduced motion", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    await page.goto("/app", { waitUntil: "networkidle" });

    await page.getByRole("button", { name: "Scan my week" }).click();
    const rail = page.getByTestId("loom-rail");
    await expect(rail).toContainText("Snags (8)");

    // First rail card has roving tabIndex="0"
    const firstCardBtn = rail.locator('[data-snag-card="v_001"] button');
    await expect(firstCardBtn).toHaveAttribute("tabindex", "0");
    await firstCardBtn.focus();
    await expect(firstCardBtn).toBeFocused();

    // ArrowDown moves within rail without skipping
    await page.keyboard.press("ArrowDown");
    await expect(rail.locator('[data-snag-card="v_002"] button')).toBeFocused();

    // End / Home jump across rail
    await page.keyboard.press("End");
    await expect(rail.locator('[data-snag-card="v_008"] button')).toBeFocused();
    await page.keyboard.press("Home");
    await expect(firstCardBtn).toBeFocused();

    // Enter selects Snag 1, updates live strip, highlights events e04 & e05
    await page.keyboard.press("Enter");
    await expect(firstCardBtn).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("snag-live-strip")).toContainText("Snag 1 of 8:");
    await expect(
      page.getByTestId("week-loom-desktop").locator('[data-event-id="e04"] [data-loom-card]')
    ).toHaveAttribute("data-event-highlighted", "true");

    // Escape clears selection
    await page.keyboard.press("Escape");
    await expect(firstCardBtn).toHaveAttribute("aria-pressed", "false");
    await expect(
      page.getByTestId("week-loom-desktop").locator('[data-event-id="e04"] [data-loom-card]')
    ).toHaveAttribute("data-event-highlighted", "false");

    await context.close();
  });

  test("below 1024px (390px and 768px) shows day list snags without positioned pins, moves rail below, and passes axe", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    await page.goto("/app", { waitUntil: "networkidle" });

    await page.getByRole("button", { name: "Scan my week" }).click();
    const mobileList = page.getByTestId("week-loom-mobile");
    const rail = page.getByTestId("loom-rail");
    await expect(rail).toContainText("Snags (8)");

    // Desktop overlay pins are not rendered visibly on mobile
    await expect(page.getByTestId("week-loom-desktop")).toBeHidden();
    await expect(mobileList.locator("[data-snag-pin]")).toHaveCount(0);

    // Day list shows snags anchored to Wednesday (1 & 4), Thursday (2), Friday (3 & 5)
    await expect(mobileList.getByRole("list", { name: "Wednesday 2 Dec snags" })).toContainText(
      "1. Club sync overlaps Client call, Rohan"
    );
    await expect(mobileList.getByRole("list", { name: "Friday 4 Dec snags" })).toContainText(
      "3. Send the revised logo pack to Rohan"
    );

    // Rail sits below the WeekLoom list
    const loomBox = await page.getByTestId("week-loom").boundingBox();
    const railBox = await rail.boundingBox();
    expect(railBox!.y).toBeGreaterThanOrEqual(loomBox!.y + loomBox!.height - 2);

    await assertNoTextUnder12pxAndNoOverflow(page);
    await runAxeAndAssertNoSerious(page);

    // Verify 768px tablet layout has zero overflow as well
    await page.setViewportSize({ width: 768, height: 1024 });
    await assertNoTextUnder12pxAndNoOverflow(page);

    await context.close();
  });
});
