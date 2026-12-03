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

async function scanAndPlanFixes(page: Page) {
  await page.goto("/app", { waitUntil: "networkidle" });
  await expect(page.getByText("THE LOOM · NOT SCANNED YET")).toBeVisible();

  await page.getByRole("button", { name: "Scan my week" }).click();
  await expect(page.getByRole("button", { name: "Scan my week" })).toBeEnabled();
  await expect(page.getByTestId("loom-rail")).toContainText("Snags (8)");
  await expect(page.getByText("8 OPEN SNAGS · 0 PATCHES READY")).toBeVisible();
  await expect(page.getByTestId("fixes-ready-section")).toHaveCount(0);
  await expect(page.locator("[data-plan-prompt-for]")).toHaveCount(8);

  const planButton = page.getByRole("button", { name: "Plan fixes" });
  await expect(planButton).toBeVisible();
  await planButton.click();

  await expect(page.getByTestId("fixes-ready-section")).toBeVisible();
  await expect(page.getByText("8 OPEN SNAGS · 5 PATCHES READY")).toBeVisible();
  await expect(page.locator("[data-patch-card]")).toHaveCount(5);

  // Toast is visual-only (no live role) so screen readers hear a single aria-live announcement
  const planToast = page.getByTestId("app-toast");
  await expect(planToast).toBeVisible();
  await expect(planToast).toContainText("Planned 5 fixes ready to review.");
  await expect(planToast).toHaveAttribute("aria-hidden", "true");
  await expect(planToast.locator('[role="status"], [aria-live]')).toHaveCount(0);

  const planLiveStatus = page.getByTestId("plan-live-status");
  await expect(planLiveStatus).toHaveText("Planned 5 fixes ready to review.");
  await expect(planLiveStatus).toHaveAttribute("aria-live", "polite");
  await expect(
    page
      .locator('[role="status"], [aria-live]')
      .filter({ hasText: "Planned 5 fixes ready to review." })
  ).toHaveCount(1);
}

