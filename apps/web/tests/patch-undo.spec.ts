import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import {
  assertLegibleAndNoOverflow,
  runAxeCheck,
  scanPlanAndOpenPatch,
} from "./helpers/merge-flow";

async function maybeSaveScreenshot(page: Page, fileName: string): Promise<void> {
  const dir = process.env.LIFELINT_SCREENSHOT_DIR?.trim();
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, fileName), fullPage: true });
}

test.describe("Patch undo with seam ripper and sent-mail recovery (fixture mode)", () => {
  test("merges p_001, shows Stitched fixes on Week Loom, undoes with reverse seam-ripper animation, and restores score and snags", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await scanPlanAndOpenPatch(page, "p_001");

    await page.getByTestId("merge-fix-button").click();
    await expect(page.getByTestId("patch-merged-state")).toBeVisible({ timeout: 10_000 });
    await expect(page.locator("header").getByLabel(/Week health:/)).toHaveAttribute(
      "aria-label",
      "Week health: 67 out of 100"
    );

    await maybeSaveScreenshot(page, "b12-merged-1440.png");

    // Week Loom keeps [data-patch-card] strictly proposed fixes and shows Stitched fixes subsection
    await page.getByTestId("merge-back-to-loom-link").click();
    await expect(page).toHaveURL(/\/app$/);
    await expect(page.locator("[data-patch-card]")).toHaveCount(4);
    const mergedSection = page.getByTestId("fixes-merged-section");
    await expect(mergedSection).toBeVisible();
    await expect(mergedSection.locator('[data-merged-card="p_001"]')).toBeVisible();
    await expect(page.getByTestId("undo-seam-ripper-btn-p_001")).toBeEnabled();

    await maybeSaveScreenshot(page, "b12-loom-merged-1440.png");

    // Re-open p_001 and undo with the seam ripper
    await mergedSection
      .locator('[data-merged-card="p_001"]')
      .getByRole("link", {
        name: "Review fix",
      })
      .click();
    await expect(page).toHaveURL(/\/app\/patch\/p_001$/);

    const undoBtn = page.getByTestId("undo-seam-ripper-button");
    await expect(undoBtn).toBeEnabled();
    await expect(undoBtn).toHaveText("Undo with seam ripper");
    await undoBtn.click();

    await expect(undoBtn).toBeDisabled();
    await expect(undoBtn).toHaveAttribute("aria-busy", "true");
    await expect(undoBtn).toHaveText("Undoing...");

    const ripper = page.getByTestId("undo-seam-ripper-tool");
    await expect(ripper).toBeVisible();
    const ripperStyle = await ripper.evaluate((el) => ({
      pointerEvents: getComputedStyle(el).pointerEvents,
      transitionProperty: getComputedStyle(el).transitionProperty,
    }));
    expect(ripperStyle.pointerEvents).toBe("none");
    expect(ripperStyle.transitionProperty).toContain("transform");

    const revertedState = page.getByTestId("patch-reverted-state");
    await expect(revertedState).toBeVisible({ timeout: 8000 });
    await expect(page.getByTestId("patch-reverted-status")).toHaveText(
      "Changes undone. Your week is back as it was."
    );
    await expect(page.getByTestId("undo-seam-ripper-button")).toHaveCount(0);
    await expect(page.getByTestId("app-toast")).toHaveCount(0);
    const liveRegions = await page
      .locator('main [role="status"], main [aria-live], [data-testid="app-toast"]')
      .count();
    expect(liveRegions).toBe(1);

    await expect(page.locator("header").getByLabel(/Week health:/)).toHaveAttribute(
      "aria-label",
      "Week health: 43 out of 100"
    );
    await expect(page.locator('[data-stitch-healed="true"]')).toHaveCount(0);

    await runAxeCheck(page);
    await assertLegibleAndNoOverflow(page);
    await maybeSaveScreenshot(page, "b12-reverted-1440.png");

    // Return to Week Loom and confirm open snags and calendar blocks returned
    await page.getByTestId("reverted-back-to-loom-link").click();
    await expect(page).toHaveURL(/\/app$/);
    await expect(page.getByTestId("loom-rail")).toContainText("Snags (8)");
    await expect(page.getByTestId("fixes-merged-section")).toHaveCount(0);

    // Undo directly from Week Loom "Stitched fixes" also works and announces cleanly
    await page.locator("[data-patch-card]").first().locator("a").click();
    await page.getByTestId("merge-fix-button").click();
    await expect(page.getByTestId("patch-merged-state")).toBeVisible({ timeout: 10_000 });
    const currentId = page.url().split("/").pop() ?? "";
    await page.getByTestId("merge-back-to-loom-link").click();
    await expect(page).toHaveURL(/\/app$/);
    await page.getByTestId(`undo-seam-ripper-btn-${currentId}`).click();
    await expect(page.getByTestId("app-toast")).toHaveText("Changes undone with the seam ripper.", {
      timeout: 8000,
    });
    await expect(page.getByTestId("fixes-merged-section")).toHaveCount(0);
    await expect(page.getByTestId("loom-rail")).toContainText("Snags (8)");
    await expect(page.locator("header").getByLabel(/Week health:/)).toHaveAttribute(
      "aria-label",
      "Week health: 43 out of 100"
    );

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("disables Undo with CareLabel and recovery guidance on sent mail and linked draft patch", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.clock.install();
    await scanPlanAndOpenPatch(page, "p_005");

    await page.getByTestId("merge-fix-button").click();
    await expect(page.getByTestId("patch-merged-state")).toBeVisible({ timeout: 10_000 });
    await page.getByTestId("prepare-send-button").click();
    await expect(page).toHaveURL(/\/app\/patch\/p_(?!005$)\d+$/, { timeout: 10_000 });
    const sendPatchId = page.url().split("/").pop() ?? "";

    await page.locator('[data-testid^="approve-checkbox-"]').check();
    await page.getByTestId("merge-fix-button").click();
    await expect(page.getByTestId(`settle-countdown-${sendPatchId}`)).toHaveAttribute(
      "data-settle-state",
      "scheduled",
      { timeout: 10_000 }
    );

    // Expire settle window -> sent mail recovery state + disabled Undo
    await page.clock.fastForward(22_000);
    await expect(page.getByTestId(`settle-countdown-${sendPatchId}`)).toHaveAttribute(
      "data-settle-state",
      "sent",
      { timeout: 5000 }
    );
    await expect(page.getByTestId("settle-cancel-button")).toHaveCount(0);
    await expect(page.getByTestId("sent-mail-recovery")).toBeVisible();
    await expect(page.getByTestId("sent-mail-recovery")).toContainText(
      "SENT MAIL CANNOT BE UNDONE"
    );
    const lockedSendUndo = page.getByTestId("undo-seam-ripper-button");
    await expect(lockedSendUndo).toBeDisabled();
    await expect(lockedSendUndo).toHaveAttribute("aria-disabled", "true");

    await runAxeCheck(page);
    await assertLegibleAndNoOverflow(page);
    await maybeSaveScreenshot(page, "b12-sent-recovery-1440.png");

    // Week Loom shows disabled Undo in Stitched fixes for p_005, and opening p_005 via SPA link shows full recovery guidance
    await page.getByTestId("merge-back-to-loom-link").click();
    await expect(page).toHaveURL(/\/app$/);
    const mergedP5Card = page
      .getByTestId("fixes-merged-section")
      .locator('[data-merged-card="p_005"]');
    await expect(mergedP5Card).toBeVisible();
    await expect(mergedP5Card).toContainText("SENT MAIL CANNOT BE UNDONE");
    await expect(mergedP5Card.getByTestId("undo-seam-ripper-btn-p_005")).toBeDisabled();

    await mergedP5Card.getByRole("link", { name: "Review fix" }).click();
    await expect(page).toHaveURL(/\/app\/patch\/p_005$/);
    await expect(page.getByTestId("sent-mail-recovery")).toBeVisible();
    await expect(page.getByTestId("sent-mail-recovery")).toContainText(
      "SENT MAIL CANNOT BE UNDONE"
    );
    await expect(page.getByTestId("undo-seam-ripper-button")).toBeDisabled();
    await expect(page.getByTestId("undo-seam-ripper-button")).toHaveAttribute(
      "aria-disabled",
      "true"
    );
    await runAxeCheck(page);

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("1024px tablet and 390px mobile reduced-motion seam-ripper undo passes keyboard order and axe checks", async ({
    browser,
  }) => {
    for (const viewport of [
      { width: 1024, height: 768, tag: "1024" },
      { width: 390, height: 844, tag: "390" },
    ]) {
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        reducedMotion: "reduce",
      });
      const page = await context.newPage();
      const consoleErrors: string[] = [];
      const pageErrors: string[] = [];
      page.on("console", (msg) => {
        if (msg.type() === "error") consoleErrors.push(msg.text());
      });
      page.on("pageerror", (err) => pageErrors.push(err.message));

      await scanPlanAndOpenPatch(page, "p_001");
      await page.getByTestId("merge-fix-button").click();
      await expect(page.getByTestId("patch-merged-state")).toBeVisible({ timeout: 10_000 });

      const undoBtn = page.getByTestId("undo-seam-ripper-button");
      await undoBtn.focus();
      await expect(undoBtn).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(page.getByTestId("merge-next-fix-link")).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(page.getByTestId("merge-back-to-loom-link")).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(page.getByRole("link", { name: "View audit trail" })).toBeFocused();

      await runAxeCheck(page);
      await assertLegibleAndNoOverflow(page);
      await maybeSaveScreenshot(page, `b12-merged-${viewport.tag}.png`);

      await undoBtn.focus();
      await page.keyboard.press("Enter");

      // Under reduced motion there is no ripper animation delay
      await expect(page.getByTestId("undo-seam-ripper-tool")).toHaveCount(0);
      await expect(page.getByTestId("patch-reverted-state")).toBeVisible({ timeout: 5000 });
      await expect(page.getByTestId("patch-reverted-status")).toHaveText(
        "Changes undone. Your week is back as it was."
      );

      await runAxeCheck(page);
      await assertLegibleAndNoOverflow(page);
      await maybeSaveScreenshot(page, `b12-reverted-${viewport.tag}.png`);

      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
      await context.close();
    }
  });
});
