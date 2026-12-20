import fs from "node:fs";
import path from "node:path";
import { expect, expectErrors, test } from "./fixtures";

function hasPlatformSnapshots(): boolean {
  const dir = path.join(__dirname, "__snapshots__", process.platform, "visual.spec.ts");
  return fs.existsSync(dir) && fs.readdirSync(dir).length > 0;
}

async function waitForSectionImagesAndFonts(
  section: import("@playwright/test").Locator,
  options?: { scrollBlock?: ScrollLogicalPosition }
): Promise<void> {
  await section.scrollIntoViewIfNeeded();
  const images = section.locator("img");
  const count = await images.count();
  for (let i = 0; i < count; i += 1) {
    const img = images.nth(i);
    await img.scrollIntoViewIfNeeded();
    await img.evaluate(async (el) => {
      const htmlImg = el as HTMLImageElement;
      if (!htmlImg.complete) {
        await new Promise<void>((resolve, reject) => {
          htmlImg.addEventListener("load", () => resolve(), { once: true });
          htmlImg.addEventListener(
            "error",
            () => reject(new Error(`Image failed to load: ${htmlImg.currentSrc || htmlImg.src}`)),
            { once: true }
          );
        });
      }
      if (htmlImg.naturalWidth === 0) {
        throw new Error(`Image decoded with naturalWidth=0: ${htmlImg.currentSrc || htmlImg.src}`);
      }
      if (typeof htmlImg.decode === "function") {
        await htmlImg.decode();
      }
    });
  }
  if (options?.scrollBlock) {
    await section.evaluate(
      (el, block) => el.scrollIntoView({ block, behavior: "instant" }),
      options.scrollBlock
    );
  } else {
    await section.scrollIntoViewIfNeeded();
  }
  await section.page().evaluate(() => document.fonts?.ready);
}

