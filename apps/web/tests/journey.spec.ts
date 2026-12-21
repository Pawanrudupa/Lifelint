import path from "node:path";
import { expect, expectErrors, test, type Page } from "./fixtures";

const axeScriptPath = path.join(__dirname, "..", "node_modules", "axe-core", "axe.min.js");

async function waitForScrollAndTrackSettled(page: Page, targetSelector?: string): Promise<void> {
  await page.evaluate(
    (sel) =>
      new Promise<void>((resolve) => {
        let lastY = window.scrollY;
        let lastLeft = sel ? (document.querySelector(sel)?.getBoundingClientRect().left ?? 0) : 0;
        let stableFrames = 0;
        const step = () => {
          const curY = window.scrollY;
          const curLeft = sel
            ? (document.querySelector(sel)?.getBoundingClientRect().left ?? 0)
            : 0;
          if (Math.abs(curY - lastY) < 0.5 && Math.abs(curLeft - lastLeft) < 0.5) {
            stableFrames += 1;
            if (stableFrames >= 4) {
              resolve();
              return;
            }
          } else {
            stableFrames = 0;
          }
          lastY = curY;
          lastLeft = curLeft;
          requestAnimationFrame(step);
        };
        requestAnimationFrame(step);
      }),
    targetSelector ?? null
  );
}

async function waitForHeroSettled(page: Page): Promise<void> {
  await expect(page.getByText("Threading your week")).toHaveCount(0, { timeout: 5000 });
  await page.evaluate(() => document.fonts?.ready);
  await expect
    .poll(async () =>
      page
        .locator("[data-kinetic-scope='hero'] .kinetic-word")
        .evaluateAll((els) => els.every((el) => getComputedStyle(el).opacity === "1"))
    )
    .toBe(true);
}

async function jumpAndWaitForChapter(
  page: Page,
  buttonLabel: string,
  expectedStep: RegExp,
  targetSelector?: string
): Promise<void> {
  const topNav = page.locator('nav[aria-label="Story chapters"]');
  await topNav.getByRole("button", { name: buttonLabel }).click();
  await expect(topNav.locator('button[aria-current="step"]')).toContainText(expectedStep);
  await waitForScrollAndTrackSettled(page, targetSelector);
}

