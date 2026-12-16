import { expect, test, type Page } from "./fixtures";
import { expectNoSeriousAxeViolations, type AxeViolationSummary } from "./helpers/axe-sweep";
import { assertLegibleAndNoOverflow } from "./helpers/merge-flow";

async function assertZeroSeriousOrModerateAxe(page: Page, label: string): Promise<void> {
  const nonBlocking: AxeViolationSummary[] = [];
  await expectNoSeriousAxeViolations(page, label, nonBlocking);
  const moderate = nonBlocking.filter((item) => item.impact === "moderate");
  expect(
    moderate,
    `Moderate axe violations on ${label}:\n${JSON.stringify(moderate, null, 2)}`
  ).toEqual([]);
}

test.describe("Settings (/app/settings) fixture workflows, validation, keyboard, and accessibility", () => {
  test("change working hours -> save -> scan -> plan respects the updated hours", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/app", { waitUntil: "networkidle" });

    const appNav = page.getByRole("navigation", { name: "App" });
    await appNav.getByRole("link", { name: "Settings" }).click();
    await expect(page).toHaveURL(/\/app\/settings$/);
    await expect(appNav.getByRole("link", { name: "Settings" })).toHaveAttribute(
      "aria-current",
      "page"
    );
    await expect(page.getByRole("heading", { level: 1, name: "Settings" })).toBeVisible();
    await expect(page.getByTestId("settings-mail-lookback-planned")).toHaveText("Planned");

    // Narrow Wednesday working hours to 10:00-16:00 (default Fix 1 block is Wed 16:00-18:00)
    await page.getByTestId("hours-wed-start").selectOption("10:00");
    await page.getByTestId("hours-wed-end").selectOption("16:00");
    await expect(page.getByTestId("settings-dirty-badge")).toHaveText("Unsaved changes");

    await page.getByTestId("settings-save-button").click();
    await expect(page.getByTestId("settings-live-status")).toHaveText(
      "Saved. Scan again to apply your new rules."
    );
    await expect(page.getByTestId("settings-dirty-badge")).toHaveCount(0);

    // Click Scan again -> lands on /app with fresh scan
    const scanAgainBtn = page.getByTestId("settings-scan-again-button");
    await expect(scanAgainBtn).toBeVisible();
    await scanAgainBtn.click();
    await expect(page).toHaveURL(/\/app$/);
    await expect(page.getByTestId("loom-rail")).toContainText("Snags (8)", { timeout: 15_000 });

    // Plan fixes and confirm Fix 1 respects Wednesday 10:00-16:00 (shifted inside window to 12:00-13:00)
    await page.getByRole("button", { name: "Plan fixes" }).click();
    await expect(page.getByTestId("fixes-ready-section")).toBeVisible({ timeout: 15_000 });
    await page.locator('[data-patch-card="p_001"] a').click();
    await expect(page).toHaveURL(/\/app\/patch\/p_001$/);
    await expect(page.getByTestId("stitch-plan")).toContainText("Wed 2 Dec, 12:00–13:00");
    await expect(page.getByTestId("stitch-plan")).not.toContainText("16:00–17:00");
  });

  test("change timezone -> save -> Scan again -> rescan -> plan respects new timezone working hours", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/app/settings", { waitUntil: "networkidle" });
    await expect(page.getByTestId("settings-sandbox-tz-note")).toHaveText(
      "Your working hours and day boundaries follow this timezone. Changing it asks you to scan again. Sample events keep their real time (the sample week is set in Asia/Kolkata time)."
    );

    // Switch to America/New_York (where 17:00 IST would be 06:30 EST, outside 09:00-20:00 working hours)
    await page.getByTestId("settings-timezone-select").selectOption("America/New_York");
    await expect(page.getByTestId("settings-dirty-badge")).toHaveText("Unsaved changes");
    await page.getByTestId("settings-save-button").click();

    await expect(page.getByTestId("settings-live-status")).toHaveText(
      "Saved. Scan again to apply your new rules."
    );
    const scanAgainBtn = page.getByTestId("settings-scan-again-button");
    await expect(scanAgainBtn).toBeVisible();
    await scanAgainBtn.click();

    await expect(page).toHaveURL(/\/app$/);
    await expect(page.getByTestId("sandbox-timezone-note")).toContainText("America/New_York");
    await expect(page.getByTestId("week-loom")).toContainText("America/New_York");
    await expect(page.getByTestId("loom-rail")).toContainText("Snags (8)", { timeout: 15_000 });

    await page.getByRole("button", { name: "Plan fixes" }).click();
    await expect(page.getByTestId("fixes-ready-section")).toBeVisible({ timeout: 15_000 });
    await page.locator('[data-patch-card="p_001"] a').click();
    await expect(page).toHaveURL(/\/app\/patch\/p_001$/);
    // In America/New_York, Wednesday work block is scheduled inside 09:00-20:00 New York time (12:00-13:00), not 06:30-07:30.
    await expect(page.getByTestId("stitch-plan")).toContainText("Wed 2 Dec, 12:00–13:00");
    await expect(page.getByTestId("stitch-plan")).not.toContainText("06:30–07:30");
  });

  test("toggle a rule off and back on updates detected snags", async ({ page }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/app/settings", { waitUntil: "networkidle" });
    await expect(page.getByTestId("settings-form")).toBeVisible();

    const overlapToggle = page.getByTestId("rule-toggle-NO_OVERLAP");
    await expect(overlapToggle).toBeChecked();
    await overlapToggle.uncheck();
    await page.getByTestId("settings-save-button").click();
    await expect(page.getByTestId("settings-live-status")).toHaveText(
      "Saved. Scan again to apply your new rules."
    );

    await page.getByTestId("settings-scan-again-button").click();
    await expect(page).toHaveURL(/\/app$/);
    await expect(page.getByTestId("loom-rail")).toContainText("Snags (7)", { timeout: 15_000 });
    await expect(page.getByTestId("loom-rail")).not.toContainText("Double-booked:");

    // Turn NO_OVERLAP back on -> 8 snags return
    await page
      .getByRole("navigation", { name: "App" })
      .getByRole("link", { name: "Settings" })
      .click();
    await expect(page).toHaveURL(/\/app\/settings$/);
    await page.getByTestId("rule-toggle-NO_OVERLAP").check();
    await page.getByTestId("settings-save-button").click();
    await expect(page.getByTestId("settings-live-status")).toHaveText(
      "Saved. Scan again to apply your new rules."
    );
    await page.getByTestId("settings-scan-again-button").click();
    await expect(page).toHaveURL(/\/app$/);
    await expect(page.getByTestId("loom-rail")).toContainText("Snags (8)", { timeout: 15_000 });
  });

  test("invalid inputs show plain per-field messages and inline reset confirmation restores defaults", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/app/settings", { waitUntil: "networkidle" });
    await expect(page.getByTestId("settings-form")).toBeVisible();

    // Enter invalid working hours (end before start) and out-of-range horizonDays
    await page.getByTestId("hours-tue-start").selectOption("14:00");
    await page.getByTestId("hours-tue-end").selectOption("10:00");
    await page.getByTestId("settings-horizon-input").fill("3");
    await page.getByTestId("settings-save-button").click();

    await expect(page.getByTestId("settings-error-hours-tue")).toContainText(
      "Tuesday end time must be after start time."
    );
    await expect(page.getByTestId("settings-error-horizonDays")).toContainText(
      "Look-ahead horizon must be a whole number from 7 to 60 days."
    );

    // Inline two-step reset confirmation (cancel returns focus, confirm restores defaults)
    await page.getByTestId("settings-reset-button").click();
    await expect(page.getByTestId("settings-reset-confirm")).toBeVisible();
    await expect(page.getByTestId("settings-reset-confirm-button")).toBeFocused();
    await page.getByTestId("settings-reset-cancel-button").click();
    await expect(page.getByTestId("settings-reset-confirm")).toHaveCount(0);
    await expect(page.getByTestId("settings-reset-button")).toBeFocused();

    await page.getByTestId("settings-reset-button").click();
    await page.getByTestId("settings-reset-confirm-button").click();
    await expect(page.getByTestId("settings-reset-confirm")).toHaveCount(0);
    await expect(page.getByTestId("settings-horizon-input")).toHaveValue("14");
    await expect(page.getByTestId("hours-tue-start")).toHaveValue("09:00");
    await expect(page.getByTestId("hours-tue-end")).toHaveValue("20:00");
  });

  test("keyboard-only operation (zero pointer events), 390px layout, reduced motion, and zero serious or moderate axe violations", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();

    await page.addInitScript(() => {
      (window as unknown as { __settingsPointerEvents?: number }).__settingsPointerEvents = 0;
      for (const type of ["mousedown", "mouseup", "pointerdown", "pointerup"] as const) {
        window.addEventListener(
          type,
          () => {
            const w = window as unknown as { __settingsPointerEvents: number };
            w.__settingsPointerEvents += 1;
          },
          true
        );
      }
    });

    await page.goto("/app/settings", { waitUntil: "networkidle" });
    await expect(page.getByTestId("settings-form")).toBeVisible();

    // Axe sweep at 1440
    await assertZeroSeriousOrModerateAxe(page, "settings-default @1440");

    // Keyboard-only: focus timezone select, change timezone, toggle FOCUS_FLOOR, save with keyboard
    const tzFilter = page.getByTestId("settings-timezone-filter");
    await tzFilter.focus();
    await expect(tzFilter).toBeFocused();
    await page.keyboard.type("London");
    await page.keyboard.press("Tab");
    const tzSelect = page.getByTestId("settings-timezone-select");
    await expect(tzSelect).toBeFocused();
    await page.keyboard.press("ArrowDown");
    await page.keyboard.press("ArrowUp");

    const focusFloorToggle = page.getByTestId("rule-toggle-FOCUS_FLOOR");
    await focusFloorToggle.focus();
    await expect(focusFloorToggle).toBeFocused();
    await page.keyboard.press("Space");
    await expect(focusFloorToggle).toBeChecked();

    const saveBtn = page.getByTestId("settings-save-button");
    await saveBtn.focus();
    await expect(saveBtn).toBeFocused();
    await page.keyboard.press("Enter");
    await expect(page.getByTestId("settings-live-status")).toHaveText(
      "Saved. Scan again to apply your new rules."
    );

    const pointerCount = await page.evaluate(
      () => (window as unknown as { __settingsPointerEvents: number }).__settingsPointerEvents
    );
    expect(pointerCount).toBe(0);

    // 390px mobile viewport: zero overflow, legible typography, and zero serious/moderate axe violations
    await page.setViewportSize({ width: 390, height: 844 });
    await assertLegibleAndNoOverflow(page);
    await assertZeroSeriousOrModerateAxe(page, "settings-saved @390");

    // No visible banned copy
    const bodyText = await page.evaluate(() => document.body.innerText);
    expect(bodyText).not.toMatch(/\bpatch(?:es)?\b/i);
    expect(bodyText).not.toContain("HTTP_");
    expect(bodyText).not.toContain("undefined");

    await context.close();
  });
});
