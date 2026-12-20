import { expect, type Page } from "@playwright/test";
import { expectNoSeriousAxeViolations } from "./axe-sweep";

export interface MergeFlowObservations {
  mode: "fixture" | "live";
  hasSampleBadge: boolean;
  initialScoreLabel: string | null;
  mergedScoreLabel: string | null;
  mergeAnnouncement: string;
  mergedLiveRegionCount: number;
  mergedToastCount: number;
  healedKnotCount: number;
  nextFixHref: string | null;
  nextFixText: string;
  nextFixPosition: string;
  nextFixVerification: string;
  nextFixPreviewHeadline: string;
  nextFixAssumptionCount: number;
  supersededHeading: string;
  supersededNextHref: string | null;
  loomSummaryCareLabel: string;
  cardIdsAfterReplan: Array<string | null>;
  positionsAfterReplan: string[];
}

export async function runAxeCheck(page: Page, label = "merge-flow"): Promise<void> {
  await expectNoSeriousAxeViolations(page, label);
}

export async function assertLegibleAndNoOverflow(page: Page): Promise<void> {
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

export async function scanPlanAndOpenPatch(page: Page, patchId: string): Promise<void> {
  await page.goto("/app", { waitUntil: "networkidle" });
  await expect(page.getByText("THE LOOM · NOT SCANNED YET")).toBeVisible();

  await page.getByRole("button", { name: "Scan my week" }).click();
  await expect(page.getByRole("button", { name: "Scan my week" })).toBeEnabled({ timeout: 15_000 });
  await expect(page.getByTestId("loom-rail")).toContainText("Snags (8)");

  await page.getByRole("button", { name: "Plan fixes" }).click();
  await expect(page.getByTestId("fixes-ready-section")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("[data-patch-card]")).toHaveCount(5);

  await page.locator(`[data-patch-card="${patchId}"] a`).click();
  await expect(page).toHaveURL(new RegExp(`/app/patch/${patchId}$`), { timeout: 10_000 });
  await expect(page.getByTestId("stitch-plan")).toBeVisible();
  await expect(page.getByTestId("patch-week-preview")).toBeVisible({ timeout: 15_000 });
}

export async function runCanonicalMergeAndReplanFlow(
  page: Page,
  options: { mode: "fixture" | "live"; baseUrl?: string }
): Promise<MergeFlowObservations> {
  const url = (p: string) => (options.baseUrl ? `${options.baseUrl}${p}` : p);
  const waitApiResponse = (pattern: string) =>
    options.mode === "live"
      ? page.waitForResponse((res) => res.url().includes(pattern) && res.status() === 200, {
          timeout: 15_000,
        })
      : Promise.resolve(null);

  await page.goto(url("/app"), { waitUntil: "networkidle" });
  await expect(page.getByText("THE LOOM · NOT SCANNED YET")).toBeVisible();
  await expect(page.locator("header").getByText("Sandbox", { exact: true })).toBeVisible();
  const hasSampleBadge =
    (await page.locator("header").getByText("Sample data", { exact: true }).count()) > 0;

  await page.getByRole("button", { name: "Scan my week" }).click();
  await expect(page.getByRole("button", { name: "Scan my week" })).toBeEnabled({ timeout: 15_000 });
  await expect(page.getByText("8 OPEN SNAGS · 0 FIXES READY")).toBeVisible();
  const initialScoreLabel = await page
    .locator("header")
    .getByLabel(/Week health:/)
    .getAttribute("aria-label");

  await page.getByRole("button", { name: "Plan fixes" }).click();
  await expect(page.getByTestId("fixes-ready-section")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("[data-patch-card]")).toHaveCount(5);

  // Visit p_002 briefly so it exists in SPA history before p_001 supersedes it
  await Promise.all([
    waitApiResponse("/api/patches/p_002"),
    waitApiResponse("/api/patches/p_002/preview"),
    waitApiResponse("/api/loom"),
    waitApiResponse("/api/score"),
    waitApiResponse("/api/patches"),
    waitApiResponse("/api/audit"),
    page.locator('[data-patch-card="p_002"] a').click(),
  ]);
  await expect(page).toHaveURL(/\/app\/patch\/p_002$/, { timeout: 10_000 });
  await expect(page.getByTestId("patch-week-preview")).toBeVisible({ timeout: 15_000 });
  await Promise.all([
    waitApiResponse("/api/loom"),
    waitApiResponse("/api/score"),
    waitApiResponse("/api/patches"),
    waitApiResponse("/api/audit"),
    page.locator("header").getByRole("link", { name: "Back to the week" }).click(),
  ]);
  await expect(page).toHaveURL(/\/app$/, { timeout: 10_000 });
  await expect(page.getByTestId("fixes-ready-section")).toBeVisible({ timeout: 15_000 });

  await Promise.all([
    waitApiResponse("/api/patches/p_001"),
    waitApiResponse("/api/patches/p_001/preview"),
    waitApiResponse("/api/loom"),
    waitApiResponse("/api/score"),
    waitApiResponse("/api/patches"),
    waitApiResponse("/api/audit"),
    page.locator('[data-patch-card="p_001"] a').click(),
  ]);
  await expect(page).toHaveURL(/\/app\/patch\/p_001$/, { timeout: 10_000 });
  await expect(page.getByTestId("patch-week-preview")).toBeVisible({ timeout: 15_000 });

  const mergeBtn = page.getByTestId("merge-fix-button");
  await expect(mergeBtn).toHaveText("Merge fix");
  await expect(mergeBtn).toBeEnabled();
  await expect(mergeBtn).toHaveAttribute("aria-busy", "false");

  await mergeBtn.click();
  await expect(page.getByTestId("merge-fix-button")).toHaveText("Merging...");
  await expect(page.getByTestId("merge-fix-button")).toBeDisabled();
  await expect(page.getByTestId("merge-fix-button")).toHaveAttribute("aria-busy", "true");

  const mergedState = page.getByTestId("patch-merged-state");
  await expect(mergedState).toBeVisible({ timeout: 10_000 });

  // Button is completely replaced by Merged state (no disabled Merge button lingering)
  await expect(page.getByRole("button", { name: /merg/i })).toHaveCount(0);

  // Single aria-live announcement in main and no duplicate toast
  const liveStatus = page.getByTestId("merge-live-status");
  await expect(liveStatus).toHaveText("Merged. Your week now has 2 fewer snags. Score 43 to 67.");
  const mergeAnnouncement = (await liveStatus.innerText()).trim();
  const mergedLiveRegionCount = await page
    .locator('main [role="status"], main [aria-live], [data-testid="app-toast"]')
    .count();
  expect(mergedLiveRegionCount).toBe(1);
  const mergedToastCount = await page.getByTestId("app-toast").count();
  expect(mergedToastCount).toBe(0);

  // Merged Week preview panel shows "This fix was merged." and the "After" week (never "applied or rolled back")
  const previewPanel = page.getByTestId("patch-week-preview");
  await expect(previewPanel).toBeVisible();
  await expect(previewPanel).toContainText("This fix was merged.");
  await expect(previewPanel).toContainText("After this fix");
  await expect(previewPanel).not.toContainText(/applied or rolled back/i);
  await expect(page.getByTestId("preview-toggle-before")).toHaveCount(0);

  const mergedScoreLabel = await page
    .locator("header")
    .getByLabel(/Week health:/)
    .getAttribute("aria-label");
  expect(mergedScoreLabel).toBe("Week health: 67 out of 100");

  const healedKnotCount = await page.locator('[data-stitch-healed="true"]').count();
  expect(healedKnotCount).toBe(2);

  // Next fix in queue is the primary CTA
  const nextFixLink = page.getByTestId("merge-next-fix-link");
  await expect(nextFixLink).toBeVisible();
  const nextFixHref = await nextFixLink.getAttribute("href");
  const nextFixText = (await nextFixLink.innerText()).trim();
  expect(nextFixHref).toBe("/app/patch/p_006");
  expect(nextFixText).toContain("Fix 1 of 4");

  await Promise.all([
    waitApiResponse("/api/patches/p_006"),
    waitApiResponse("/api/patches/p_006/preview"),
    waitApiResponse("/api/loom"),
    waitApiResponse("/api/score"),
    waitApiResponse("/api/patches"),
    waitApiResponse("/api/audit"),
    nextFixLink.click(),
  ]);
  await expect(page).toHaveURL(/\/app\/patch\/p_006$/, { timeout: 10_000 });
  await expect(page.getByTestId("stitch-plan")).toBeVisible();
  await expect(page.getByTestId("patch-week-preview")).toBeVisible({ timeout: 15_000 });

  const nextFixPosition = (await page.getByTestId("patch-page-position").innerText()).trim();
  const nextFixVerification = (
    (await page.getByTestId("patch-verification-label").textContent()) ?? ""
  )
    .replace(/\s+/g, " ")
    .trim();
  const nextFixPreviewHeadline = (
    await page.getByTestId("preview-score-headline").innerText()
  ).trim();
  const nextFixAssumptionCount = await page.getByTestId("preview-plan-assumption").count();
  expect(nextFixPosition).toBe("Fix 1 of 4");
  expect(nextFixVerification).toContain(
    "Fix 1 of 4. Tested on a copy of your week: fixes 2, creates 0 new problems. Score 67 to 85."
  );
  expect(nextFixPreviewHeadline).toBe("On your current week, this fix alone: score 67 to 85.");
  expect(nextFixAssumptionCount).toBe(0);

  // Navigate via browser Back history to p_002 (wait for all named responses and concrete UI states)
  await Promise.all([
    waitApiResponse("/api/patches/p_001"),
    waitApiResponse("/api/loom"),
    waitApiResponse("/api/score"),
    waitApiResponse("/api/patches"),
    waitApiResponse("/api/audit"),
    page.goBack(),
  ]);
  await expect(page).toHaveURL(/\/app\/patch\/p_001$/);
  await expect(page.getByTestId("patch-merged-state")).toBeVisible();

  await Promise.all([
    waitApiResponse("/api/loom"),
    waitApiResponse("/api/score"),
    waitApiResponse("/api/patches"),
    waitApiResponse("/api/audit"),
    page.goBack(),
  ]);
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByTestId("fixes-ready-section")).toBeVisible();

  await Promise.all([
    waitApiResponse("/api/patches/p_002"),
    waitApiResponse("/api/loom"),
    waitApiResponse("/api/score"),
    waitApiResponse("/api/patches"),
    waitApiResponse("/api/audit"),
    page.goBack(),
  ]);
  await expect(page).toHaveURL(/\/app\/patch\/p_002$/);
  await expect(page.getByTestId("patch-superseded")).toBeVisible();

  const supersededNotice = page.getByTestId("patch-superseded");
  await expect(supersededNotice).toBeVisible();
  const supersededHeading = (await page.locator("main h1").innerText()).trim();
  expect(supersededHeading).toBe("This fix was replaced by a new plan");
  await expect(page.getByTestId("stitch-plan")).toHaveCount(0);
  const supersededNextHref = await page
    .getByTestId("superseded-next-fix-link")
    .getAttribute("href");
  expect(supersededNextHref).toBe("/app/patch/p_006");

  // Returning to /app via link shows the replanned queue p_006..p_009 in plan order and score 67
  await Promise.all([
    waitApiResponse("/api/loom"),
    waitApiResponse("/api/score"),
    waitApiResponse("/api/patches"),
    waitApiResponse("/api/audit"),
    page.getByRole("link", { name: "Back to Week Loom" }).click(),
  ]);
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByTestId("fixes-ready-section")).toBeVisible();
  const loomSummaryCareLabel = (
    await page.getByText("6 OPEN SNAGS · 4 FIXES READY").innerText()
  ).trim();
  const cardIdsAfterReplan = await page
    .locator("[data-patch-card]")
    .evaluateAll((els) => els.map((el) => el.getAttribute("data-patch-card")));
  const positionsAfterReplan = await page
    .locator('[data-testid^="patch-card-position-"]')
    .allInnerTexts();
  expect(cardIdsAfterReplan).toEqual(["p_006", "p_007", "p_008", "p_009"]);
  expect(positionsAfterReplan).toEqual(["Fix 1 of 4", "Fix 2 of 4", "Fix 3 of 4", "Fix 4 of 4"]);

  return {
    mode: options.mode,
    hasSampleBadge,
    initialScoreLabel,
    mergedScoreLabel,
    mergeAnnouncement,
    mergedLiveRegionCount,
    mergedToastCount,
    healedKnotCount,
    nextFixHref,
    nextFixText,
    nextFixPosition,
    nextFixVerification,
    nextFixPreviewHeadline,
    nextFixAssumptionCount,
    supersededHeading,
    supersededNextHref,
    loomSummaryCareLabel,
    cardIdsAfterReplan,
    positionsAfterReplan,
  };
}