test.describe("Lifelint landing journey smoke & accessibility suite", () => {
  test("desktop 1440x900 interactions, flip cards, ledger strip, and zero console errors", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/", { waitUntil: "networkidle" });
    await waitForHeroSettled(page);

    // Top marquee ticker ribbon + floating pill header
    await expect(page.getByText("LIFELINT · YOUR LIFE, LINTED").first()).toBeVisible();
    const topNav = page.locator('nav[aria-label="Story chapters"]');
    await expect(topNav).toBeVisible();

    // Single main landmark + unobstructed Hero CTA
    const hero = page.locator("main section").first();
    await expect(page.locator("main")).toHaveCount(1);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      "Your promises are threads."
    );
    await expect(hero.getByLabel("Week health: 43 out of 100")).toBeVisible();
    await expect(page.locator("canvas")).toBeVisible();

    // Ensure Hero studio craft photograph loads cleanly
    const heroImgBroken = await hero
      .locator("img")
      .evaluateAll((imgs) =>
        imgs
          .filter(
            (img) =>
              !(img as HTMLImageElement).complete || (img as HTMLImageElement).naturalWidth === 0
          )
          .map((img) => img.getAttribute("src"))
      );
    expect(heroImgBroken).toEqual([]);

    // Confirm header "Open the Loom" CTA matches Hero primary CTA style (apricot fill, ink text, ink border)
    const headerCta = page.locator("header").getByRole("link", { name: "Open the Loom" });
    const heroCta = hero.getByRole("link", { name: "Open the Loom" });
    const headerCtaStyle = await headerCta.evaluate((el) => {
      const s = getComputedStyle(el);
      return {
        bg: s.backgroundColor,
        color: s.color,
        border: s.borderTopColor,
        shadow: s.boxShadow,
      };
    });
    const heroCtaStyle = await heroCta.evaluate((el) => {
      const s = getComputedStyle(el);
      return {
        bg: s.backgroundColor,
        color: s.color,
        border: s.borderTopColor,
        shadow: s.boxShadow,
      };
    });
    expect(headerCtaStyle).toEqual(heroCtaStyle);
    expect(headerCtaStyle.bg).toBe("rgb(247, 169, 108)");
    expect(headerCtaStyle.color).toBe("rgb(31, 24, 21)");

    // Confirm top nav bar never overlaps Hero primary CTA
    const navBox = await page.locator("header").boundingBox();
    const heroCtaBox = await heroCta.boundingBox();
    expect(navBox).not.toBeNull();
    expect(heroCtaBox).not.toBeNull();
    if (navBox && heroCtaBox) {
      expect(heroCtaBox.y).toBeGreaterThan(navBox.y + navBox.height);
    }

    // Sample-week ledger contrast strip (light paper, not dark) + toggle
    const ledger = page.locator('section[aria-label="Sample week ledger"]');
    const ledgerBg = await ledger
      .locator(".ledger-grid")
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(ledgerBg).toBe("rgb(253, 252, 247)");
    await expect(ledger.getByText("SAMPLE WEEK · DEC 01")).toBeVisible();
    await expect(ledger.locator('[data-stat-visual="true"]').first()).toHaveText("43 → 100");
    await ledger.getByRole("button", { name: "Before scan" }).click();
    await expect(ledger.getByText("Starting week health")).toBeVisible();
    await ledger.getByRole("button", { name: "After fixes" }).click();
    await expect(ledger.locator('[data-stat-visual="true"]').first()).toHaveText("43 → 100");

    // Ch 2: Roller button + 8 snag cards live announcement
    const ch2 = page.locator("#chapter-roller");
    await jumpAndWaitForChapter(page, "Jump to chapter 2: roller", /roller/i, "#chapter-roller");
    await ch2.getByRole("button", { name: "Run the roller" }).click();
    await expect(ch2.getByText("SAMPLE · 8 OF 8 SNAGS SPOTTED", { exact: true })).toBeVisible();
    await expect(ch2.locator('[data-snag-lit="true"]')).toHaveCount(8);
    await expect(page.getByRole("status")).toContainText("Lint roller swept the week");

    // Ch 4: Attach fix -> score 43 -> 67
    const ch4 = page.locator("#chapter-patch");
    await jumpAndWaitForChapter(page, "Jump to chapter 4: fix", /fix/i, "#chapter-patch");
    await ch4.getByRole("button", { name: "Attach fix" }).click();
    await expect(
      ch4.getByText(
        "SAMPLE · TESTED ON A COPY OF YOUR WEEK: FIXES 2, CREATES 0 NEW PROBLEMS. SCORE 43 TO 67."
      )
    ).toBeVisible();
    await expect(ch4.getByLabel("Week health: 67 out of 100")).toBeVisible();

    // Ch 5: Undo with seam ripper -> 43, Stitch fix -> 67
    const ch5 = page.locator("#chapter-seal");
    await jumpAndWaitForChapter(page, "Jump to chapter 5: seal", /seal/i, "#chapter-seal");
    await ch5.getByRole("button", { name: "Undo with seam ripper" }).click();
    await expect(ch5.getByLabel("Week health: 43 out of 100")).toBeVisible();
    await ch5.getByRole("button", { name: "Stitch fix" }).click();
    await expect(ch5.getByLabel("Week health: 67 out of 100")).toBeVisible();

    // Ch 6: Woven apricot proof panel with identical empty pending bars ("Not measured yet")
    await jumpAndWaitForChapter(page, "Jump to chapter 6: proof", /proof/i, "#chapter-proof");
    await expect(page.getByText("EVALUATION SUITE · PENDING RUN")).toBeVisible();
    await expect(page.locator('[data-proof-track="pending"]')).toHaveCount(3);
    await expect(page.locator('[data-proof-track="pending"] .proof-bar')).toHaveCount(0);
    await expect(page.getByText("Not measured yet")).toHaveCount(3);
    await expect(page.getByText("Minimal displacement over 15-minute slots")).toBeVisible();
    await expect(page.getByText("14 ms")).toHaveCount(0);

    // Atelier craft gallery: all images loaded, plain language, & 3D Flip Card interaction works
    const craftStrip = page.locator('section[aria-label="Lifelint tactile workbench gallery"]');
    await craftStrip.scrollIntoViewIfNeeded();
    await expect
      .poll(async () =>
        craftStrip
          .locator("img")
          .evaluateAll((imgs) =>
            imgs.every(
              (img) =>
                (img as HTMLImageElement).complete && (img as HTMLImageElement).naturalWidth > 0
            )
          )
      )
      .toBe(true);

    await craftStrip.getByRole("button", { name: "Flip card" }).first().click();
    await expect(craftStrip.getByText("Promise Has Dedicated Work Time")).toBeVisible();
    await craftStrip.getByRole("button", { name: "Back to photo" }).first().click();

    await craftStrip.getByRole("button", { name: "Flip card" }).nth(2).click();
    await expect(craftStrip.getByText("Hash-chained audit log")).toBeVisible();
    await expect(page.getByText("SagaExecutor")).toHaveCount(0);
    await expect(page.getByText("SHA-256")).toHaveCount(0);
    await craftStrip.getByRole("button", { name: "Back to photo" }).first().click();

    // Safety comparison apricot-wash band visible (no mint green)
    const safety = page.locator('section[aria-label="Safety boundary comparison"]');
    await safety.scrollIntoViewIfNeeded();
    await expect(safety.getByText("QUARANTINED BY ARCHITECTURE")).toBeVisible();
    const safetyBg = await safety
      .locator("> div")
      .evaluate((el) => getComputedStyle(el).backgroundColor);
    expect(safetyBg).toBe("rgb(252, 232, 213)");
  });

  test("responsive layouts at 390, 768, 1024, and 1440 have zero overflow and clear top nav", async ({
    page,
  }) => {
    for (const vp of [
      { width: 390, height: 844 },
      { width: 768, height: 1024 },
      { width: 1024, height: 768 },
      { width: 1440, height: 900 },
    ]) {
      await page.goto("about:blank");
      await page.setViewportSize(vp);
      await page.goto("/", { waitUntil: "networkidle" });
      await waitForHeroSettled(page);

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth
      );
      expect(overflow, `Horizontal overflow at ${vp.width}px`).toBeLessThanOrEqual(0);

      const nav = page.locator('nav[aria-label="Story chapters"]');
      if (vp.width < 1024) {
        await expect(nav).toBeHidden();
      } else {
        await expect(nav).toBeVisible();
        const headerBox = await page.locator("header").boundingBox();
        const heroCtaBox = await page
          .locator("main section")
          .first()
          .getByRole("link", { name: "Open the Loom" })
          .boundingBox();
        expect(headerBox).not.toBeNull();
        expect(heroCtaBox).not.toBeNull();
        if (headerBox && heroCtaBox) {
          expect(heroCtaBox.y).toBeGreaterThan(headerBox.y + headerBox.height);
        }
      }
    }
  });

  test("reduced motion skips horizontal pin, stacks vertically, and renders static canvas", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    await page.goto("/", { waitUntil: "networkidle" });

    // Confirm Ch 2..5 stack vertically under reduced motion
    const tops = await Promise.all(
      ["#chapter-roller", "#chapter-pattern", "#chapter-patch", "#chapter-seal"].map(
        async (sel) => (await page.locator(sel).boundingBox())?.y ?? -1
      )
    );
    expect(tops[0]).toBeLessThan(tops[1]);
    expect(tops[1]).toBeLessThan(tops[2]);
    expect(tops[2]).toBeLessThan(tops[3]);

    // Canvas is rendered statically with non-blank pixels
    const hasPixels = await page.evaluate(() => {
      const c = document.querySelector("canvas");
      if (!c) return false;
      const ctx = c.getContext("2d");
      if (!ctx) return false;
      const sample = ctx.getImageData(0, 0, Math.min(200, c.width), Math.min(200, c.height)).data;
      return sample.some((v, idx) => idx % 4 === 3 && v > 0);
    });
    expect(hasPixels).toBe(true);

    await context.close();
  });

  test("keyboard Tab order, SEO routes, /app, and branded 404 page", async ({ page, request }) => {
    expectErrors(["404 (Not Found)"]);
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/", { waitUntil: "networkidle" });
    await waitForHeroSettled(page);

    await page.keyboard.press("Tab");
    const firstAria = await page.evaluate(() => document.activeElement?.getAttribute("aria-label"));
    expect(firstAria).toMatch(/pause scrolling ticker/i);
    await page.keyboard.press("Tab");
    const logoHref = await page.evaluate(() => document.activeElement?.getAttribute("href"));
    expect(logoHref).toBe("/");
    await page.keyboard.press("Tab");
    const secondAria = await page.evaluate(() =>
      document.activeElement?.getAttribute("aria-label")
    );
    expect(secondAria).toBe("Jump to chapter 1: tangle");

    // /app route
    await page.goto("/app", { waitUntil: "networkidle" });
    await expect(page.getByRole("heading", { level: 1, name: "Week Loom" })).toBeVisible();
    await expect(page.getByText("Nothing is snagging. Scan to check your week.")).toBeVisible();

    // Branded 404
    const res404 = await page.goto("/this-seam-does-not-exist", { waitUntil: "networkidle" });
    expect(res404?.status()).toBe(404);
    await expect(page.getByText("LOOSE THREAD")).toBeVisible();
    await expect(page.getByRole("link", { name: "Return to story" })).toBeVisible();

    // SEO routes
    expect((await request.get("/robots.txt")).status()).toBe(200);
    expect((await request.get("/sitemap.xml")).status()).toBe(200);
    expect((await request.get("/opengraph-image")).status()).toBe(200);
  });

  test("chapter 2 renders 8 rule-grouped snag cards and keeps counter synced across Run and drag", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/", { waitUntil: "networkidle" });
    await waitForHeroSettled(page);

    const ch2 = page.locator("#chapter-roller");
    await jumpAndWaitForChapter(page, "Jump to chapter 2: roller", /roller/i, "#chapter-roller");

    const snagCards = ch2.locator("[data-snag-card]");
    await expect(snagCards).toHaveCount(8);
    const rulesOrder = await snagCards.evaluateAll((els) =>
      els.map((el) => el.getAttribute("data-snag-rule"))
    );
    expect(rulesOrder).toEqual([
      "NO_OVERLAP",
      "PROMISE_HAS_SLOT",
      "PROMISE_HAS_SLOT",
      "TRAVEL_BUFFER",
      "DATE_DISAGREEMENT",
      "DEADLINE_RUNWAY",
      "RENEWAL_REMINDER",
      "UNANSWERED_REQUEST",
    ]);

    const assertCounterMatchesLit = async (expectedCount?: number) => {
      const labelText = (await ch2.locator(".care-label").textContent()) ?? "";
      const match = labelText.match(/(\d+)\s+OF\s+8\s+SNAGS\s+SPOTTED/i);
      expect(match, `Unexpected counter label: ${labelText}`).not.toBeNull();
      const count = Number(match![1]);
      if (expectedCount !== undefined) {
        expect(count).toBe(expectedCount);
      }
      await expect(ch2.locator('[data-snag-lit="true"]')).toHaveCount(count);
      return count;
    };

    await assertCounterMatchesLit();

    const swatch = ch2.getByRole("group", { name: "Draggable lint roller inspection swatch" });
    const swatchBox = await swatch.boundingBox();
    expect(swatchBox).not.toBeNull();
    if (swatchBox) {
      await page.mouse.move(swatchBox.x + 20, swatchBox.y + swatchBox.height / 2);
      await page.mouse.down();
      await page.mouse.move(
        swatchBox.x + swatchBox.width * 0.5,
        swatchBox.y + swatchBox.height / 2,
        {
          steps: 6,
        }
      );
      const midCount = await assertCounterMatchesLit();
      expect(midCount).toBeGreaterThanOrEqual(3);
      expect(midCount).toBeLessThanOrEqual(5);

      await page.mouse.move(
        swatchBox.x + swatchBox.width * 0.96,
        swatchBox.y + swatchBox.height / 2,
        {
          steps: 6,
        }
      );
      await page.mouse.up();
      await assertCounterMatchesLit(8);
    }

    await ch2.getByRole("button", { name: "Reset roller" }).click();
    await assertCounterMatchesLit(1);
    await ch2.getByRole("button", { name: "Run the roller" }).click();
    await assertCounterMatchesLit(8);
    await expect(page.getByRole("status")).toContainText("Lint roller swept the week");
  });

  test("navigation maps every section and updates aria-current when scrolling", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/", { waitUntil: "networkidle" });
    await waitForHeroSettled(page);

    const topNav = page.locator('nav[aria-label="Story chapters"]');
    await expect(topNav.locator("button")).toHaveCount(8);

    // Initial state (hero/tangle)
    await expect(topNav.locator('button[aria-current="step"]')).toHaveCount(1);
    await expect(topNav.locator('button[aria-current="step"]')).toContainText(/tangle/i);

    // Scroll through horizontal chapters via top nav + verify aria-current tracks each panel
    const navSequence = [
      { label: "Jump to chapter 1: tangle", expected: /tangle/i, selector: "#chapter-tangle" },
      { label: "Jump to chapter 2: roller", expected: /roller/i, selector: "#chapter-roller" },
      { label: "Jump to chapter 3: pattern", expected: /pattern/i, selector: "#chapter-pattern" },
      { label: "Jump to chapter 4: fix", expected: /fix/i, selector: "#chapter-patch" },
      { label: "Jump to chapter 5: seal", expected: /seal/i, selector: "#chapter-seal" },
    ];
    for (const step of navSequence) {
      await jumpAndWaitForChapter(page, step.label, step.expected, step.selector);
    }

    // Native scrolling through vertical bottom sections: proof, gallery (stays proof), safety, begin
    const verticalChecks = [
      { id: "chapter-proof", expected: /proof/i },
      { id: "workbench-gallery", expected: /proof/i },
      { id: "chapter-safety", expected: /safety/i },
      { id: "chapter-begin", expected: /begin/i },
    ];
    for (const item of verticalChecks) {
      await page.evaluate((elId) => {
        const el = document.getElementById(elId);
        el?.scrollIntoView({ behavior: "instant", block: "center" });
      }, item.id);
      await expect(topNav.locator('button[aria-current="step"]')).toHaveCount(1);
      await expect(topNav.locator('button[aria-current="step"]')).toContainText(item.expected);
    }
  });

  test("hero headline <=96px, wraps <=4 lines, and CTAs + Week health are visible at 1366x768 and 1440x900", async ({
    page,
  }) => {
    for (const vp of [
      { width: 1366, height: 768 },
      { width: 1440, height: 900 },
    ]) {
      await page.goto("about:blank");
      await page.setViewportSize(vp);
      await page.goto("/", { waitUntil: "networkidle" });
      await waitForHeroSettled(page);

      const hero = page.locator("#chapter-hero");
      const metrics = await hero.locator("h1").evaluate((h1) => {
        const style = getComputedStyle(h1);
        const fontSize = parseFloat(style.fontSize);
        const lineHeight = parseFloat(style.lineHeight) || fontSize * 1.02;
        const height = h1.getBoundingClientRect().height;
        return { fontSize, lineCount: Math.round(height / lineHeight) };
      });
      expect(metrics.fontSize).toBeLessThanOrEqual(96);
      expect(metrics.lineCount).toBeLessThanOrEqual(4);

      const headerBox = await page.locator("header").boundingBox();
      const openBox = await hero.getByRole("link", { name: "Open the Loom" }).boundingBox();
      const inspectBox = await hero.getByRole("link", { name: "Run inspection" }).boundingBox();
      const healthBox = await hero.getByLabel("Week health: 43 out of 100").boundingBox();

      expect(headerBox).not.toBeNull();
      expect(openBox).not.toBeNull();
      expect(inspectBox).not.toBeNull();
      expect(healthBox).not.toBeNull();

      if (headerBox && openBox && inspectBox && healthBox) {
        expect(openBox.y).toBeGreaterThan(headerBox.y + headerBox.height);
        expect(openBox.y + openBox.height).toBeLessThanOrEqual(vp.height);
        expect(inspectBox.y + inspectBox.height).toBeLessThanOrEqual(vp.height);
        expect(healthBox.y + healthBox.height).toBeLessThanOrEqual(vp.height);
      }
    }
  });

  test("typography >=12px mono / >=15px body, vertical gaps <=96px, and zero serious axe violations", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    await page.goto("/", { waitUntil: "networkidle" });
    await page.evaluate(() => document.fonts?.ready);

    // Check computed font sizes across visible DOM copy
    const typoViolations = await page.evaluate(() => {
      const problems: string[] = [];
      for (const el of Array.from(
        document.querySelectorAll<HTMLElement>("main p, main li, footer p, footer li, footer a")
      )) {
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        const px = parseFloat(getComputedStyle(el).fontSize);
        if (px < 14.9) {
          problems.push(`Body text <15px (${px}px): "${el.innerText.slice(0, 40)}"`);
        }
      }
      for (const el of Array.from(
        document.querySelectorAll<HTMLElement>(
          "main .font-mono, header .font-mono, aside .font-mono, footer .font-mono"
        )
      )) {
        const rect = el.getBoundingClientRect();
        if (rect.width === 0 || rect.height === 0) continue;
        const px = parseFloat(getComputedStyle(el).fontSize);
        if (px < 11.9) {
          problems.push(`Mono label <12px (${px}px): "${el.innerText.slice(0, 40)}"`);
        }
      }
      return problems;
    });
    expect(typoViolations).toEqual([]);

    // Check visible inter-section gaps between content boxes stay <= 96px
    const maxGap = await page.evaluate(() => {
      const contentBox = (sel: string, edge: "top" | "bottom") => {
        const sec = document.querySelector<HTMLElement>(sel);
        if (!sec) return null;
        const padTop = parseFloat(getComputedStyle(sec).paddingTop) || 0;
        const padBottom = parseFloat(getComputedStyle(sec).paddingBottom) || 0;
        const r = sec.getBoundingClientRect();
        return edge === "top" ? r.top + padTop : r.bottom - padBottom;
      };
      const pairs: Array<[string, string]> = [
        ['section[aria-label="Sample week ledger"]', "#chapter-tangle"],
        ["#chapter-tangle", "#see-a-snag"],
        ["#see-a-snag", "#chapter-roller"],
        ["#chapter-seal", "#chapter-proof"],
        ["#chapter-proof", "#workbench-gallery"],
        ["#workbench-gallery", "#compare-week"],
        ["#compare-week", "#product-preview"],
        ["#product-preview", "#chapter-safety"],
        ["#chapter-safety", "#privacy-flow"],
        ["#privacy-flow", "#compare-tools"],
        ["#compare-tools", "#faq"],
        ["#faq", "#chapter-begin"],
      ];
      let worst = 0;
      for (const [aSel, bSel] of pairs) {
        const aBottom = contentBox(aSel, "bottom");
        const bTop = contentBox(bSel, "top");
        if (aBottom !== null && bTop !== null) {
          worst = Math.max(worst, bTop - aBottom);
        }
      }
      return Math.round(worst);
    });
    expect(maxGap).toBeLessThanOrEqual(96);

    // Run axe-core WCAG AA check across full page
    await page.addScriptTag({ path: axeScriptPath });
    const axeResult = await page.evaluate(async () => {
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
        runOnly: {
          type: "tag",
          values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "best-practice"],
        },
      });
    });

    const seriousOrModerate = axeResult.violations.filter(
      (v) => v.impact === "moderate" || v.impact === "serious" || v.impact === "critical"
    );
    expect(seriousOrModerate, JSON.stringify(seriousOrModerate, null, 2)).toEqual([]);

    await context.close();
  });

  test("landing page has zero forbidden jargon, labelled sample figures, and landmark-safe top ticker", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/", { waitUntil: "networkidle" });
    await waitForHeroSettled(page);

    // Top ticker ribbon is decorative and excluded from the accessibility tree + keyboard tab order
    const topTicker = page.locator("div.marquee-wrap").first();
    await expect(topTicker).toHaveAttribute("aria-hidden", "true");
    const focusablesInsideTicker = await topTicker
      .locator("a, button, input, select, textarea, [tabindex]:not([tabindex='-1'])")
      .count();
    expect(focusablesInsideTicker).toBe(0);

    // Inspect Before/After, Chapter 4 fix attach, flip cards, and C3 trust sections before scanning visible copy
    const collectVisibleText = async () =>
      page.evaluate(() => {
        const walker = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
        const chunks: string[] = [];
        let node: Node | null = walker.nextNode();
        while (node) {
          const parent = node.parentElement;
          if (
            parent &&
            !parent.closest(
              "script, style, noscript, template, [hidden], aside[aria-hidden='true']"
            )
          ) {
            const val = node.nodeValue?.trim();
            if (val) chunks.push(val);
          }
          node = walker.nextNode();
        }
        return chunks.join(" ").replace(/\s+/g, " ").trim();
      });

    // Explicit allowlist of existing pre-C3 architectural phrases that use "never"/"always"
    // strictly for deterministic invariants or Marquee policy statement (never unbacked promises).
    const ABSOLUTE_PHRASE_ALLOWLIST = [
      "never guesses an unknown recipient.",
      "scattered tools never cross-check each other.",
      "rules that should always hold:",
    ] as const;

    const assertNoForbiddenWords = (rawText: string, contextLabel: string) => {
      const patterns: Array<{ label: string; re: RegExp }> = [
        { label: "demo", re: /\bdemo\b/i },
        { label: "patch", re: /\bpatch(?:es|ed|ing)?\b/i },
        { label: "SagaExecutor", re: /\bSagaExecutor\b/ },
        { label: "MCP", re: /\bMCP\b/ },
        { label: "extractor", re: /\bextractor\b/i },
        { label: "HTTP_", re: /HTTP_/ },
      ];
      for (const { label, re } of patterns) {
        expect(rawText, `Found forbidden "${label}" in landing text (${contextLabel})`).not.toMatch(
          re
        );
      }

      let scrubbed = rawText.toLowerCase();
      for (const allowed of ABSOLUTE_PHRASE_ALLOWLIST) {
        scrubbed = scrubbed.replaceAll(allowed, "");
      }
      const absolutePatterns: Array<{ label: string; re: RegExp }> = [
        { label: "never", re: /\bnever\b/i },
        { label: "always", re: /\balways\b/i },
        { label: "100%", re: /100%/ },
        { label: "unhackable", re: /\bunhackable\b/i },
        { label: "end-to-end encrypted", re: /end-to-end\s+encrypted/i },
        { label: "guaranteed", re: /\bguaranteed\b/i },
      ];
      for (const { label, re } of absolutePatterns) {
        expect(
          scrubbed,
          `Found banned absolute "${label}" outside allowlist (${contextLabel})`
        ).not.toMatch(re);
      }
    };

    assertNoForbiddenWords(await collectVisibleText(), "initial landing");

    const faqBtns = page.locator("#faq button[aria-expanded]");
    const faqCount = await faqBtns.count();
    for (let i = 0; i < faqCount; i += 1) {
      await faqBtns.nth(i).click();
    }
    assertNoForbiddenWords(await collectVisibleText(), "all FAQ items open");
    for (let i = 0; i < faqCount; i += 1) {
      await faqBtns.nth(i).click();
    }

    const ledger = page.locator('section[aria-label="Sample week ledger"]');
    await ledger.getByRole("button", { name: "Before scan" }).click();
    assertNoForbiddenWords(await collectVisibleText(), "ledger before scan");
    await ledger.getByRole("button", { name: "After fixes" }).click();

    const ch4 = page.locator("#chapter-patch");
    await ch4.scrollIntoViewIfNeeded();
    await ch4.getByRole("button", { name: "Attach fix" }).click();
    assertNoForbiddenWords(await collectVisibleText(), "chapter 4 attached fix");

    const craftStrip = page.locator('section[aria-label="Lifelint tactile workbench gallery"]');
    await craftStrip.scrollIntoViewIfNeeded();
    const flipButtons = craftStrip.getByRole("button", { name: "Flip card" });
    const flipCount = await flipButtons.count();
    for (let i = 0; i < flipCount; i += 1) {
      await flipButtons.first().click();
    }
    assertNoForbiddenWords(await collectVisibleText(), "craft strip card backs");

    // Sample figures and unmeasured eval claims must stay explicitly labelled
    const heroText = (await page.locator("#chapter-hero").innerText()).toLowerCase();
    expect(heroText).toContain("sample week");
    const rollerText = (await page.locator("#chapter-roller").innerText()).toLowerCase();
    expect(rollerText).toContain("sample");
    const ledgerText = (await ledger.innerText()).toLowerCase();
    expect(ledgerText).toContain("sample week");
    expect(ledgerText).toContain("sample figures");
    const proofText = (await page.locator("#chapter-proof").innerText()).toLowerCase();
    expect(proofText).toContain("pending run");
    expect(proofText).toContain("not measured yet");
    expect(proofText).not.toMatch(/\b100%\b|\b9[0-9]%\b/);
  });

  test("honest status strip, footer navigation links, and keyboard Tab order through footer", async ({
    page,
  }) => {
    for (const vp of [
      { width: 1440, height: 900 },
      { width: 390, height: 844 },
    ]) {
      await page.goto("about:blank");
      await page.setViewportSize(vp);
      await page.goto("/", { waitUntil: "networkidle" });
      await waitForHeroSettled(page);

      const footer = page.getByRole("contentinfo");
      await footer.scrollIntoViewIfNeeded();
      await expect(footer).toBeVisible();

      await expect(
        footer.getByText("Works today: sandbox with a sample week. In progress: live Google sync.")
      ).toBeVisible();

      const footerNav = footer.getByRole("navigation");
      await expect(footerNav.getByRole("link", { name: /GitHub/i })).toHaveAttribute(
        "href",
        "https://github.com/Pawanrudupa/Lifelint"
      );
      await expect(footerNav.getByRole("link", { name: /Docs/i })).toHaveAttribute(
        "href",
        "https://github.com/Pawanrudupa/Lifelint/tree/main/docs"
      );
      await expect(footerNav.getByRole("link", { name: /Licence \(MIT\)/i })).toHaveAttribute(
        "href",
        "https://github.com/Pawanrudupa/Lifelint/blob/main/LICENSE"
      );
      await expect(footerNav.getByRole("link", { name: /Photo credits/i })).toHaveAttribute(
        "href",
        "https://github.com/Pawanrudupa/Lifelint/blob/main/CREDITS.md"
      );
      await expect(footerNav.getByRole("link", { name: "Open the Loom" })).toHaveAttribute(
        "href",
        "/app"
      );

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth
      );
      expect(overflow, `Footer overflow at ${vp.width}px`).toBeLessThanOrEqual(0);
      await page.waitForLoadState("networkidle");
    }

    // Keyboard Tab order reaches footer links after #chapter-begin
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/", { waitUntil: "networkidle" });
    await waitForHeroSettled(page);
    const backLink = page
      .locator("#chapter-begin")
      .getByRole("link", { name: "Back to the first snag" });
    await backLink.scrollIntoViewIfNeeded();
    await backLink.focus();

    const focusedFooterLabels: string[] = [];
    for (let i = 0; i < 8; i += 1) {
      await page.keyboard.press("Tab");
      const info = await page.evaluate(() => {
        const el = document.activeElement as HTMLElement | null;
        return {
          inFooter: Boolean(el?.closest("footer")),
          text: el?.innerText?.trim() ?? "",
        };
      });
      if (info.inFooter && info.text) {
        focusedFooterLabels.push(info.text);
      }
    }
    expect(focusedFooterLabels).toEqual(
      expect.arrayContaining([
        expect.stringMatching(/Open the Loom/i),
        expect.stringMatching(/GitHub/i),
        expect.stringMatching(/Docs/i),
        expect.stringMatching(/Licence \(MIT\)/i),
        expect.stringMatching(/Photo credits/i),
      ])
    );
    await page.waitForLoadState("networkidle");
  });

  test("See a snag interactive illustration runs client-side with zero network requests, resolves snags, and safely handles invalid/hostile input", async ({
    browser,
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/", { waitUntil: "networkidle" });
    await waitForHeroSettled(page);

    const seeSnag = page.locator("#see-a-snag");
    await seeSnag.scrollIntoViewIfNeeded();
    await expect(seeSnag).toBeVisible();
    await expect(
      seeSnag.getByText(
        "Illustration with fixed rules. Not your data. Nothing leaves your browser."
      )
    ).toBeVisible();

    const networkAfterLoad: string[] = [];
    page.on("request", (req) => {
      networkAfterLoad.push(`${req.method()} ${req.url()}`);
    });

    const input = seeSnag.getByLabel("Type a promise");
    await expect(input).toHaveAttribute("maxlength", "140");

    // 4 required example chips resolve relative dates against Tue 1 Dec sample week
    await seeSnag.getByRole("button", { name: "I'll send the deck by Friday" }).click();
    await expect(seeSnag.getByText("Nothing is scheduled before Friday 17:00")).toBeVisible();
    await expect(seeSnag.locator("[data-snag-status='snag']")).toBeVisible();

    await seeSnag.getByRole("button", { name: "Rent is due on the 5th" }).click();
    await expect(
      seeSnag.getByText("Nothing is scheduled before Saturday 5 Dec, 17:00")
    ).toBeVisible();

    await seeSnag.getByRole("button", { name: "Let's catch up next week" }).click();
    await expect(seeSnag.getByText("Nothing is scheduled before Monday 7 Dec")).toBeVisible();

    await seeSnag.getByRole("button", { name: "Call mom on Sunday" }).click();
    await expect(seeSnag.getByText("Nothing is scheduled before Sunday 18:00")).toBeVisible();

    // Set time aside turns the crimson snag pin to a resolved work block
    await seeSnag.getByRole("button", { name: "Set time aside" }).click();
    await expect(seeSnag.locator("[data-snag-status='resolved']")).toBeVisible();

    // Keyboard-only interaction: focus chip, press Enter, Tab to Set time aside, press Enter
    await seeSnag.getByRole("button", { name: "I'll send the deck by Friday" }).focus();
    await page.keyboard.press("Enter");
    await expect(seeSnag.getByText("Nothing is scheduled before Friday 17:00")).toBeVisible();
    await seeSnag.getByRole("button", { name: "Set time aside" }).focus();
    await page.keyboard.press("Enter");
    await expect(seeSnag.locator("[data-snag-status='resolved']")).toBeVisible();

    // Mobile 390px layout check
    await page.setViewportSize({ width: 390, height: 844 });
    await seeSnag.scrollIntoViewIfNeeded();
    const overflow390 = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    );
    expect(overflow390).toBeLessThanOrEqual(0);
    await expect(seeSnag.locator("[data-snag-status='resolved']")).toBeVisible();
    await page.setViewportSize({ width: 1440, height: 900 });

    // Empty / non-promise / >140 chars / hostile strings / non-English
    const longText = `I will finish the audit report by Friday ${"x".repeat(140)}`;
    await input.fill(longText);
    expect((await input.inputValue()).length).toBe(140);

    await input.fill('<img src=x onerror=alert(1)> <script>bad()</script> "hello"');
    await expect(
      seeSnag.getByText("No promise found. Try something like 'I'll send it by Friday'")
    ).toBeVisible();
    await expect(seeSnag.locator("img[src='x'], script")).toHaveCount(0);

    await input.fill("कल तक काम पूरा करना है");
    await expect(
      seeSnag.getByText("No promise found. Try something like 'I'll send it by Friday'")
    ).toBeVisible();

    expect(networkAfterLoad, "See a snag must make zero network requests").toEqual([]);

    // Reduced-motion check runs in its own context (no mid-test emulateMedia on an open network assertion).
    const reducedContext = await browser.newContext({
      viewport: { width: 390, height: 844 },
      reducedMotion: "reduce",
    });
    try {
      const reducedPage = await reducedContext.newPage();
      await reducedPage.goto("/", { waitUntil: "networkidle" });
      const reducedSeeSnag = reducedPage.locator("#see-a-snag");
      await reducedSeeSnag.scrollIntoViewIfNeeded();
      await reducedSeeSnag.getByRole("button", { name: "I'll send the deck by Friday" }).click();
      await reducedSeeSnag.getByRole("button", { name: "Set time aside" }).click();
      await expect(reducedSeeSnag.locator("[data-snag-status='resolved']")).toBeVisible();
    } finally {
      await reducedContext.close();
    }
  });

  test("Before and after sample week compare slider works via buttons, keyboard, pointer drag, reduced motion, and 390px", async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await page.goto("/", { waitUntil: "networkidle" });
    await waitForHeroSettled(page);

    const compare = page.locator("#compare-week");
    await compare.scrollIntoViewIfNeeded();
    await expect(compare).toBeVisible();
    await expect(compare.getByText("SAMPLE WEEK", { exact: true })).toBeVisible();

    const slider = compare.getByRole("slider", {
      name: "Compare sample week before and after the first fix",
    });
    await expect(slider).toHaveAttribute("aria-valuenow", "60");
    await expect(slider).toHaveAttribute("aria-valuetext", "Showing 60 percent of the mended week");

    // Keyboard controls: Arrows, Home, End
    await slider.focus();
    await page.keyboard.press("ArrowRight");
    await expect(slider).toHaveAttribute("aria-valuenow", "65");
    await expect(slider).toHaveAttribute("aria-valuetext", "Showing 65 percent of the mended week");
    await page.keyboard.press("ArrowLeft");
    await expect(slider).toHaveAttribute("aria-valuenow", "60");
    await page.keyboard.press("Home");
    await expect(slider).toHaveAttribute("aria-valuenow", "0");
    await expect(slider).toHaveAttribute("aria-valuetext", "Showing 0 percent of the mended week");
    await page.keyboard.press("End");
    await expect(slider).toHaveAttribute("aria-valuenow", "100");
    await expect(slider).toHaveAttribute(
      "aria-valuetext",
      "Showing 100 percent of the mended week"
    );

    // Explicit Before / After buttons
    await compare.getByRole("button", { name: "Before", exact: true }).click();
    await expect(slider).toHaveAttribute("aria-valuenow", "0");
    await compare.getByRole("button", { name: "After", exact: true }).click();
    await expect(slider).toHaveAttribute("aria-valuenow", "100");

    // Pointer drag changes slider value
    const track = compare.getByTestId("week-compare-track");
    const box = await track.boundingBox();
    expect(box).not.toBeNull();
    if (box) {
      await page.mouse.move(box.x + box.width * 0.85, box.y + box.height / 2);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.25, box.y + box.height / 2, { steps: 5 });
      await page.mouse.up();
      const afterDrag = Number(await slider.getAttribute("aria-valuenow"));
      expect(afterDrag).toBeGreaterThanOrEqual(15);
      expect(afterDrag).toBeLessThanOrEqual(40);
    }

    // Accessible text diff list below states added and moved changes
    const diffList = compare.getByRole("region", { name: "Changes in the first sample fix" });
    await expect(diffList).toContainText("Added");
    await expect(diffList).toContainText("Focus: Review Dev's PR and reply");
    await expect(diffList).toContainText("Focus: Send the revised logo pack to Rohan");
    await expect(diffList).toContainText("Moved");

    // Verify 390px mobile overflow is zero
    await page.setViewportSize({ width: 390, height: 844 });
    await compare.scrollIntoViewIfNeeded();
    const overflow390 = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    );
    expect(overflow390).toBeLessThanOrEqual(0);
    await context.close();

    // Verify reduced motion has no transition duration on the compare reveal layer
    const reducedContext = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    const reducedPage = await reducedContext.newPage();
    await reducedPage.goto("/", { waitUntil: "networkidle" });
    const reducedCompare = reducedPage.locator("#compare-week");
    await reducedCompare.scrollIntoViewIfNeeded();
    const afterOverlay = reducedCompare.getByTestId("week-compare-after-layer");
    const transDuration = await afterOverlay.evaluate(
      (el) => getComputedStyle(el).transitionDuration
    );
    expect(["0s", "0ms"]).toContain(transDuration);
    await reducedContext.close();
  });

  test("Privacy data-flow section renders three planned modes, ordered text equivalent, honest sample notice, and storage note", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/", { waitUntil: "networkidle" });
    await waitForHeroSettled(page);

    const privacy = page.locator("#privacy-flow");
    await privacy.scrollIntoViewIfNeeded();
    await expect(privacy).toBeVisible();
    await expect(
      privacy.getByText(
        "Today Lifelint runs on a sample week. Nothing from your real accounts is connected yet."
      )
    ).toBeVisible();

    // Privacy section header tag matches registry ("Planned"), never "WORKS TODAY", and uses zero crimson/green
    await expect(privacy.locator(".care-label")).toHaveText("Planned");
    await expect(privacy.getByText(/works today/i)).toHaveCount(0);

    // All three modes exist in the visual diagram AND carry visible "Planned" badges
    for (const mode of ["Hosted model", "Local model", "Heuristics only"]) {
      await expect(privacy.getByRole("heading", { name: mode })).toBeVisible();
    }
    expect(await privacy.getByText("Planned", { exact: true }).count()).toBeGreaterThanOrEqual(6);
    await expect(privacy.locator("svg").first()).toBeVisible();

    // Helper checking every rendered text node inside #privacy-flow has effective size >= 12px and no crimson/green
    const assertPrivacyDiagramMetrics = async (label: string) => {
      const result = await page.evaluate(() => {
        const root = document.getElementById("privacy-flow");
        if (!root)
          return { minSize: 0, violations: ["missing #privacy-flow"], colors: [] as string[] };
        const violations: string[] = [];
        let minSize = Infinity;

        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT);
        let node = walker.nextNode();
        while (node) {
          if (node.nodeValue && node.nodeValue.trim().length > 0 && node.parentElement) {
            const el = node.parentElement;
            const style = getComputedStyle(el);
            const rawFontSize = parseFloat(style.fontSize);
            let svgScale = 1;
            const svg = el.closest("svg");
            if (svg) {
              const vbWidth = svg.viewBox?.baseVal?.width;
              const rectWidth = svg.getBoundingClientRect().width;
              if (vbWidth && rectWidth) {
                svgScale = rectWidth / vbWidth;
              }
            }
            const effectiveSize = rawFontSize * svgScale;
            if (effectiveSize < minSize) minSize = effectiveSize;
            if (effectiveSize < 11.9) {
              violations.push(`${node.nodeValue.trim()} (${effectiveSize.toFixed(1)}px)`);
            }
          }
          node = walker.nextNode();
        }

        const forbiddenColors: string[] = [];
        for (const el of root.querySelectorAll("*")) {
          const s = getComputedStyle(el);
          for (const prop of [s.color, s.backgroundColor, s.borderColor, s.stroke, s.fill]) {
            if (
              prop &&
              (prop.includes("179, 18, 63") ||
                prop.includes("35, 120, 87") ||
                prop.includes("230, 244, 238"))
            ) {
              forbiddenColors.push(`${el.tagName}:${prop}`);
            }
          }
        }

        return {
          minSize: minSize === Infinity ? 0 : Math.round(minSize * 10) / 10,
          violations,
          colors: forbiddenColors,
        };
      });
      expect(result.violations, `Sub-12px text at ${label}`).toEqual([]);
      expect(result.minSize, `Minimum font size at ${label}`).toBeGreaterThanOrEqual(11.9);
      expect(result.colors, `Forbidden crimson/green palette in ${label}`).toEqual([]);
    };

    await assertPrivacyDiagramMetrics("1440px");

    // Simplified stored-locally sentence + 3 tagged planned bullets
    await expect(
      privacy.getByText(
        "Today, sample week data lives in your local store while live account storage is built."
      )
    ).toBeVisible();

    // Ordered text equivalent carries the same information in plain words
    const orderedList = privacy.getByRole("list", {
      name: "Text description of data flow by mode",
    });
    await expect(orderedList).toBeVisible();
    const listItems = orderedList.locator("li");
    await expect(listItems).toHaveCount(4);
    await expect(orderedList).toContainText("one-time codes");
    await expect(orderedList).toContainText("stays on your machine");
    await expect(orderedList).toContainText("no language model at all");

    // 390px layout check: three mode cards stack vertically, effective text >= 12px, zero horizontal overflow
    await page.setViewportSize({ width: 390, height: 844 });
    await privacy.scrollIntoViewIfNeeded();
    await assertPrivacyDiagramMetrics("390px");

    const modeBoxes = await Promise.all([
      privacy.locator("[data-privacy-mode-card='hosted']").boundingBox(),
      privacy.locator("[data-privacy-mode-card='local']").boundingBox(),
      privacy.locator("[data-privacy-mode-card='heuristics']").boundingBox(),
    ]);
    expect(modeBoxes[0]).not.toBeNull();
    expect(modeBoxes[1]).not.toBeNull();
    expect(modeBoxes[2]).not.toBeNull();
    if (modeBoxes[0] && modeBoxes[1] && modeBoxes[2]) {
      expect(modeBoxes[1].y).toBeGreaterThanOrEqual(modeBoxes[0].y + modeBoxes[0].height - 1);
      expect(modeBoxes[2].y).toBeGreaterThanOrEqual(modeBoxes[1].y + modeBoxes[1].height - 1);
    }

    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("Comparison table uses semantic table markup, honest Lifelint specifics, and focusable 390px scroll wrapper", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/", { waitUntil: "networkidle" });
    await waitForHeroSettled(page);

    const section = page.locator("#compare-tools");
    await section.scrollIntoViewIfNeeded();
    await expect(section).toBeVisible();

    const table = section.getByRole("table");
    await expect(table).toBeVisible();
    await expect(table.locator("caption")).toBeVisible();
    const colHeaders = await table.locator("thead th[scope='col']").allInnerTexts();
    expect(colHeaders).toEqual([
      "Capability",
      "Reminder apps",
      "General AI assistants",
      "Lifelint",
    ]);
    expect(await table.locator("tbody th[scope='row']").count()).toBeGreaterThanOrEqual(5);

    await expect(table).toContainText("20 seconds by default");
    await expect(table).toContainText("Not yet (Planned)");
    await expect(table).toContainText(/usually/i);
    await expect(table).toContainText(/often/i);

    // 390px: focusable horizontally scrollable region with visible hint and zero page overflow
    await page.setViewportSize({ width: 390, height: 844 });
    await section.scrollIntoViewIfNeeded();
    await expect(
      section.getByText("Scroll horizontally to compare all three columns.")
    ).toBeVisible();
    const scrollWrap = section.getByRole("region", { name: "Scrollable comparison table" });
    await expect(scrollWrap).toHaveAttribute("tabindex", "0");
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
  });

  test("FAQ accordion renders 8 questions in DOM, toggles via mouse and keyboard without layout shift, checks links, and handles 390px + reduced motion", async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await page.goto("/", { waitUntil: "networkidle" });
    await waitForHeroSettled(page);

    const faq = page.locator("#faq");
    await faq.scrollIntoViewIfNeeded();
    await expect(faq).toBeVisible();

    const buttons = faq.locator("button[aria-expanded]");
    await expect(buttons).toHaveCount(8);

    // Question 1 is "Is my data safe?" without a Planned tag on the question itself,
    // and its answer opens with today's sample-week fact + Planned tags on future safeguards
    await expect(buttons.first()).toContainText("Is my data safe?");
    await expect(buttons.first().getByText("Planned")).toHaveCount(0);

    // Content present in DOM even when collapsed
    const firstPanelId = await buttons.first().getAttribute("aria-controls");
    expect(firstPanelId).toBeTruthy();
    const firstPanel = page.locator(`#${firstPanelId}`);
    expect((await firstPanel.textContent())?.trim().length).toBeGreaterThan(20);
    expect(await firstPanel.textContent()).toContain("only runs on a sample week");

    // Mouse toggle Q1 & Q2 ("Does it send email by itself?")
    await buttons.first().click();
    await expect(buttons.first()).toHaveAttribute("aria-expanded", "true");
    await expect(firstPanel).toBeVisible();

    await buttons.nth(1).click();
    const sendPanelId = await buttons.nth(1).getAttribute("aria-controls");
    const sendPanel = page.locator(`#${sendPanelId}`);
    await expect(sendPanel).toContainText("simulated in the sandbox and no real message is sent");
    await expect(sendPanel).toContainText("With live mail (Planned)");
    await expect(sendPanel).toContainText("20 seconds by default");

    // Keyboard toggle on question 5 (open source + GitHub/MIT links)
    const repoQuestionBtn = buttons.nth(4);
    await repoQuestionBtn.focus();
    await page.keyboard.press("Enter");
    await expect(repoQuestionBtn).toHaveAttribute("aria-expanded", "true");
    const repoPanelId = await repoQuestionBtn.getAttribute("aria-controls");
    const repoPanel = page.locator(`#${repoPanelId}`);
    await expect(repoPanel).toBeVisible();
    await expect(repoPanel.getByRole("link", { name: /GitHub/i })).toHaveAttribute(
      "href",
      "https://github.com/Pawanrudupa/Lifelint"
    );
    await expect(repoPanel.getByRole("link", { name: /MIT licence/i })).toHaveAttribute(
      "href",
      "https://github.com/Pawanrudupa/Lifelint/blob/main/LICENSE"
    );

    // Toggle open item with Space without shifting button x-offset
    const beforeBox = await repoQuestionBtn.boundingBox();
    await page.keyboard.press("Space");
    await expect(repoQuestionBtn).toHaveAttribute("aria-expanded", "false");
    const afterBox = await repoQuestionBtn.boundingBox();
    if (beforeBox && afterBox) {
      expect(Math.abs(afterBox.x - beforeBox.x)).toBeLessThanOrEqual(1);
    }

    // Check 390px horizontal overflow
    await page.setViewportSize({ width: 390, height: 844 });
    await faq.scrollIntoViewIfNeeded();
    const overflow390 = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    );
    expect(overflow390).toBeLessThanOrEqual(0);
    await context.close();

    // Reduced motion check
    const reducedContext = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    const reducedPage = await reducedContext.newPage();
    await reducedPage.goto("/", { waitUntil: "networkidle" });
    const reducedFaq = reducedPage.locator("#faq");
    await reducedFaq.scrollIntoViewIfNeeded();
    const reducedBtn = reducedFaq.locator("button[aria-expanded]").first();
    await reducedBtn.click();
    await expect(reducedBtn).toHaveAttribute("aria-expanded", "true");
    await reducedContext.close();
  });

  test("Chapter 4 workbench toast stays visual-only, never intersects section text, and clears on leaving the chapter", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/", { waitUntil: "networkidle" });
    await waitForHeroSettled(page);

    // Jump to Chapter 4 and trigger Attach fix
    await jumpAndWaitForChapter(page, "Jump to chapter 4: fix", /fix/i, "#chapter-patch");
    await page.locator("#chapter-patch").getByRole("button", { name: "Attach fix" }).click();

    // Only one live status region for workbenches exists and the visible toast is visual-only
    await expect(page.locator('main > [role="status"][aria-live="polite"]')).toHaveCount(1);
    const visualToastSlot = page.locator("[data-journey-toast-slot='3']");
    await expect(visualToastSlot.locator('[role="status"], [aria-live]')).toHaveCount(0);
    await expect(visualToastSlot).toContainText("Sample figures. Tested on a copy of your week");

    // Check toast bounding box does not intersect any text element in #chapter-patch
    const initialIntersections = await page.evaluate(() => {
      const slot = document.querySelector("[data-journey-toast-slot='3'] > div");
      if (!slot) return [] as string[];
      const sr = slot.getBoundingClientRect();
      if (sr.width === 0 || sr.height === 0) return [] as string[];
      const hits: string[] = [];
      for (const el of document.querySelectorAll(
        "#chapter-patch p, #chapter-patch h2, #chapter-patch span, #chapter-patch a, #chapter-patch button"
      )) {
        if (slot.contains(el)) continue;
        const r = el.getBoundingClientRect();
        if (r.width === 0 || r.height === 0) continue;
        const overlapX = r.left < sr.right - 1 && r.right > sr.left + 1;
        const overlapY = r.top < sr.bottom - 1 && r.bottom > sr.top + 1;
        if (overlapX && overlapY) {
          hits.push(el.textContent?.trim().slice(0, 40) ?? el.tagName);
        }
      }
      return hits;
    });
    expect(initialIntersections).toEqual([]);

    // Scroll through every remaining landing section: leaving Chapter 4 clears the visual toast cleanly
    for (const sel of [
      "#chapter-proof",
      "#chapter-safety",
      "#privacy-flow",
      "#compare-tools",
      "#faq",
      "#chapter-begin",
    ]) {
      await page.locator(sel).scrollIntoViewIfNeeded();
      await expect
        .poll(() =>
          page.evaluate((sectionSelector) => {
            const toasts = Array.from(document.querySelectorAll("[data-journey-toast-slot] > div"));
            const sec = document.querySelector(sectionSelector);
            if (!sec) return 0;
            let collisions = 0;
            const textNodes = sec.querySelectorAll(
              "p, h1, h2, h3, h4, li, span, a, button, td, th, label, dt, dd"
            );
            for (const toast of toasts) {
              const tr = toast.getBoundingClientRect();
              if (tr.width <= 1 || tr.height <= 1) continue;
              for (const node of textNodes) {
                if (toast.contains(node)) continue;
                const nr = node.getBoundingClientRect();
                if (nr.width <= 1 || nr.height <= 1) continue;
                if (
                  nr.left < tr.right - 1 &&
                  nr.right > tr.left + 1 &&
                  nr.top < tr.bottom - 1 &&
                  nr.bottom > tr.top + 1
                ) {
                  collisions += 1;
                }
              }
            }
            return collisions;
          }, sel)
        )
        .toBe(0);
    }

    await expect(visualToastSlot).toBeEmpty();
  });

  test("4x CPU throttling keeps ThreadCanvas and scroll responsive", async ({ page, context }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/", { waitUntil: "networkidle" });
    await waitForHeroSettled(page);

    const cdp = await context.newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });

    const canvasBox = await page.locator("canvas").boundingBox();
    expect(canvasBox).not.toBeNull();
    if (canvasBox) {
      await page.mouse.move(canvasBox.x + 80, canvasBox.y + 80);
      await page.mouse.move(canvasBox.x + 260, canvasBox.y + 180, { steps: 12 });
    }

    const fps = await page.evaluate(
      () =>
        new Promise<number>((resolve) => {
          const times: number[] = [];
          const start = performance.now();
          const tick = (now: number) => {
            times.push(now);
            if (now - start < 1000) {
              requestAnimationFrame(tick);
            } else {
              const elapsedSec = (times[times.length - 1] - times[0]) / 1000;
              resolve(elapsedSec > 0 ? Math.round((times.length - 1) / elapsedSec) : 0);
            }
          };
          requestAnimationFrame(tick);
        })
    );

    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    await cdp.detach();
    console.log(`[4x-cpu-throttle] measured ThreadCanvas rAF FPS: ${fps}`);
    test.info().annotations.push({ type: "4x-cpu-fps", description: `${fps} fps` });
    expect(fps).toBeGreaterThanOrEqual(40);
  });
});