test.describe("Patch planning and review flow (/app and /app/patch/[id])", () => {
  test("scan -> plan fixes -> cards, See the fix links, StitchPlan steps, approvals, back-link and 404", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await scanAndPlanFixes(page);

    // Card summary check on /app under the grid (ordered by plan sequence)
    const cardIds = await page
      .locator("[data-patch-card]")
      .evaluateAll((els) => els.map((el) => el.getAttribute("data-patch-card")));
    expect(cardIds).toEqual(["p_001", "p_002", "p_003", "p_004", "p_005"]);

    const p001Card = page.locator('[data-patch-card="p_001"]');
    await expect(p001Card).toContainText("Fix 1 of 5");
    await expect(p001Card).toContainText("Block time for promised deliverables");
    await expect(p001Card).toContainText(
      "Fix 1 of 5. Tested on a copy of your week: fixes 2, creates 0 new problems. Score 43 to 67."
    );
    await expect(p001Card).toContainText("2 actions");
    await expect(p001Card).toContainText("0 needs your OK");
    await expect(p001Card).toContainText("Score 43 to 67");
    await expect(p001Card).toContainText("2 reversible");

    const p003Card = page.locator('[data-patch-card="p_003"]');
    await expect(p003Card).toContainText("Fix 3 of 5");
    await expect(p003Card).toContainText("Sync rescheduled project review with email");
    await expect(p003Card).toContainText(
      "Fix 3 of 5. Tested on a copy of your week after fixes 1 and 2: fixes 1, creates 0 new problems. Score 85 to 91."
    );
    await expect(p003Card).toContainText("1 action");
    await expect(p003Card).toContainText("1 needs your OK");
    await expect(p003Card).toContainText("Score 85 to 91");

    for (const laterId of ["p_002", "p_003", "p_004", "p_005"]) {
      const cardText = await page.locator(`[data-patch-card="${laterId}"]`).innerText();
      expect(cardText).not.toMatch(/Tested on a copy of your week:/i);
      expect(cardText).toMatch(/Tested on a copy of your week after fix/i);
    }

    // Open p_001 via card link
    await p001Card.getByRole("link").click();
    await expect(page).toHaveURL(/\/app\/patch\/p_001$/);

    // Toast from /app vanishes across navigation and never reappears on /app/patch/[id]
    await expect(page.getByTestId("app-toast")).toHaveCount(0);

    // Compact header on /app/patch/[id]: wordmark, nav tabs, score spool, and "Back to the week" link only
    const patchHeader = page.locator("header");
    await expect(patchHeader.getByRole("link", { name: "Lifelint" })).toBeVisible();
    await expect(patchHeader.getByRole("navigation", { name: "App" })).toBeVisible();
    await expect(patchHeader.getByLabel("Week health: 43 out of 100")).toBeVisible();
    await expect(patchHeader.getByRole("link", { name: "Back to the week" })).toBeVisible();
    await expect(patchHeader.getByRole("button", { name: "Scan my week" })).toHaveCount(0);
    await expect(patchHeader.getByRole("button", { name: "Reset sandbox week" })).toHaveCount(0);
    await expect(patchHeader.getByTestId("scan-summary-compact")).toHaveCount(0);

    const h1 = page.locator("main h1");
    await expect(h1).toHaveText("Block time for promised deliverables");
    await expect(h1).toBeFocused();

    await expect(page.getByRole("navigation", { name: "Breadcrumb" })).toContainText(
      /Week Loom\s*\/\s*Fix: Block time for promised deliverables/
    );
    await expect(page.getByTestId("patch-page-position")).toHaveText("Fix 1 of 5");
    await expect(page.getByTestId("patch-verification-label")).toContainText(
      "Fix 1 of 5. Tested on a copy of your week: fixes 2, creates 0 new problems. Score 43 to 67."
    );

    const mainText = await page.locator("main").innerText();
    expect(mainText).not.toMatch(/calendar_|mail_|\$result|\{/);
    expect(mainText).not.toMatch(/\b(?:MCP|extractor|graph)\b/i);
    expect(mainText).not.toMatch(/from thread/i);

    const steps = page.getByTestId("stitch-plan-list").locator("[data-stitch-action]");
    await expect(steps).toHaveCount(2);
    await expect(steps.nth(0)).toContainText("Step 1");
    await expect(steps.nth(0)).toContainText("Wed 2 Dec, 17:00–18:00");
    await expect(steps.nth(0)).toContainText("Title taken from your email:");
    await expect(steps.nth(0)).toContainText("Reversible");
    await expect(steps.nth(0)).toContainText("Allowed");
    await expect(steps.nth(0).locator("svg").first()).toBeVisible();

    await expect(page.getByRole("button", { name: /merge/i })).toHaveCount(0);
    await expect(page.getByTestId("patch-preview-slot")).toBeAttached();
    const preview1 = page.getByTestId("patch-week-preview");
    await expect(preview1).toBeVisible();
    await expect(page.getByTestId("preview-score-headline")).toHaveText(
      "On your current week, this fix alone: score 43 to 67."
    );
    await expect(page.getByTestId("preview-plan-assumption")).toHaveCount(0);
    await expect(page.getByTestId("preview-view-status")).toContainText("Score 67 · 6 open snags");
    await expect(page.getByTestId("patch-preview-changes")).toContainText(
      "Focus: Review Dev's PR and reply"
    );
    await expect(page.getByTestId("patch-preview-changes")).toContainText("Wed 2 Dec, 17:00–18:00");
    await expect(page.getByTestId("patch-preview-changes")).toContainText(
      "Focus: Send the revised logo pack to Rohan"
    );
    await expect(page.getByTestId("patch-preview-changes")).toContainText("Thu 3 Dec, 15:00–18:00");
    await page.getByTestId("preview-toggle-before").click();
    await expect(page.getByTestId("preview-view-status")).toContainText("Score 43 · 8 open snags");
    await page.getByTestId("preview-toggle-after").click();
    await expect(page.getByTestId("preview-view-status")).toContainText("Score 67 · 6 open snags");

    await runAxeAndAssertNoSerious(page);
    await assertNoTextUnder12pxAndNoOverflow(page);

    // Click "Problems this fixes" back-link to return to /app with snag v_002 selected
    await page.locator('[data-resolved-snag="v_002"] a').click();
    await expect(page).toHaveURL(/\/app\?week=2026-11-30&violation=v_002$/);
    await expect(page.locator('[data-snag-card="v_002"] > button')).toHaveAttribute(
      "aria-pressed",
      "true"
    );

    // Click "See the fix" link inside rail card for v_005 -> /app/patch/p_003
    await page.locator('[data-see-fix-for="v_005"]').click();
    await expect(page).toHaveURL(/\/app\/patch\/p_003$/);

    await expect(page.locator("main h1")).toBeFocused();
    await expect(page.getByTestId("patch-page-position")).toHaveText("Fix 3 of 5");
    await expect(page.getByTestId("patch-verification-label")).toContainText(
      "Fix 3 of 5. Tested on a copy of your week after fixes 1 and 2: fixes 1, creates 0 new problems. Score 85 to 91."
    );
    await expect(page.locator("main")).not.toContainText(/Tested on a copy of your week:/i);

    await expect(page.getByTestId("preview-score-headline")).toHaveText(
      "On your current week, this fix alone: score 43 to 49."
    );
    const assumptionBox = page.getByTestId("preview-plan-assumption");
    await expect(assumptionBox).toBeVisible();
    await expect(assumptionBox).toContainText(
      "In the full plan it comes after fixes 1 and 2, which are merged first. Then the score goes 85 to 91."
    );
    await expect(assumptionBox).toContainText("Fix 1: Block time for promised deliverables");
    await expect(assumptionBox).toContainText(
      "Fix 2: Resolve Wednesday schedule and travel collisions"
    );
    await expect(assumptionBox).not.toContainText(/p_001|p_002/);
    await expect(page.getByTestId("patch-preview-changes")).toContainText("Moved");
    await expect(page.getByTestId("patch-preview-changes")).toContainText(
      "Project review, Prof. Mehta"
    );
    await expect(page.getByTestId("patch-preview-changes")).toContainText(
      "From Fri 4 Dec, 11:00–12:00 to Thu 3 Dec, 11:00–12:00"
    );
    await expect(page.getByTestId("patch-preview-changes")).not.toContainText(/\bto\b.*\bto\b/);
    await expect(
      page.locator('[data-preview-day="2026-12-03"] [data-preview-event="e07"]')
    ).toBeVisible();
    await page.getByTestId("preview-toggle-before").click();
    await expect(page.getByTestId("preview-view-status")).toContainText("Score 43 · 8 open snags");
    await expect(
      page.locator('[data-preview-day="2026-12-04"] [data-preview-event="e07"]')
    ).toBeVisible();
    await page.getByTestId("preview-toggle-after").click();
    await expect(page.getByTestId("preview-view-status")).toContainText("Score 49 · 7 open snags");

    await expect(page.getByTestId("stitch-approvals-summary")).toContainText(
      "1 approval still needed before merging."
    );
    await expect(page.getByTestId("stitch-plan")).toContainText("Needs your OK");
    await expect(page.getByTestId("stitch-plan")).toContainText("Event on your calendar:");
    await expect(page.getByTestId("stitch-plan")).not.toContainText(/from thread/i);
    await expect(page.getByTestId("stitch-sentence-p_003_a_1")).toHaveText(
      'Move "Project review, Prof. Mehta" from Fri 4 Dec, 11:00–12:00 to Thu 3 Dec, 11:00–12:00'
    );

    const approveBox = page.getByTestId("approve-checkbox-p_003_a_1");
    await expect(approveBox).not.toBeChecked();
    await approveBox.focus();
    await page.keyboard.press("Space");
    await expect(approveBox).toBeChecked();
    await expect(page.getByTestId("stitch-approvals-summary")).toContainText(
      "0 approvals left. All required checks confirmed."
    );

    await runAxeAndAssertNoSerious(page);

    // Return to /app via the header "Back to the week" link and ensure no stale toast reappears
    await page.locator("header").getByRole("link", { name: "Back to the week" }).click();
    await expect(page).toHaveURL(/\/app$/);
    await expect(page.getByTestId("app-toast")).toHaveCount(0);
    await page.locator('[data-patch-card="p_005"] a').click();
    await expect(page).toHaveURL(/\/app\/patch\/p_005$/);
    await expect(page.getByTestId("app-toast")).toHaveCount(0);
    await expect(page.getByTestId("patch-page-position")).toHaveText("Fix 5 of 5");
    await expect(page.getByTestId("patch-verification-label")).toContainText(
      "Fix 5 of 5. Tested on a copy of your week after fixes 1, 2, 3 and 4: fixes 1, creates 0 new problems. Score 97 to 100."
    );
    await expect(page.locator("main")).not.toContainText(/Tested on a copy of your week:/i);
    await expect(page.getByTestId("preview-score-headline")).toHaveText(
      "On your current week, this fix alone: score 43 to 46."
    );
    await expect(page.getByTestId("patch-preview-changes")).toContainText("1 email draft saved");
    await expect(page.getByTestId("draft-text-block-p_005_a_1")).toContainText(
      "Draft text. Nothing is sent."
    );
    await expect(page.getByTestId("stitch-plan")).toContainText("Draft only");

    // 404 state on missing patch id
    await page.goto("/app/patch/p_missing", { waitUntil: "networkidle" });
    await expect(page.getByTestId("patch-not-found")).toBeVisible();
    await expect(page.locator("main h1")).toHaveText("This fix no longer exists.");
    await expect(page.locator("main h1")).toBeFocused();
    await page.getByRole("link", { name: "Back to Week Loom" }).click();
    await expect(page).toHaveURL(/\/app$/);
  });

  test("Planned fixes toast disappears after 6 seconds on /app", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await scanAndPlanFixes(page);
    await expect(page.getByTestId("app-toast")).toBeHidden({ timeout: 8000 });
  });

  test("390px mobile layout and reduced motion have zero overflow, legible text, and no axe violations", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();

    await scanAndPlanFixes(page);
    await assertNoTextUnder12pxAndNoOverflow(page);
    await runAxeAndAssertNoSerious(page);

    await page.locator('[data-patch-card="p_001"] a').click();
    await expect(page).toHaveURL(/\/app\/patch\/p_001$/);
    await expect(page.locator("main h1")).toBeFocused();
    await assertNoTextUnder12pxAndNoOverflow(page);
    await runAxeAndAssertNoSerious(page);

    await context.close();
  });
});