test.describe("Lifelint visual regression snapshots", () => {
  test("desktop 1440x900 key sections match snapshots", async ({ browser }, testInfo) => {
    expectErrors(["404 (Not Found)"]);
    const compare =
      testInfo.config.updateSnapshots === "all" ||
      testInfo.config.updateSnapshots === "changed" ||
      hasPlatformSnapshots();

    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    await page.goto("/", { waitUntil: "networkidle" });
    await page.evaluate(() => document.fonts?.ready);

    if (compare) {
      await expect(page).toHaveScreenshot("desktop-hero-1440.png", { maxDiffPixelRatio: 0.01 });
    }

    const ledger = page.locator('section[aria-label="Sample week ledger"]');
    await ledger.scrollIntoViewIfNeeded();
    if (compare) {
      await expect(ledger).toHaveScreenshot("desktop-ledger-1440.png", {
        maxDiffPixelRatio: 0.01,
      });
    }

    await page.locator("#chapter-tangle").scrollIntoViewIfNeeded();
    if (compare) {
      await expect(page.locator("#chapter-tangle")).toHaveScreenshot("desktop-ch1-tangle.png", {
        maxDiffPixelRatio: 0.01,
      });
    }

    await page.locator("#see-a-snag").scrollIntoViewIfNeeded();
    if (compare) {
      await expect(page.locator("#see-a-snag")).toHaveScreenshot("desktop-see-snag-1440.png", {
        maxDiffPixelRatio: 0.01,
      });
    }

    await page.locator("#chapter-proof").scrollIntoViewIfNeeded();
    if (compare) {
      await expect(page.locator("#chapter-proof")).toHaveScreenshot("desktop-ch6-proof.png", {
        maxDiffPixelRatio: 0.01,
      });
    }

    const craftStrip = page.locator('section[aria-label="Lifelint tactile workbench gallery"]');
    await waitForSectionImagesAndFonts(craftStrip);
    if (compare) {
      await expect(craftStrip).toHaveScreenshot("desktop-craft-strip.png", {
        maxDiffPixelRatio: 0.01,
      });
    }

    await page.locator("#compare-week").scrollIntoViewIfNeeded();
    if (compare) {
      await expect(page.locator("#compare-week")).toHaveScreenshot(
        "desktop-week-compare-1440.png",
        { maxDiffPixelRatio: 0.01 }
      );
    }

    const productPreview = page.locator("#product-preview");
    await waitForSectionImagesAndFonts(productPreview, { scrollBlock: "start" });
    if (compare) {
      await expect(productPreview).toHaveScreenshot("desktop-product-preview-1440.png", {
        maxDiffPixelRatio: 0.01,
      });
    }

    await page.locator("#chapter-patch").scrollIntoViewIfNeeded();
    await page.getByRole("button", { name: "Attach fix" }).click();
    await page.keyboard.press("Escape");
    if (compare) {
      await expect(page.locator("#chapter-patch")).toHaveScreenshot(
        "desktop-ch4-patch-attached.png",
        { maxDiffPixelRatio: 0.01 }
      );
    }

    await craftStrip.scrollIntoViewIfNeeded();

    await craftStrip.getByRole("button", { name: "Flip card" }).first().click();
    await expect(craftStrip.getByRole("button", { name: "Back to photo" }).first()).toBeVisible();
    await expect
      .poll(() =>
        craftStrip
          .locator(".preserve-3d")
          .first()
          .evaluate((el) => getComputedStyle(el).transform)
      )
      .not.toBe("none");
    if (compare) {
      await expect(craftStrip).toHaveScreenshot("desktop-craft-flipped.png", {
        maxDiffPixelRatio: 0.01,
      });
    }

    const safety = page.locator('section[aria-label="Safety boundary comparison"]');
    await safety.scrollIntoViewIfNeeded();
    if (compare) {
      await expect(safety).toHaveScreenshot("desktop-safety-1440.png", {
        maxDiffPixelRatio: 0.01,
      });
    }

    const privacy = page.locator("#privacy-flow");
    await privacy.scrollIntoViewIfNeeded();
    if (compare) {
      await expect(privacy).toHaveScreenshot("desktop-privacy-1440.png", {
        maxDiffPixelRatio: 0.01,
      });
    }

    const compareTools = page.locator("#compare-tools");
    await compareTools.scrollIntoViewIfNeeded();
    if (compare) {
      await expect(compareTools).toHaveScreenshot("desktop-comparison-1440.png", {
        maxDiffPixelRatio: 0.01,
      });
    }

    const faq = page.locator("#faq");
    await faq.scrollIntoViewIfNeeded();
    if (compare) {
      await expect(faq).toHaveScreenshot("desktop-faq-1440.png", {
        maxDiffPixelRatio: 0.01,
      });
    }

    const footer = page.locator("#landing-footer");
    await footer.scrollIntoViewIfNeeded();
    if (compare) {
      await expect(footer).toHaveScreenshot("desktop-footer-1440.png", {
        maxDiffPixelRatio: 0.01,
      });
    }

    await page.goto("/missing-thread-404", { waitUntil: "networkidle" });
    if (compare) {
      await expect(page).toHaveScreenshot("desktop-404.png", { maxDiffPixelRatio: 0.01 });
    }

    await context.close();
  });

  test("mobile 390x844 hero matches snapshot", async ({ browser }, testInfo) => {
    const compare =
      testInfo.config.updateSnapshots === "all" ||
      testInfo.config.updateSnapshots === "changed" ||
      hasPlatformSnapshots();

    const context = await browser.newContext({
      viewport: { width: 390, height: 844 },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    await page.goto("/", { waitUntil: "networkidle" });
    await page.evaluate(() => document.fonts?.ready);

    if (compare) {
      await expect(page).toHaveScreenshot("mobile-hero-390.png", { maxDiffPixelRatio: 0.01 });
    }
    await context.close();
  });

  test("desktop 1440x900 /app WeekLoom matches snapshot", async ({ browser }, testInfo) => {
    const compare =
      testInfo.config.updateSnapshots === "all" ||
      testInfo.config.updateSnapshots === "changed" ||
      hasPlatformSnapshots();

    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    await page.goto("/app", { waitUntil: "networkidle" });
    await page.getByTestId("week-loom-desktop").waitFor({ state: "visible" });
    await page.evaluate(() => document.fonts?.ready);

    if (compare) {
      await expect(page).toHaveScreenshot("desktop-app-loom-1440.png", { maxDiffPixelRatio: 0.01 });
    }
    await context.close();
  });

  test("desktop 1440x900 /app WeekLoom after scan matches snapshot", async ({
    browser,
  }, testInfo) => {
    const compare =
      testInfo.config.updateSnapshots === "all" ||
      testInfo.config.updateSnapshots === "changed" ||
      hasPlatformSnapshots();

    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    await page.goto("/app", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Scan my week" }).click();
    await expect(page.getByRole("button", { name: "Scan my week" })).toBeEnabled();
    await expect(page.getByTestId("loom-rail")).toContainText("Snags (8)");
    await expect(page.getByTestId("week-loom-desktop").locator("[data-snag-pin]")).toHaveCount(5);
    await page.evaluate(() => {
      window.scrollTo(0, 0);
      return document.fonts?.ready;
    });

    if (compare) {
      await expect(page).toHaveScreenshot("desktop-app-loom-scanned-1440.png", {
        maxDiffPixelRatio: 0.01,
      });
    }
    await context.close();
  });

  test("desktop 1440x900 /app/patch/p_001 matches snapshot", async ({ browser }, testInfo) => {
    const compare =
      testInfo.config.updateSnapshots === "all" ||
      testInfo.config.updateSnapshots === "changed" ||
      hasPlatformSnapshots();

    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    await page.goto("/app", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Scan my week" }).click();
    await expect(page.getByRole("button", { name: "Scan my week" })).toBeEnabled();
    await page.getByRole("button", { name: "Plan fixes" }).click();
    await page.locator('[data-patch-card="p_001"] a').click();
    await expect(page).toHaveURL(/\/app\/patch\/p_001$/);
    await expect(page.getByTestId("stitch-plan")).toBeVisible();
    await expect(page.getByTestId("patch-week-preview")).toBeVisible();
    await page.evaluate(() => {
      window.scrollTo(0, 0);
      return document.fonts?.ready;
    });

    if (compare) {
      await expect(page).toHaveScreenshot("desktop-app-patch-p001-1440.png", {
        maxDiffPixelRatio: 0.01,
      });
    }

    await page.getByTestId("edit-action-btn-p_001_a_1").click();
    await expect(page.getByTestId("action-edit-dialog")).toBeVisible();
    await page.evaluate(() => document.fonts?.ready);

    if (compare) {
      await expect(page).toHaveScreenshot("desktop-app-patch-edit-dialog-1440.png", {
        maxDiffPixelRatio: 0.01,
      });
    }

    await page.keyboard.press("Escape");
    await expect(page.getByTestId("action-edit-dialog")).toHaveCount(0);
    await page.getByTestId("merge-fix-button").click();
    await expect(page.getByTestId("patch-merged-state")).toBeVisible();
    await expect(page.getByTestId("merge-fix-button")).toHaveCount(0);
    await expect(page.getByTestId("patch-week-preview")).toContainText("This fix was merged.");
    await expect(page.getByTestId("patch-week-preview")).not.toContainText(
      /applied or rolled back/i
    );
    await page.evaluate(() => {
      window.scrollTo(0, 0);
      return document.fonts?.ready;
    });

    if (compare) {
      await expect(page).toHaveScreenshot("desktop-app-patch-merged-1440.png", {
        maxDiffPixelRatio: 0.01,
      });
    }
    await context.close();
  });

  test("desktop 1440x900 /app/patch/p_003 rejected merge state matches snapshot", async ({
    browser,
  }, testInfo) => {
    const compare =
      testInfo.config.updateSnapshots === "all" ||
      testInfo.config.updateSnapshots === "changed" ||
      hasPlatformSnapshots();

    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    await page.goto("/app", { waitUntil: "networkidle" });
    await page.getByRole("button", { name: "Scan my week" }).click();
    await expect(page.getByRole("button", { name: "Scan my week" })).toBeEnabled();
    await page.getByRole("button", { name: "Plan fixes" }).click();
    await page.locator('[data-patch-card="p_003"] a').click();
    await expect(page).toHaveURL(/\/app\/patch\/p_003$/);
    await expect(page.getByTestId("stitch-plan")).toBeVisible();
    await expect(page.getByTestId("patch-week-preview")).toBeVisible();

    const blockedBtn = page.getByTestId("merge-fix-button");
    await expect(blockedBtn).toBeDisabled();
    await expect(blockedBtn).toHaveAttribute("aria-disabled", "true");
    await expect(page.getByTestId("merge-approval-needed-reason")).toHaveText(
      "1 approval still needed"
    );
    await blockedBtn.click({ force: true });
    await expect(page.getByTestId("patch-merge-error")).toContainText(
      "Needs your OK: 'Project review, Prof. Mehta' is marked immovable on your calendar. Tick the box on step 1."
    );
    await page.evaluate(() => {
      window.scrollTo(0, 0);
      return document.fonts?.ready;
    });

    if (compare) {
      await expect(page).toHaveScreenshot("desktop-app-patch-rejected-1440.png", {
        maxDiffPixelRatio: 0.01,
      });
    }
    await context.close();
  });

  test("desktop 1440x900 /app/audit hangtag trail matches snapshot", async ({
    browser,
  }, testInfo) => {
    const compare =
      testInfo.config.updateSnapshots === "all" ||
      testInfo.config.updateSnapshots === "changed" ||
      hasPlatformSnapshots();

    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    await page.goto("/app/audit", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { level: 1, name: "Audit trail" })).toBeVisible();
    await expect(page.getByTestId("audit-entries-list")).toBeVisible();
    await page.evaluate(() => {
      window.scrollTo(0, 0);
      return document.fonts?.ready;
    });

    if (compare) {
      await expect(page).toHaveScreenshot("desktop-app-audit-1440.png", {
        maxDiffPixelRatio: 0.01,
      });
    }
    await context.close();
  });

  test("desktop 1440x900 /app/patch/p_missing empty state matches snapshot", async ({
    browser,
  }, testInfo) => {
    const compare =
      testInfo.config.updateSnapshots === "all" ||
      testInfo.config.updateSnapshots === "changed" ||
      hasPlatformSnapshots();

    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    await page.goto("/app/patch/p_missing", { waitUntil: "networkidle" });
    await expect(page.getByTestId("patch-not-found")).toBeVisible();
    await page.evaluate(() => {
      window.scrollTo(0, 0);
      return document.fonts?.ready;
    });

    if (compare) {
      await expect(page).toHaveScreenshot("desktop-app-empty-state-1440.png", {
        maxDiffPixelRatio: 0.01,
      });
    }
    await context.close();
  });

  test("desktop 1440x900 /app offline error banner state matches snapshot", async ({
    browser,
  }, testInfo) => {
    const compare =
      testInfo.config.updateSnapshots === "all" ||
      testInfo.config.updateSnapshots === "changed" ||
      hasPlatformSnapshots();

    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    await page.goto("/app", { waitUntil: "networkidle" });
    await expect(page.getByTestId("loom-workspace")).toBeVisible();
    await context.setOffline(true);
    await expect(page.getByTestId("loom-offline-banner")).toBeVisible();
    await page.evaluate(() => {
      window.scrollTo(0, 0);
      return document.fonts?.ready;
    });

    if (compare) {
      await expect(page).toHaveScreenshot("desktop-app-error-state-1440.png", {
        maxDiffPixelRatio: 0.01,
      });
    }
    await context.setOffline(false);
    await context.close();
  });

  test("desktop 1440x900 /app/settings matches snapshot", async ({ browser }, testInfo) => {
    const compare =
      testInfo.config.updateSnapshots === "all" ||
      testInfo.config.updateSnapshots === "changed" ||
      hasPlatformSnapshots();

    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    await page.goto("/app/settings", { waitUntil: "networkidle" });
    await expect(page.getByTestId("settings-form")).toBeVisible();
    await page.evaluate(() => {
      window.scrollTo(0, 0);
      return document.fonts?.ready;
    });

    if (compare) {
      await expect(page).toHaveScreenshot("desktop-app-settings-1440.png", {
        maxDiffPixelRatio: 0.01,
      });
    }
    await context.close();
  });
});
