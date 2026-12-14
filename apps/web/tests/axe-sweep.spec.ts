import { expect, expectErrors, test, type Page } from "./fixtures";
import {
  expectNoSeriousAxeViolations,
  runRawAxeAudit,
  type AxeViolationSummary,
} from "./helpers/axe-sweep";

const VIEWPORTS = [
  { name: "1440", width: 1440, height: 900 },
  { name: "390", width: 390, height: 844 },
] as const;

async function sweepBothViewports(
  page: Page,
  stateLabel: string,
  recorder: AxeViolationSummary[]
): Promise<void> {
  for (const vp of VIEWPORTS) {
    await page.setViewportSize({ width: vp.width, height: vp.height });
    await expectNoSeriousAxeViolations(page, `${stateLabel} @${vp.name}`, recorder);
  }
  await page.setViewportSize({ width: 1440, height: 900 });
}

test.describe("Axe WCAG A/AA sweep across fixture routes and states", () => {
  test("landing, Week Loom (empty/scanned/plan ready/reduced-motion), patch lifecycle, send/sent/cancelled, audit sample, and 404 boundaries at 1440 and 390", async ({
    page,
  }) => {
    test.setTimeout(120_000);
    const minorModFindings: AxeViolationSummary[] = [];
    const checkedStates: string[] = [];
    const recordState = async (stateLabel: string) => {
      await sweepBothViewports(page, stateLabel, minorModFindings);
      checkedStates.push(`${stateLabel} @1440`, `${stateLabel} @390`);
    };

    // 1. Landing journey /:
    //    False-positive guard: GSAP ScrollTrigger in JourneyTrack.tsx sets `[data-scroll-reveal='text']`
    //    to `opacity: 0.08` while offscreen (`toggleActions: "play none none reverse"`). Exclude only
    //    that selector from the static scroll-y=0 contrast pass while auditing all non-contrast rules
    //    on it, AND verify `#chapter-safety` passes full contrast once scrolled cleanly into view.
    for (const vp of VIEWPORTS) {
      await page.setViewportSize({ width: vp.width, height: vp.height });
      await page.goto("/", { waitUntil: "networkidle" });
      await expect(page.locator("main")).toBeVisible();
      const nonBlockingOnLanding = await expectNoSeriousAxeViolations(
        page,
        `landing @${vp.name}`,
        minorModFindings,
        {
          excludeContrastSelectors: [
            {
              selector: "[data-scroll-reveal='text']",
              reason:
                "Offscreen GSAP scroll-reveal blocks start at opacity 0.08 until scrolled into view",
            },
          ],
        }
      );
      const landingModerate = nonBlockingOnLanding.filter((v) => v.impact === "moderate");
      expect(
        landingModerate,
        `Moderate axe violations on landing @${vp.name}: ${JSON.stringify(landingModerate, null, 2)}`
      ).toEqual([]);
      await page.locator("#chapter-safety").scrollIntoViewIfNeeded();
      await page.waitForFunction(() => {
        const els = Array.from(
          document.querySelectorAll<HTMLElement>("#chapter-safety [data-scroll-reveal='text']")
        );
        return els.length > 0 && els.every((el) => Number(getComputedStyle(el).opacity) >= 0.99);
      });
      const safetyViolations = await runRawAxeAudit(page, [], "#chapter-safety");
      const safetySerious = safetyViolations.filter(
        (v) => v.impact === "serious" || v.impact === "critical"
      );
      expect(safetySerious, `landing #chapter-safety @${vp.name}`).toEqual([]);
      checkedStates.push(`landing @${vp.name}`);
    }
    await page.setViewportSize({ width: 1440, height: 900 });

    // Install fake clock for /app -> send countdown -> sent -> cancelled lifecycle
    await page.clock.install();

    // 2. /app empty
    await page.goto("/app", { waitUntil: "networkidle" });
    await expect(page.getByText("THE LOOM · NOT SCANNED YET")).toBeVisible();
    await recordState("app-empty");

    // 3. /app scanned + reduced motion once for Week Loom
    await page.getByRole("button", { name: "Scan my week" }).click();
    await expect(page.getByLabel("Week health: 43 out of 100")).toBeVisible({ timeout: 15_000 });
    await recordState("app-scanned");

    await page.emulateMedia({ reducedMotion: "reduce" });
    await expectNoSeriousAxeViolations(page, "app-scanned-reduced-motion @1440", minorModFindings);
    checkedStates.push("app-scanned-reduced-motion @1440");
    await page.emulateMedia({ reducedMotion: "no-preference" });

    // 4. /app plan ready
    await page.getByRole("button", { name: "Plan fixes" }).click();
    await expect(page.getByTestId("fixes-ready-section")).toBeVisible({ timeout: 15_000 });
    await recordState("app-plan-ready");

    // 5. Patch page before edit, with edit dialog open, after edit, and merged
    await page.locator('[data-patch-card="p_001"] a').click();
    await expect(page).toHaveURL(/\/app\/patch\/p_001$/);
    await expect(page.getByTestId("stitch-plan")).toBeVisible();
    await recordState("patch-before-edit");

    await page.getByTestId("edit-action-btn-p_001_a_1").click();
    const editDialog = page.getByTestId("action-edit-dialog");
    await expect(editDialog).toBeVisible();
    await recordState("patch-edit-dialog-open");

    await editDialog.locator("#edit-event-start").selectOption("18:00");
    await editDialog.locator("#edit-event-end").selectOption("19:00");
    await editDialog.getByRole("button", { name: "Test this change" }).click();
    await expect(page.getByTestId("apply-action-edit-button")).toBeEnabled();
    await page.getByTestId("apply-action-edit-button").click();
    await expect(page.getByTestId("stitch-edited-tag-p_001_a_1")).toHaveText("Edited");
    await recordState("patch-after-edit");

    await page.getByTestId("merge-fix-button").click();
    await expect(page.getByTestId("patch-merged-state")).toBeVisible({ timeout: 15_000 });
    await recordState("patch-merged");

    // 6. Send lifecycle: sending countdown -> sent
    await page.getByTestId("merge-back-to-loom-link").click();
    await expect(page).toHaveURL(/\/app$/);
    await page
      .locator("[data-patch-card]", { hasText: "Draft reply to Neha's portfolio request" })
      .locator("a")
      .click();
    await expect(page.getByTestId("merge-fix-button")).toBeEnabled();
    await page.getByTestId("merge-fix-button").click();
    await expect(page.getByTestId("patch-merged-state")).toBeVisible({ timeout: 15_000 });
    const draftId1 = page.url().split("/").pop() ?? "";
    await expect(page.getByTestId("prepare-send-button")).toBeEnabled({ timeout: 10_000 });
    await page.getByTestId("prepare-send-button").click();
    await expect(page).toHaveURL(new RegExp(`/app/patch/p_(?!${draftId1.slice(2)}$)\\d+$`), {
      timeout: 15_000,
    });
    await expect(page.locator("main h1")).toHaveText("Send reply to Neha", { timeout: 10_000 });
    const sendPatchId = page.url().split("/").pop() ?? "";
    await page.locator('[data-testid^="approve-checkbox-"]').check();
    await page.getByTestId("merge-fix-button").click();

    await expect(page.getByTestId(`settle-countdown-${sendPatchId}`)).toHaveAttribute(
      "data-settle-state",
      "scheduled",
      { timeout: 10_000 }
    );
    await recordState("patch-sending-countdown");

    await page.clock.fastForward(21_000);
    await expect(page.getByTestId("patch-merged-state")).toContainText("Sent", { timeout: 10_000 });
    await recordState("patch-sent");

    // 7. Fresh cycle for cancelled send state
    await page.goto("/app", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Reset sandbox week" }).click();
    await page
      .getByRole("region", { name: "Confirm sandbox reset" })
      .getByRole("button", { name: "Confirm" })
      .click();
    await page.getByRole("button", { name: "Scan my week" }).click();
    await expect(page.getByLabel("Week health: 43 out of 100")).toBeVisible({ timeout: 15_000 });
    await page.getByRole("button", { name: "Plan fixes" }).click();
    await expect(page.getByTestId("fixes-ready-section")).toBeVisible({ timeout: 15_000 });
    await page.locator('[data-patch-card="p_005"] a').click();
    await page.getByTestId("merge-fix-button").click();
    await expect(page.getByTestId("patch-merged-state")).toBeVisible({ timeout: 15_000 });
    await expect(page.getByTestId("prepare-send-button")).toBeEnabled({ timeout: 10_000 });
    await page.getByTestId("prepare-send-button").click();
    await expect(page).toHaveURL(/\/app\/patch\/p_(?!005$)\d+$/, { timeout: 15_000 });
    await page.locator('[data-testid^="approve-checkbox-"]').check();
    await page.getByTestId("merge-fix-button").click();
    await expect(page.getByTestId("settle-cancel-button")).toBeVisible({ timeout: 10_000 });
    await page.clock.fastForward(4_000);
    await page.getByTestId("settle-cancel-button").click();
    await expect(page.getByTestId("patch-reverted-state")).toContainText("Cancelled", {
      timeout: 10_000,
    });
    await recordState("patch-cancelled");

    // 8. Audit page in sample mode
    await page.goto("/app/audit", { waitUntil: "networkidle" });
    await expect(page.getByTestId("audit-chain-summary")).toContainText("Sample data.");
    await recordState("audit-sample");

    // 9. /app not-found boundary and root not-found page
    expectErrors([/HTTP status 404/i, /Failed to load resource/i]);
    await page.goto("/app/does-not-exist", { waitUntil: "networkidle" });
    await expect(page.getByTestId("app-not-found-boundary")).toBeVisible();
    await recordState("app-not-found");

    await page.goto("/this-seam-does-not-exist", { waitUntil: "networkidle" });
    await expect(page.locator("main h1")).toContainText("This seam ends here");
    await recordState("root-not-found");

    if (minorModFindings.length > 0) {
      console.log("[axe minor/moderate fixture findings]", JSON.stringify(minorModFindings));
    }
    console.log("[axe fixture states swept]", checkedStates.join(", "));
  });
});
