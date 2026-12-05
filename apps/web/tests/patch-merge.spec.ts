import { expect, test } from "@playwright/test";
import {
  assertLegibleAndNoOverflow,
  runAxeCheck,
  runCanonicalMergeAndReplanFlow,
  scanPlanAndOpenPatch,
} from "./helpers/merge-flow";

test.describe("Patch merge flow in fixture mode (/app and /app/patch/[id])", () => {
  test("merges p_001 with needle animation, disables duplicate clicks, auto-replans p_006..p_009, and redirects superseded patches", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    const obs = await runCanonicalMergeAndReplanFlow(page, { mode: "fixture" });
    expect(obs.hasSampleBadge).toBe(true);
    expect(obs.cardIdsAfterReplan).toEqual(["p_006", "p_007", "p_008", "p_009"]);

    // Verify needle animation renders with transform-only movement during fast merge (no premature Waiting message under 1s)
    await page.getByRole("button", { name: "Reset sandbox week" }).click();
    await page.getByRole("button", { name: "Confirm" }).click();
    await scanPlanAndOpenPatch(page, "p_001");

    const mergeBtn = page.getByTestId("merge-fix-button");
    await mergeBtn.click();
    // Immediate rapid second click cannot trigger a second merge request because button is disabled + locked
    await expect(mergeBtn).toBeDisabled();
    await expect(mergeBtn).toHaveAttribute("aria-busy", "true");
    await expect(mergeBtn).toHaveText("Merging...");
    await expect(page.getByTestId("merge-waiting-server")).toHaveCount(0);

    const needle = page.getByTestId("merge-stitch-needle");
    await expect(needle).toBeVisible();
    const needleStyle = await needle.evaluate((el) => ({
      pointerEvents: getComputedStyle(el).pointerEvents,
      transitionProperty: getComputedStyle(el).transitionProperty,
    }));
    expect(needleStyle.pointerEvents).toBe("none");
    expect(needleStyle.transitionProperty).toContain("transform");

    await expect(page.getByTestId("patch-merged-state")).toBeVisible({ timeout: 5000 });
    await expect(page.getByTestId("merge-fix-button")).toHaveCount(0);
    await expect(page.getByTestId("stitch-plan-thread-healed")).toHaveCSS("opacity", "1");
    await runAxeCheck(page);
    await assertLegibleAndNoOverflow(page);
  });

  test("reduced motion skips merge needle delay, and 400 approval block recovers when checked", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();

    // Disabled Merge fix button on unapproved p_003 never calls server, and clicking shows clean single-sentence block message
    await scanPlanAndOpenPatch(page, "p_003");
    const mergeBtn = page.getByTestId("merge-fix-button");
    await expect(mergeBtn).toBeDisabled();
    await expect(mergeBtn).toHaveAttribute("aria-disabled", "true");
    await expect(page.getByTestId("merge-approval-needed-reason")).toHaveText(
      "1 approval still needed"
    );

    await mergeBtn.click({ force: true });

    const rejectionBox = page.getByTestId("patch-merge-error");
    await expect(rejectionBox).toBeVisible({ timeout: 5000 });
    await expect(rejectionBox).toHaveText(
      /Needs your OK: 'Project review, Prof\. Mehta' is marked immovable on your calendar\. Tick the box on step 1\./
    );
    await expect(rejectionBox).not.toContainText(/Approval required|Needs approval|p_003_a_1/i);
    await expect(page.getByTestId("app-toast")).toHaveCount(0);

    await page.getByTestId("merge-recovery-approve").click();
    const approveBox = page.getByTestId("approve-checkbox-p_003_a_1");
    await expect(approveBox).toBeFocused();
    await page.keyboard.press("Space");
    await expect(approveBox).toBeChecked();
    await expect(rejectionBox).toHaveCount(0);
    await expect(mergeBtn).toBeEnabled();
    await expect(page.getByTestId("merge-approval-needed-reason")).toHaveCount(0);

    await mergeBtn.click();
    // Under reduced motion there is no stitch needle animation
    await expect(page.getByTestId("merge-stitch-needle")).toHaveCount(0);
    await expect(page.getByTestId("patch-merged-state")).toBeVisible({ timeout: 5000 });
    await expect(page.getByTestId("merge-live-status")).toHaveText(
      "Merged. Your week now has 1 fewer snag. Score 43 to 49."
    );
    await expect(page.getByTestId("merge-fix-button")).toHaveCount(0);
    await runAxeCheck(page);

    await context.close();
  });

  test("1024px tablet and 390px mobile merge, rejected, and superseded states pass layout, keyboard, and axe checks", async ({
    browser,
  }) => {
    for (const viewport of [
      { width: 1024, height: 820 },
      { width: 390, height: 844 },
    ]) {
      const context = await browser.newContext({
        viewport,
        reducedMotion: "reduce",
      });
      const page = await context.newPage();

      // Open p_002 first so SPA history retains it cleanly, then go back and reject p_003 at this viewport
      await scanPlanAndOpenPatch(page, "p_002");
      await page.locator("header").getByRole("link", { name: "Back to the week" }).click();
      await page.locator('[data-patch-card="p_003"] a').click();
      await expect(page).toHaveURL(/\/app\/patch\/p_003$/);
      const vpMergeBtn = page.getByTestId("merge-fix-button");
      await expect(vpMergeBtn).toBeDisabled();
      await expect(page.getByTestId("merge-approval-needed-reason")).toHaveText(
        "1 approval still needed"
      );
      await vpMergeBtn.click({ force: true });
      await expect(page.getByTestId("patch-merge-error")).toContainText(
        "Needs your OK: 'Project review, Prof. Mehta' is marked immovable on your calendar. Tick the box on step 1."
      );
      await assertLegibleAndNoOverflow(page);
      await runAxeCheck(page);

      // Keyboard Tab + Enter merge on p_001 -> Merged state -> Back through history to superseded p_002
      await page.locator("header").getByRole("link", { name: "Back to the week" }).click();
      await page.locator('[data-patch-card="p_001"] a').click();
      await expect(page).toHaveURL(/\/app\/patch\/p_001$/);
      await page.getByTestId("merge-fix-button").focus();
      await page.keyboard.press("Enter");
      await expect(page.getByTestId("patch-merged-state")).toBeVisible({ timeout: 5000 });
      await assertLegibleAndNoOverflow(page);
      await runAxeCheck(page);

      await page.goBack();
      await expect(page).toHaveURL(/\/app$/);
      await page.goBack();
      await expect(page).toHaveURL(/\/app\/patch\/p_003$/);
      await expect(page.getByTestId("patch-superseded")).toBeVisible();
      await assertLegibleAndNoOverflow(page);
      await runAxeCheck(page);

      await context.close();
    }
  });
});
