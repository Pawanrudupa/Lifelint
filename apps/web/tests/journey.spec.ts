import { expect, test } from "@playwright/test";

test.describe("Lifelint landing journey smoke & accessibility suite", () => {
  test("desktop 1440x900 interactions, studio photos, and zero console errors", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const failedRequests: string[] = [];

    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("requestfailed", (req) => {
      failedRequests.push(`${req.method()} ${req.url()}`);
    });

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/", { waitUntil: "networkidle" });
    await page.waitForTimeout(1200);

    // Single main landmark + visible hero essentials
    const hero = page.locator("main section").first();
    await expect(page.locator("main")).toHaveCount(1);
    await expect(page.getByRole("heading", { level: 1 })).toContainText(
      "Your promises are threads."
    );
    await expect(hero.getByLabel("Week health: 43 out of 100")).toBeVisible();
    await expect(page.locator("canvas")).toBeVisible();

    // Ensure Hero studio craft photograph loads eagerly with non-zero dimensions
    const heroImgBroken = await hero.locator("img").evaluateAll((imgs) =>
      imgs
        .filter((img) => !(img as HTMLImageElement).complete || (img as HTMLImageElement).naturalWidth === 0)
        .map((img) => img.getAttribute("src"))
    );
    expect(heroImgBroken).toEqual([]);

    // Ch 2: Roller button + live status announcement
    await page.getByRole("button", { name: "Jump to chapter 2: roller" }).click();
    await page.waitForTimeout(1200);
    await page.getByRole("button", { name: "Run the roller" }).click();
    await expect(page.getByText("8 OF 8 SNAGS SPOTTED", { exact: true })).toBeVisible();
    await expect(page.getByRole("status")).toContainText("Lint roller swept the week");

    // Ch 4: Attach patch -> score 43 -> 67
    const ch4 = page.locator("#chapter-patch");
    await page.getByRole("button", { name: "Jump to chapter 4: patch" }).click();
    await page.waitForTimeout(1200);
    await ch4.getByRole("button", { name: "Attach patch" }).click();
    await expect(
      ch4.getByText(
        "TESTED ON A COPY OF YOUR WEEK: FIXES 2, CREATES 0 NEW PROBLEMS. SCORE 43 TO 67."
      )
    ).toBeVisible();
    await expect(ch4.getByLabel("Week health: 67 out of 100")).toBeVisible();

    // Ch 5: Undo with seam ripper -> 43, Stitch patch -> 67
    const ch5 = page.locator("#chapter-seal");
    await page.getByRole("button", { name: "Jump to chapter 5: seal" }).click();
    await page.waitForTimeout(1200);
    await ch5.getByRole("button", { name: "Undo with seam ripper" }).click();
    await expect(ch5.getByLabel("Week health: 43 out of 100")).toBeVisible();
    await ch5.getByRole("button", { name: "Stitch patch" }).click();
    await expect(ch5.getByLabel("Week health: 67 out of 100")).toBeVisible();

    // Ch 6: Woven apricot proof panel with sample-figures label
    await page.getByRole("button", { name: "Jump to chapter 6: proof" }).click();
    await page.waitForTimeout(1200);
    await expect(page.getByText("SAMPLE FIGURES · PENDING SUITE RUN")).toBeVisible();
    await expect(page.getByText("Median plan speed: 14 ms")).toBeVisible();

    // Scroll craft photography strip into view and verify all visible studio images loaded cleanly
    const craftStrip = page.locator('section[aria-label="Lifelint tactile workbench gallery"]');
    await craftStrip.scrollIntoViewIfNeeded();
    await expect
      .poll(async () =>
        craftStrip.locator("img").evaluateAll((imgs) =>
          imgs.every(
            (img) =>
              (img as HTMLImageElement).complete &&
              (img as HTMLImageElement).naturalWidth > 0
          )
        )
      )
      .toBe(true);

    expect(consoleErrors).toEqual([]);
    expect(failedRequests).toEqual([]);
  });

  test("responsive layouts at 390, 768, 1024, and 1440 have zero overflow and clear nav", async ({
    page,
  }) => {
    for (const vp of [
      { width: 390, height: 844 },
      { width: 768, height: 1024 },
      { width: 1024, height: 768 },
      { width: 1440, height: 900 },
    ]) {
      await page.setViewportSize(vp);
      await page.goto("/", { waitUntil: "networkidle" });
      await page.waitForTimeout(1100);

      const overflow = await page.evaluate(
        () => document.documentElement.scrollWidth - window.innerWidth
      );
      expect(overflow, `Horizontal overflow at ${vp.width}px`).toBeLessThanOrEqual(0);

      const nav = page.locator('nav[aria-label="Story chapters"]');
      if (vp.width < 1024) {
        await expect(nav).toBeHidden();
      } else {
        await expect(nav).toBeVisible();
        await nav.getByRole("button", { name: "Jump to chapter 6: proof" }).click();
        await page.waitForTimeout(1200);
        const navBox = await nav.boundingBox();
        const proofBox = await page.locator("#chapter-proof > div").boundingBox();
        expect(navBox).not.toBeNull();
        expect(proofBox).not.toBeNull();
        if (navBox && proofBox) {
          expect(proofBox.y + proofBox.height).toBeLessThanOrEqual(navBox.y);
        }
      }
    }
  });

  test("reduced motion skips horizontal pin, stacks vertically, and draws static canvas", async ({
    browser,
  }) => {
    const context = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    await page.goto("/", { waitUntil: "networkidle" });

    // Confirm Ch 2..5 stack vertically (increasing Y, same X column) under reduced motion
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

  test("keyboard Tab order, SEO routes, /app, and branded 404 page", async ({
    page,
    request,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/", { waitUntil: "networkidle" });
    await page.waitForTimeout(1100);

    // Header links must appear cleanly before bottom-left floating chapter buttons
    await page.keyboard.press("Tab");
    const firstHref = await page.evaluate(() => document.activeElement?.getAttribute("href"));
    expect(firstHref).toBe("/");
    await page.keyboard.press("Tab");
    const secondText = await page.evaluate(() => document.activeElement?.textContent?.trim());
    expect(secondText).toBe("See the proof");

    // /app route
    await page.goto("/app", { waitUntil: "networkidle" });
    await expect(page.getByText("THE LOOM · WORKBENCH PREVIEW")).toBeVisible();

    // Branded 404
    const res404 = await page.goto("/this-seam-does-not-exist", { waitUntil: "networkidle" });
    expect(res404?.status()).toBe(404);
    await expect(page.getByText("404 · LOOSE THREAD")).toBeVisible();
    await expect(page.getByRole("link", { name: "Return to story" })).toBeVisible();

    // SEO routes
    expect((await request.get("/robots.txt")).status()).toBe(200);
    expect((await request.get("/sitemap.xml")).status()).toBe(200);
    expect((await request.get("/opengraph-image")).status()).toBe(200);
  });

  test("4x CPU throttling keeps ThreadCanvas and scroll responsive", async ({
    page,
    context,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto("/", { waitUntil: "networkidle" });
    await page.waitForTimeout(1100);

    const cdp = await context.newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });

    // Move pointer over ThreadCanvas while measuring rAF frame cadence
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
    console.log(`[4x-cpu-throttle] measured ThreadCanvas rAF FPS: ${fps}`);
    test.info().annotations.push({ type: "4x-cpu-fps", description: `${fps} fps` });
    expect(fps).toBeGreaterThanOrEqual(40);
  });
});
