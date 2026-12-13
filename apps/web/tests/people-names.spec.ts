import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "./fixtures";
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

test.describe("Trusted people display map across counterparties, drafts, and audit entries (fixture mode)", () => {
  test("displays real trusted names in SnagRail counterparties, draft steps, edit drawer, Week Loom cards, and /app/audit without raw IDs or emails", async ({
    page,
  }) => {
    expect(false, "Deliberate shard-2 failure to verify aggregate web-quality gate").toBe(true);
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/app", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Scan my week" }).click();
    await expect(page.getByRole("button", { name: "Scan my week" })).toBeEnabled({
      timeout: 15_000,
    });
    await page.getByRole("button", { name: "Plan fixes" }).click();
    await expect(page.getByTestId("fixes-ready-section")).toBeVisible({ timeout: 15_000 });

    // Counterparties in SnagRail resolve trusted person IDs to real names and never expose untrusted/raw IDs
    const rail = page.getByTestId("loom-rail");
    await expect(rail.locator('[data-snag-counterparty="v_002"]')).toHaveText("With Dev Kulkarni");
    await expect(rail.locator('[data-snag-counterparty="v_003"]')).toHaveText("With Rohan Iyer");
    await expect(rail.locator('[data-snag-counterparty="v_008"]')).toHaveText("With Neha Sharma");
    await expect(rail.locator('[data-snag-counterparty="v_006"]')).toHaveCount(0);
    await expect(rail.locator('[data-snag-counterparty="v_007"]')).toHaveCount(0);
    await expect(rail).not.toContainText(/p_dev|p_rohan|p_neha|p_ext_|p_evil|@evil-mail/);

    // Open p_001 and verify "Problems this fixes" also resolves counterparties cleanly
    await page.locator('[data-patch-card="p_001"] a').click();
    await expect(page).toHaveURL(/\/app\/patch\/p_001$/);
    await expect(page.locator('[data-resolved-counterparty="v_002"]')).toHaveText(
      "With Dev Kulkarni"
    );
    await expect(page.locator('[data-resolved-counterparty="v_003"]')).toHaveText(
      "With Rohan Iyer"
    );

    // Return and open p_005 draft fix -> StitchPlan, edit drawer, and merged panel show Neha Sharma
    await page.locator("header").getByRole("link", { name: "Back to the week" }).click();
    await expect(page).toHaveURL(/\/app$/);
    await page.locator('[data-patch-card="p_005"] a').click();
    await expect(page).toHaveURL(/\/app\/patch\/p_005$/);

    await expect(page.getByTestId("stitch-sentence-p_005_a_1")).toHaveText(
      "Draft a reply to Neha Sharma (nothing is sent)"
    );
    await expect(page.getByTestId("stitch-sentence-p_005_a_1")).not.toContainText(
      "trusted contact"
    );
    await expect(page.locator('[data-resolved-counterparty="v_008"]')).toHaveText(
      "With Neha Sharma"
    );

    await maybeSaveScreenshot(page, "b12b-draft-patch-1440.png");

    await page.getByTestId("edit-action-btn-p_005_a_1").click();
    const dialog = page.getByTestId("action-edit-dialog");
    await expect(dialog).toBeVisible();
    await expect(dialog).toContainText("Recipient (locked)");
    await expect(dialog).toContainText("To: Neha Sharma · Draft only, nothing is sent.");
    await page.keyboard.press("Escape");
    await expect(dialog).toHaveCount(0);

    await page.getByTestId("merge-fix-button").click();
    await expect(page.getByTestId("patch-merged-state")).toBeVisible({ timeout: 10_000 });
    await expect(page.getByTestId("send-reply-panel")).toContainText(
      "Your draft to Neha Sharma is saved."
    );

    // Week Loom "Send reply" draft card displays "To: Neha Sharma"
    await page.getByTestId("merge-back-to-loom-link").click();
    await expect(page).toHaveURL(/\/app$/);
    const draftCard = page.locator('[data-draft-patch="p_005"]');
    await expect(draftCard).toBeVisible();
    await expect(draftCard).toContainText("To: Neha Sharma");

    // Prepare send patch -> step shows recipient name; merge -> audit page displays real names
    await draftCard.getByRole("button", { name: "Prepare to send" }).click();
    await expect(page).toHaveURL(/\/app\/patch\/p_(?!005$)\d+$/, { timeout: 10_000 });
    await expect(page.locator('[data-testid^="stitch-sentence-"]')).toContainText(
      "Queue an email draft to Neha Sharma to send after a 20-second wait"
    );

    await page.locator('[data-testid^="approve-checkbox-"]').check();
    await page.getByTestId("merge-fix-button").click();
    await expect(page.getByTestId("patch-merged-state")).toBeVisible({ timeout: 10_000 });

    await page.locator("header nav").getByRole("link", { name: "Audit" }).click();
    await expect(page).toHaveURL(/\/app\/audit$/);
    const auditList = page.getByTestId("audit-entries-list");
    await expect(auditList).toBeVisible();
    await expect(auditList).toContainText("Saved email draft to Neha Sharma");
    await expect(auditList).toContainText("Started settle countdown before sending to Neha Sharma");
    await expect(auditList).not.toContainText(/p_neha|p_dev|p_rohan|p_evil|@/);
    await expect(page.locator("main").getByText("Sample data", { exact: true })).toBeVisible();
    await expect(page.getByText("Chain verified")).toHaveCount(0);

    await runAxeCheck(page);
    await assertLegibleAndNoOverflow(page);
    await maybeSaveScreenshot(page, "b12b-audit-1440.png");

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("1024px tablet and 390px mobile reduced-motion views show trusted names cleanly without overflow or axe errors", async ({
    browser,
  }) => {
    for (const vp of [
      { width: 1024, height: 768, tag: "1024" },
      { width: 390, height: 844, tag: "390" },
    ]) {
      const context = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
        reducedMotion: "reduce",
      });
      const page = await context.newPage();

      await scanPlanAndOpenPatch(page, "p_005");
      await expect(page.getByTestId("stitch-sentence-p_005_a_1")).toHaveText(
        "Draft a reply to Neha Sharma (nothing is sent)"
      );
      await runAxeCheck(page);
      await assertLegibleAndNoOverflow(page);
      await maybeSaveScreenshot(page, `b12b-draft-${vp.tag}.png`);

      await page.getByTestId("merge-fix-button").click();
      await expect(page.getByTestId("patch-merged-state")).toBeVisible({ timeout: 10_000 });
      await page.locator("header nav").getByRole("link", { name: "Audit" }).click();
      await expect(page).toHaveURL(/\/app\/audit$/);
      await expect(page.getByTestId("audit-entries-list")).toContainText(
        "Saved email draft to Neha Sharma"
      );
      await runAxeCheck(page);
      await assertLegibleAndNoOverflow(page);
      await maybeSaveScreenshot(page, `b12b-audit-${vp.tag}.png`);

      await context.close();
    }
  });
});
