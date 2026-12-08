import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import {
  assertLegibleAndNoOverflow,
  runAxeCheck,
  scanPlanAndOpenPatch,
} from "./helpers/merge-flow";

async function maybeSaveScreenshot(page: Page, filename: string): Promise<void> {
  const shotDir = process.env.LIFELINT_SCREENSHOTS_DIR;
  if (!shotDir) return;
  fs.mkdirSync(shotDir, { recursive: true });
  await page.screenshot({ path: path.join(shotDir, filename), fullPage: true });
}

test.describe("Audit trail (/app/audit) fixture workflow and accessibility", () => {
  test("displays honest sample status, hangtag cards, actor radiogroup, debounced search, needs-attention toggle, technical details, and patch deep links", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.emulateMedia({ reducedMotion: "reduce" });

    // Merge Fix 1 first so we can verify the deep-link back into /app/audit?patch=p_001.
    await scanPlanAndOpenPatch(page, "p_001");
    await page.getByTestId("merge-fix-button").click();
    await expect(page.getByTestId("patch-merged-state")).toBeVisible({ timeout: 10_000 });

    const auditDeepLink = page
      .getByTestId("patch-merged-state")
      .getByRole("link", { name: "View audit trail" });
    await expect(auditDeepLink).toHaveAttribute("href", "/app/audit?patch=p_001");
    await auditDeepLink.click();
    await expect(page).toHaveURL(/\/app\/audit\?patch=p_001$/);

    // Single h1, single main landmark, honest sample summary + sandbox note, never "Chain verified".
    await expect(page.locator("main")).toHaveCount(1);
    await expect(page.getByRole("heading", { level: 1 })).toHaveCount(1);
    await expect(page.getByRole("heading", { level: 1, name: "Audit trail" })).toBeVisible();
    await expect(page.getByTestId("audit-chain-banner")).toHaveAttribute(
      "data-chain-status",
      "sample"
    );
    await expect(page.getByTestId("audit-chain-summary")).toHaveText(
      "Sample data. This chain is not verified."
    );
    await expect(page.getByTestId("audit-chain-banner")).toContainText(
      "Sandbox: nothing real is changed or sent."
    );
    await expect(page.getByText("Chain verified")).toHaveCount(0);

    // Patch deep-link filter chip + Clear filter behavior.
    await expect(page.getByTestId("audit-patch-filter-bar")).toBeVisible();
    const filteredList = page.getByTestId("audit-entries-list");
    await expect(filteredList).toBeVisible();
    const filteredCount = await filteredList.locator("li").count();
    expect(filteredCount).toBeGreaterThan(0);

    const liveCount = page.getByTestId("audit-result-count");
    await expect(liveCount).toHaveAttribute("aria-live", "polite");
    await expect(liveCount).toHaveText(
      `${filteredCount} ${filteredCount === 1 ? "entry" : "entries"} shown`
    );

    await maybeSaveScreenshot(page, "b13b-audit-filtered-1440.png");

    await page.getByTestId("audit-clear-patch-filter").click();
    await expect(page).toHaveURL(/\/app\/audit$/);
    await expect(page.getByTestId("audit-patch-filter-bar")).toHaveCount(0);

    const allCards = page.getByTestId("audit-entries-list").locator("li");
    const totalCount = await allCards.count();
    expect(totalCount).toBeGreaterThan(filteredCount);
    await expect(liveCount).toHaveText(`${totalCount} entries shown`);

    // Strictly ordered newest-first by seq, with body copy >= 15px and mono labels >= 12px.
    const seqOrderAndTypography = await page.evaluate(() => {
      const items = Array.from(
        document.querySelectorAll<HTMLLIElement>('[data-testid="audit-entries-list"] > li')
      );
      const seqs = items.map((li) => Number(li.getAttribute("data-audit-seq")));
      const sortedOk = seqs.every((seq, idx) => idx === 0 || seqs[idx - 1]! > seq);

      const badBodySizes: number[] = [];
      for (const li of items) {
        const heading = li.querySelector("h2");
        const detail = li.querySelector("p");
        if (heading) {
          const px = parseFloat(getComputedStyle(heading).fontSize);
          if (px < 15) badBodySizes.push(px);
        }
        if (detail) {
          const px = parseFloat(getComputedStyle(detail).fontSize);
          if (px < 15) badBodySizes.push(px);
        }
      }
      return { sortedOk, badBodySizes };
    });
    expect(seqOrderAndTypography.sortedOk).toBe(true);
    expect(seqOrderAndTypography.badBodySizes).toEqual([]);

    // Blocked / suspicious entries render crimson styling paired with the knot icon + text label.
    const suspiciousCard = page.locator('[data-audit-event="extractor.suspicious"]').first();
    await expect(suspiciousCard).toBeVisible();
    await expect(suspiciousCard).toHaveClass(/audit-hangtag-blocked/);
    await expect(suspiciousCard).toContainText("Blocked — Reader");
    await expect(suspiciousCard.locator("svg")).toHaveCount(1);

    // Every card has exactly one actor/category tag and no unlabelled top-right <time> element;
    // the only displayed time is the labelled timestamp inside the detail line.
    const cardTagAndTimeCheck = await page.evaluate(() => {
      const items = Array.from(
        document.querySelectorAll<HTMLLIElement>('[data-testid="audit-entries-list"] > li')
      );
      const issues: string[] = [];
      for (const li of items) {
        const seq = li.getAttribute("data-audit-seq");
        const tags = li.querySelectorAll('[data-testid="audit-entry-tag"]');
        if (tags.length !== 1) {
          issues.push(`seq ${seq}: expected 1 tag, got ${tags.length}`);
        }
        const tagText = tags[0]?.textContent?.trim() ?? "";
        if (!/(You|System|Reader|Policy|Executor)/.test(tagText)) {
          issues.push(`seq ${seq}: tag missing readable actor name ("${tagText}")`);
        }
        const timeEls = li.querySelectorAll("time");
        if (timeEls.length !== 0) {
          issues.push(`seq ${seq}: unexpected unlabelled <time> element`);
        }
        const detailText = li.querySelector("p")?.textContent ?? "";
        if (!detailText.includes("recorded at")) {
          issues.push(`seq ${seq}: detail missing labelled recorded-at time`);
        }
      }
      return issues;
    });
    expect(cardTagAndTimeCheck).toEqual([]);

    // Technical details starts collapsed and expands on button click with fingerprint & raw event.
    const firstSeq = await allCards.first().getAttribute("data-audit-seq");
    expect(firstSeq).toBeTruthy();
    const techBtn = page.getByTestId(`audit-tech-toggle-${firstSeq}`);
    await expect(techBtn).toHaveAttribute("aria-expanded", "false");
    await expect(page.getByTestId(`audit-tech-panel-${firstSeq}`)).toHaveCount(0);
    await techBtn.click();
    await expect(techBtn).toHaveAttribute("aria-expanded", "true");
    const techPanel = page.getByTestId(`audit-tech-panel-${firstSeq}`);
    await expect(techPanel).toBeVisible();
    await expect(techPanel).toContainText("Entry fingerprint");
    await expect(techPanel).toContainText("Previous fingerprint");
    await expect(techPanel).toContainText(`#${firstSeq}`);

    // Never expose raw emails or ISO timestamps in card headlines/details.
    await expect(filteredList).not.toContainText(/@/);
    await expect(filteredList).not.toContainText(/2026-\d{2}-\d{2}T/);

    // Actor radiogroup: counts + keyboard ArrowRight/ArrowLeft navigation.
    const radiogroup = page.getByTestId("audit-actor-radiogroup");
    await expect(radiogroup).toHaveAttribute("role", "radiogroup");
    const allChip = page.getByTestId("audit-actor-chip-all");
    const youChip = page.getByTestId("audit-actor-chip-user");
    const policyChip = page.getByTestId("audit-actor-chip-policy");
    await expect(allChip).toHaveAttribute("aria-checked", "true");
    await allChip.focus();
    await page.keyboard.press("ArrowRight");
    await expect(youChip).toHaveAttribute("aria-checked", "true");
    await expect(youChip).toBeFocused();
    await policyChip.click();
    await expect(policyChip).toHaveAttribute("aria-checked", "true");
    await allChip.click();

    // Debounced search searches rendered title & detail only (no raw event keys).
    const searchInput = page.getByLabel("Search audit trail");
    await searchInput.fill("extractor.suspicious");
    await expect(page.getByTestId("audit-filtered-empty")).toBeVisible();
    await page.getByTestId("audit-reset-filters").click();
    await expect(allCards.first()).toBeVisible();

    await searchInput.fill("Neha Sharma");
    await expect(liveCount).not.toHaveText(`${totalCount} entries shown`);
    await expect(page.getByTestId("audit-entries-list")).toContainText("Neha Sharma");
    await page.getByTestId("audit-reset-filters").click();

    // Needs attention toggle isolates suspicious/blocked entries cleanly.
    const attentionToggle = page.getByTestId("audit-needs-attention-toggle");
    await attentionToggle.click();
    await expect(attentionToggle).toHaveAttribute("aria-pressed", "true");
    await expect(page.getByTestId("audit-entries-list")).toContainText("Blocked");
    await attentionToggle.click();
    await expect(attentionToggle).toHaveAttribute("aria-pressed", "false");

    await runAxeCheck(page);
    await assertLegibleAndNoOverflow(page);
    await maybeSaveScreenshot(page, "b13b-audit-sample-1440.png");

    // Verify 1024px tablet and 390px mobile reduced-motion layouts without overflow or axe issues.
    await page.setViewportSize({ width: 1024, height: 768 });
    await runAxeCheck(page);
    await assertLegibleAndNoOverflow(page);
    await maybeSaveScreenshot(page, "b13b-audit-sample-1024.png");

    await page.setViewportSize({ width: 390, height: 844 });
    await runAxeCheck(page);
    await assertLegibleAndNoOverflow(page);
    await maybeSaveScreenshot(page, "b13b-audit-sample-390.png");

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });
});
