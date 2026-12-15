import { expect, test } from "./fixtures";

const axeScriptPath = require.resolve("axe-core/axe.min.js");

async function waitForHeroSettled(page: import("@playwright/test").Page) {
  await page.evaluate(() => document.fonts?.ready);
  await page.locator('[data-kinetic-scope="hero"] .kinetic-word').first().waitFor({
    state: "visible",
  });
}

test.describe("C5 Product preview and final landing gate", () => {
  test("product preview browser frame has accessible 3-tab roving tablist, lazy picture formats, meaningful alt without 'screenshot', and pointer-only scroll zoom <= 1.03", async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await page.goto("/", { waitUntil: "networkidle" });
    await waitForHeroSettled(page);

    const section = page.locator("#product-preview");
    await section.scrollIntoViewIfNeeded();
    await expect(section).toBeVisible();
    await expect(section.getByText("The app running on the sample week.")).toBeVisible();

    const tablist = section.getByRole("tablist");
    await expect(tablist).toBeVisible();
    const tabs = tablist.getByRole("tab");
    await expect(tabs).toHaveCount(3);
    await expect(tabs.nth(0)).toHaveText("Week Loom");
    await expect(tabs.nth(1)).toHaveText("Fix review");
    await expect(tabs.nth(2)).toHaveText("Audit trail");

    // Roving tabindex initial state
    await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");
    await expect(tabs.nth(0)).toHaveAttribute("tabindex", "0");
    await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "false");
    await expect(tabs.nth(1)).toHaveAttribute("tabindex", "-1");
    await expect(tabs.nth(2)).toHaveAttribute("aria-selected", "false");
    await expect(tabs.nth(2)).toHaveAttribute("tabindex", "-1");

    // Keyboard navigation: ArrowRight, End, Home, ArrowLeft
    await tabs.nth(0).focus();
    await page.keyboard.press("ArrowRight");
    await expect(tabs.nth(1)).toBeFocused();
    await expect(tabs.nth(1)).toHaveAttribute("aria-selected", "true");
    await expect(tabs.nth(1)).toHaveAttribute("tabindex", "0");
    await expect(tabs.nth(0)).toHaveAttribute("tabindex", "-1");

    await page.keyboard.press("End");
    await expect(tabs.nth(2)).toBeFocused();
    await expect(tabs.nth(2)).toHaveAttribute("aria-selected", "true");

    await page.keyboard.press("Home");
    await expect(tabs.nth(0)).toBeFocused();
    await expect(tabs.nth(0)).toHaveAttribute("aria-selected", "true");

    await page.keyboard.press("ArrowLeft");
    await expect(tabs.nth(2)).toBeFocused();
    await expect(tabs.nth(2)).toHaveAttribute("aria-selected", "true");

    // Verify all 3 tabpanels link via aria-controls, render <picture> with AVIF/WebP/PNG, explicit width/height, loading="lazy", and meaningful alt (never "screenshot")
    for (let i = 0; i < 3; i += 1) {
      await tabs.nth(i).click();
      const panelId = await tabs.nth(i).getAttribute("aria-controls");
      expect(panelId).toBeTruthy();
      const panel = page.locator(`#${panelId}`);
      await expect(panel).toBeVisible();
      await expect(panel).toHaveAttribute("role", "tabpanel");

      const picture = panel.locator("picture");
      await expect(picture.locator('source[type="image/avif"]')).toHaveCount(1);
      await expect(picture.locator('source[type="image/webp"]')).toHaveCount(1);

      const img = picture.locator("img");
      await expect(img).toHaveAttribute("width", "1440");
      await expect(img).toHaveAttribute("height", "900");
      await expect(img).toHaveAttribute("loading", "lazy");
      const alt = (await img.getAttribute("alt")) ?? "";
      expect(alt.length).toBeGreaterThan(25);
      expect(alt.toLowerCase()).not.toContain("screenshot");
      await expect
        .poll(() => img.evaluate((el) => (el as HTMLImageElement).naturalWidth))
        .toBeGreaterThan(0);
    }

    // Scroll-linked zoom stays strictly in [1, 1.03] on pointer desktop
    const zoomScale = await section.locator("[data-preview-zoom='true']").evaluate((el) => {
      const m = new DOMMatrix(getComputedStyle(el).transform);
      return Number(m.a.toFixed(4));
    });
    expect(zoomScale).toBeGreaterThanOrEqual(1);
    expect(zoomScale).toBeLessThanOrEqual(1.031);

    await context.close();

    // Reduced motion: zoom stays fixed at 1
    const reducedContext = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    const reducedPage = await reducedContext.newPage();
    await reducedPage.goto("/", { waitUntil: "networkidle" });
    const reducedSection = reducedPage.locator("#product-preview");
    await reducedSection.scrollIntoViewIfNeeded();
    const reducedScale = await reducedSection
      .locator("[data-preview-zoom='true']")
      .evaluate((el) => {
        const m = new DOMMatrix(getComputedStyle(el).transform);
        return Number(m.a.toFixed(4));
      });
    expect(reducedScale).toBe(1);
    await reducedContext.close();
  });

  test("final landing gate: axe zero serious/moderate across tabs at 1440 & 390, link check, and image transfer budget <= 800 KB", async ({
    browser,
    request,
  }) => {
    for (const vp of [
      { width: 1440, height: 900, label: "1440" },
      { width: 390, height: 844, label: "390" },
    ]) {
      const context = await browser.newContext({
        viewport: { width: vp.width, height: vp.height },
      });
      const page = await context.newPage();

      let imageBytes = 0;
      const imageEntries: Array<{ url: string; bytes: number }> = [];
      page.on("response", async (res) => {
        const ct = res.headers()["content-type"] ?? "";
        const url = res.url();
        if (
          res.status() === 200 &&
          (ct.startsWith("image/") || /\.(avif|webp|png|jpe?g)(\?|$)/i.test(url))
        ) {
          try {
            const buf = await res.body();
            imageBytes += buf.byteLength;
            imageEntries.push({ url, bytes: buf.byteLength });
          } catch {
            // Ignore aborted body reads on teardown
          }
        }
      });

      await page.goto("/", { waitUntil: "networkidle" });
      await waitForHeroSettled(page);

      // Scroll cleanly down to the footer so all lazy images load
      const maxY = await page.evaluate(() =>
        Math.max(0, document.documentElement.scrollHeight - window.innerHeight)
      );
      for (const ratio of [0.2, 0.4, 0.6, 0.8, 1]) {
        await page.evaluate(
          (y) => window.scrollTo({ top: y, behavior: "instant" as ScrollBehavior }),
          Math.round(maxY * ratio)
        );
        await page.waitForTimeout(120);
      }

      // Click through all 3 preview tabs so all tab states are checked by axe
      const preview = page.locator("#product-preview");
      await preview.scrollIntoViewIfNeeded();
      await page.addScriptTag({ path: axeScriptPath });

      const tabs = preview.getByRole("tablist").getByRole("tab");
      for (let i = 0; i < 3; i += 1) {
        await tabs.nth(i).click();
        const violations = await page.evaluate(async () => {
          const win = window as unknown as {
            axe: {
              run: (
                ctx?: Document,
                opts?: { runOnly?: { type: string; values: string[] } }
              ) => Promise<{
                violations: Array<{ id: string; impact?: string; nodes: Array<{ html: string }> }>;
              }>;
            };
          };
          const res = await win.axe.run(document, {
            runOnly: {
              type: "tag",
              values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"],
            },
          });
          return res.violations.filter(
            (v) => v.impact === "moderate" || v.impact === "serious" || v.impact === "critical"
          );
        });
        expect(violations, `Axe issue on tab ${i} at ${vp.label}px`).toEqual([]);
      }

      // 390px horizontal overflow check
      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth
      );
      expect(overflow, `Horizontal overflow at ${vp.label}px`).toBeLessThanOrEqual(0);

      // Total landing image transfer budget <= 800 KB
      const kb = Math.round((imageBytes / 1024) * 10) / 10;
      console.log(
        `[landing-image-budget] viewport=${vp.label}px total=${kb}KB (${imageEntries.length} images)`
      );
      expect(
        imageBytes,
        `Landing images at ${vp.label}px exceeded 800 KB (${kb} KB)`
      ).toBeLessThanOrEqual(800 * 1024);

      // Link check on 1440px: every internal route returns 200, every anchor target exists in DOM,
      // and every external link points to the expected GitHub/docs/LICENSE/CREDITS URL.
      if (vp.width === 1440) {
        const hrefs = await page.evaluate(() =>
          Array.from(document.querySelectorAll<HTMLAnchorElement>("a[href]")).map(
            (a) => a.getAttribute("href") ?? ""
          )
        );
        const uniqueHrefs = Array.from(new Set(hrefs));
        const allowedExternal = new Set([
          "https://github.com/Pawanrudupa/Lifelint",
          "https://github.com/Pawanrudupa/Lifelint/tree/main/docs",
          "https://github.com/Pawanrudupa/Lifelint/blob/main/LICENSE",
          "https://github.com/Pawanrudupa/Lifelint/blob/main/CREDITS.md",
        ]);

        for (const href of uniqueHrefs) {
          if (href.startsWith("#")) {
            const targetExists = await page.evaluate(
              (id) => Boolean(document.getElementById(id)),
              href.slice(1)
            );
            expect(targetExists, `Anchor target ${href} missing in DOM`).toBe(true);
          } else if (href.startsWith("/")) {
            const res = await request.get(href);
            expect(res.status(), `Internal link ${href} failed`).toBe(200);
          } else {
            expect(allowedExternal.has(href), `Unexpected external href: ${href}`).toBe(true);
          }
        }
      }

      await context.close();
    }
  });
});
