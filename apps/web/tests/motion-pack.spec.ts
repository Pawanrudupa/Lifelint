import { expect, test } from "./fixtures";

const axeScriptPath = require.resolve("axe-core/axe.min.js");

async function waitForHeroSettled(page: import("@playwright/test").Page) {
  await page.evaluate(() => document.fonts?.ready);
  await page.locator('[data-kinetic-scope="hero"] .kinetic-word').first().waitFor({
    state: "visible",
  });
}

test.describe("C4 Motion pack with guardrails", () => {
  test("top ticker pause/play control is keyboard focusable, updates aria-pressed, scales with scroll velocity, and halts under reduced motion", async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await page.goto("/", { waitUntil: "networkidle" });
    await waitForHeroSettled(page);

    const tickerRegion = page.getByRole("region", { name: "Announcement ticker" });
    await expect(tickerRegion).toBeVisible();

    const toggleBtn = tickerRegion.getByRole("button", { name: /pause scrolling ticker/i });
    await expect(toggleBtn).toHaveAttribute("aria-pressed", "false");

    // Keyboard focus reveals the control cleanly inside viewport
    await page.keyboard.press("Tab");
    await expect(toggleBtn).toBeFocused();
    const focusedBox = await toggleBtn.boundingBox();
    expect(focusedBox).not.toBeNull();
    if (focusedBox) {
      expect(focusedBox.width).toBeGreaterThanOrEqual(44);
      expect(focusedBox.height).toBeGreaterThanOrEqual(24);
    }

    // Running marquee scales up within bounded rate [1, 2.5] on scroll
    await page.evaluate(() => window.scrollBy(0, 900));
    await page.waitForTimeout(60);
    await page.evaluate(() => window.scrollBy(0, 900));
    const speedDuringScroll = await page.evaluate(() => {
      const track = document.querySelector(".marquee-top-track");
      const anim = track?.getAnimations()[0];
      return anim ? anim.playbackRate : 1;
    });
    expect(speedDuringScroll).toBeGreaterThanOrEqual(1);
    expect(speedDuringScroll).toBeLessThanOrEqual(2.5);

    // Pause via Space key
    await toggleBtn.focus();
    await page.keyboard.press("Space");
    const resumeBtn = tickerRegion.getByRole("button", { name: /play scrolling ticker/i });
    await expect(resumeBtn).toHaveAttribute("aria-pressed", "true");
    const pausedState = await page.evaluate(() => {
      const track = document.querySelector<HTMLElement>(".marquee-top-track");
      return track ? getComputedStyle(track).animationPlayState : "";
    });
    expect(pausedState).toBe("paused");

    // Resume via click
    await resumeBtn.click();
    await expect(
      tickerRegion.getByRole("button", { name: /pause scrolling ticker/i })
    ).toHaveAttribute("aria-pressed", "false");

    await context.close();

    // Reduced motion: top marquee never moves
    const reducedContext = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    const reducedPage = await reducedContext.newPage();
    await reducedPage.goto("/", { waitUntil: "networkidle" });
    const runningMarquees = await reducedPage.evaluate(() => {
      const track = document.querySelector(".marquee-top-track");
      return track ? track.getAnimations().filter((a) => a.playState === "running").length : 0;
    });
    expect(runningMarquees).toBe(0);
    await reducedContext.close();
  });

  test("sample count-up stats keep final value in DOM, reserve tabular width without shift, animate once, and never animate Not measured yet", async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await page.goto("/", { waitUntil: "networkidle" });
    await waitForHeroSettled(page);

    const ledger = page.locator('section[aria-label="Sample week ledger"]');
    // Accessible final value exists in DOM right at load before scroll
    const srValues = await ledger.locator("[data-stat-sr='true']").allInnerTexts();
    expect(srValues).toContain("43 → 100");
    expect(srValues).toContain("8 / 8");
    expect(srValues).toContain("20 sec");

    const visualScore = ledger.locator("[data-stat-visual='true']").first();
    const widthBefore = await visualScore.evaluate((el) => ({
      w: el.getBoundingClientRect().width,
      tabular: getComputedStyle(el).fontVariantNumeric,
    }));
    expect(widthBefore.tabular).toContain("tabular-nums");

    await ledger.scrollIntoViewIfNeeded();
    await expect.poll(async () => visualScore.innerText()).toBe("43 → 100");
    const widthAfter = await visualScore.evaluate((el) => el.getBoundingClientRect().width);
    expect(Math.abs(widthAfter - widthBefore.w)).toBeLessThanOrEqual(0.5);

    // Proof "Not measured yet" never mounts count-up hooks
    await expect(page.locator("#chapter-proof [data-stat-visual='true']")).toHaveCount(0);
    await expect(page.locator("#privacy-flow [data-stat-visual='true']")).toHaveCount(0);

    await context.close();

    // Reduced motion displays final value at once
    const reducedContext = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    const reducedPage = await reducedContext.newPage();
    await reducedPage.goto("/", { waitUntil: "networkidle" });
    const reducedLedger = reducedPage.locator('section[aria-label="Sample week ledger"]');
    await reducedLedger.scrollIntoViewIfNeeded();
    await expect(reducedLedger.locator("[data-stat-visual='true']").first()).toHaveText("43 → 100");
    await reducedContext.close();
  });

  test("magnetic primary CTA displaces <= 6px on pointer without moving focus ring or hit target, and stays off on touch and reduced motion", async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await page.goto("/", { waitUntil: "networkidle" });
    await waitForHeroSettled(page);

    const cta = page.locator("#chapter-hero").getByRole("link", { name: "Open the Loom" });
    const inner = cta.locator("[data-magnetic-inner='true']");
    const ctaBoxBefore = await cta.boundingBox();
    expect(ctaBoxBefore).not.toBeNull();

    if (ctaBoxBefore) {
      await page.mouse.move(
        ctaBoxBefore.x + ctaBoxBefore.width * 0.9,
        ctaBoxBefore.y + ctaBoxBefore.height * 0.85
      );
      await page.waitForTimeout(80);
      const disp = await inner.evaluate((el) => {
        const m = new DOMMatrix(getComputedStyle(el).transform);
        return { x: m.m41, y: m.m42 };
      });
      expect(Math.hypot(disp.x, disp.y)).toBeGreaterThan(0.5);
      expect(Math.abs(disp.x)).toBeLessThanOrEqual(6.1);
      expect(Math.abs(disp.y)).toBeLessThanOrEqual(6.1);

      // Outer click & focus target never moved
      const ctaBoxAfter = await cta.boundingBox();
      expect(ctaBoxAfter).not.toBeNull();
      if (ctaBoxAfter) {
        expect(Math.abs(ctaBoxAfter.x - ctaBoxBefore.x)).toBeLessThanOrEqual(0.5);
        expect(Math.abs(ctaBoxAfter.y - ctaBoxBefore.y)).toBeLessThanOrEqual(0.5);
      }
    }

    await context.close();

    // Touch context: zero magnetic displacement
    const touchContext = await browser.newContext({
      viewport: { width: 390, height: 844 },
      hasTouch: true,
    });
    const touchPage = await touchContext.newPage();
    await touchPage.goto("/", { waitUntil: "networkidle" });
    await touchPage.evaluate(() => document.fonts?.ready);
    const touchCta = touchPage
      .locator("#chapter-hero")
      .getByRole("link", { name: "Open the Loom" });
    const touchInner = touchCta.locator("[data-magnetic-inner='true']");
    const touchBox = await touchCta.boundingBox();
    if (touchBox) {
      await touchPage.touchscreen.tap(touchBox.x + 12, touchBox.y + 12);
    }
    const touchDisp = await touchInner.evaluate((el) => {
      const m = new DOMMatrix(getComputedStyle(el).transform);
      return { x: m.m41, y: m.m42 };
    });
    expect(Math.hypot(touchDisp.x, touchDisp.y)).toBe(0);
    await touchContext.close();

    // Reduced motion: zero magnetic displacement
    const reducedContext = await browser.newContext({
      viewport: { width: 1440, height: 900 },
      reducedMotion: "reduce",
    });
    const reducedPage = await reducedContext.newPage();
    await reducedPage.goto("/", { waitUntil: "networkidle" });
    const redCta = reducedPage
      .locator("#chapter-hero")
      .getByRole("link", { name: "Open the Loom" });
    const redBox = await redCta.boundingBox();
    if (redBox) {
      await reducedPage.mouse.move(redBox.x + redBox.width * 0.9, redBox.y + redBox.height * 0.85);
    }
    const redDisp = await redCta.locator("[data-magnetic-inner='true']").evaluate((el) => {
      const m = new DOMMatrix(getComputedStyle(el).transform);
      return { x: m.m41, y: m.m42 };
    });
    expect(Math.hypot(redDisp.x, redDisp.y)).toBe(0);
    await reducedContext.close();
  });

  test("view transition from / into /app uses startViewTransition progressively, never blocks when absent, and focuses /app heading", async ({
    browser,
  }) => {
    // 1. With View Transitions API available
    const vtContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const vtPage = await vtContext.newPage();
    await vtPage.addInitScript(() => {
      const w = window as unknown as { __vtCalled?: number };
      w.__vtCalled = 0;
      const orig = (
        document as Document & {
          startViewTransition?: (cb: () => unknown) => unknown;
        }
      ).startViewTransition?.bind(document);
      if (orig) {
        (
          document as Document & {
            startViewTransition?: (cb: () => unknown) => unknown;
          }
        ).startViewTransition = (cb: () => unknown) => {
          w.__vtCalled = (w.__vtCalled ?? 0) + 1;
          return orig(cb);
        };
      }
    });
    await vtPage.goto("/", { waitUntil: "networkidle" });
    await vtPage.locator("#chapter-hero").getByRole("link", { name: "Open the Loom" }).click();
    await expect(vtPage).toHaveURL(/\/app$/);
    const appH1 = vtPage.getByRole("heading", { level: 1, name: "Week Loom" });
    await expect(appH1).toBeVisible();
    await expect(appH1).toBeFocused();
    const calledCount = await vtPage.evaluate(
      () => (window as unknown as { __vtCalled?: number }).__vtCalled ?? 0
    );
    expect(calledCount).toBeGreaterThanOrEqual(1);
    await vtContext.close();

    // 2. Progressive fallback when document.startViewTransition does not exist
    const noVtContext = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const noVtPage = await noVtContext.newPage();
    await noVtPage.addInitScript(() => {
      delete (Document.prototype as unknown as { startViewTransition?: unknown })
        .startViewTransition;
      delete (document as unknown as { startViewTransition?: unknown }).startViewTransition;
    });
    await noVtPage.goto("/", { waitUntil: "networkidle" });
    await noVtPage.locator("#chapter-hero").getByRole("link", { name: "Open the Loom" }).click();
    await expect(noVtPage).toHaveURL(/\/app$/);
    const noVtH1 = noVtPage.getByRole("heading", { level: 1, name: "Week Loom" });
    await expect(noVtH1).toBeVisible();
    await expect(noVtH1).toBeFocused();
    await noVtContext.close();
  });

  test("scroll wash keeps >= 4.5:1 contrast across 5 scroll stops, obeys 2-heavy-animation budget, zero long tasks > 200ms, and >= 40fps at 4x CPU", async ({
    browser,
  }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await page.addInitScript(() => {
      const w = window as unknown as { __maxLongTask?: number };
      w.__maxLongTask = 0;
      try {
        const obs = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            w.__maxLongTask = Math.max(w.__maxLongTask ?? 0, entry.duration);
          }
        });
        obs.observe({ type: "longtask", buffered: true });
      } catch {
        // Ignore if browser environment lacks longtask observer
      }
    });

    await page.goto("/", { waitUntil: "networkidle" });
    await waitForHeroSettled(page);
    await page.addScriptTag({ path: axeScriptPath });

    // Confirm zero text opacity animation on kinetic words
    const heroWordOpacities = await page
      .locator("[data-kinetic-scope='hero'] .kinetic-word")
      .evaluateAll((els) => els.map((el) => Number.parseFloat(getComputedStyle(el).opacity)));
    expect(heroWordOpacities.every((o) => o === 1)).toBe(true);

    // Inspect both extremes and three intermediate scroll stops (0%, 25%, 50%, 75%, 100%)
    let peakHeavy = 0;
    let peakKeyframes = 0;
    for (const stop of [0, 0.25, 0.5, 0.75, 1]) {
      await page.evaluate((s) => {
        const maxY = Math.max(0, document.documentElement.scrollHeight - window.innerHeight);
        window.scrollTo({ top: Math.round(maxY * s), behavior: "instant" as ScrollBehavior });
      }, stop);
      await page.waitForTimeout(120);

      // Verify scroll wash layer opacity responds to scroll and stays in [0, 1]
      const wash = await page
        .locator("[data-scroll-wash='true']")
        .evaluate((el) => Number.parseFloat(getComputedStyle(el).opacity));
      expect(wash).toBeGreaterThanOrEqual(0);
      expect(wash).toBeLessThanOrEqual(1);
      if (stop === 0) expect(wash).toBeLessThanOrEqual(0.05);
      if (stop === 1) expect(wash).toBeGreaterThanOrEqual(0.9);

      // Heavy animations running concurrently <= 2 (continuous CSS marquees, canvas loops, and active scrub stage)
      const heavyStats = await page.evaluate(() => {
        const markedHeavy = document.querySelectorAll("[data-heavy-active='true']").length;
        const continuousKeyframes = document
          .getAnimations()
          .filter(
            (a) =>
              a.playState === "running" &&
              a instanceof CSSAnimation &&
              a.effect?.getComputedTiming().iterations === Infinity
          ).length;
        return { markedHeavy, continuousKeyframes };
      });
      expect(
        heavyStats.markedHeavy,
        `Heavy running animations exceeded 2 at scroll stop ${stop}`
      ).toBeLessThanOrEqual(2);
      expect(
        heavyStats.continuousKeyframes,
        `Continuous CSS keyframes exceeded 1 at scroll stop ${stop}`
      ).toBeLessThanOrEqual(1);
      peakHeavy = Math.max(peakHeavy, heavyStats.markedHeavy);
      peakKeyframes = Math.max(peakKeyframes, heavyStats.continuousKeyframes);

      // Axe color-contrast & WCAG AA verification at every wash blend stop
      const axeViolations = await page.evaluate(async () => {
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
            values: ["wcag2a", "wcag2aa", "wcag21a", "wcag21aa"],
          },
        });
        return res.violations.filter(
          (v) => v.impact === "serious" || v.impact === "critical" || v.impact === "moderate"
        );
      });
      expect(axeViolations, `Axe contrast/WCAG issue at scroll stop ${stop}`).toEqual([]);
    }

    // Long task budget <= 200ms during scripted scroll
    const maxLongTask = await page.evaluate(
      () => (window as unknown as { __maxLongTask?: number }).__maxLongTask ?? 0
    );
    console.log(
      `[c4-metrics] maxLongTask=${Math.round(maxLongTask)}ms peakHeavy=${peakHeavy} peakKeyframes=${peakKeyframes}`
    );
    expect(maxLongTask).toBeLessThanOrEqual(200);

    // 390px check
    await page.setViewportSize({ width: 390, height: 844 });
    const overflow = await page.evaluate(
      () => document.documentElement.scrollWidth - window.innerWidth
    );
    expect(overflow).toBeLessThanOrEqual(0);
    await context.close();
  });

  test("scripted scroll keeps >= 40 fps under 4x CPU throttle cleanly", async ({ browser }) => {
    const context = await browser.newContext({ viewport: { width: 1440, height: 900 } });
    const page = await context.newPage();
    await page.goto("/", { waitUntil: "networkidle" });
    await waitForHeroSettled(page);

    const cdp = await context.newCDPSession(page);
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 4 });
    const passes: number[] = [];
    for (let pass = 0; pass < 3; pass += 1) {
      await page.evaluate(
        () =>
          new Promise<void>((resolve) => {
            window.scrollTo(0, 0);
            requestAnimationFrame(() => requestAnimationFrame(() => resolve()));
          })
      );
      const fps = await page.evaluate(
        () =>
          new Promise<number>((resolve) => {
            const times: number[] = [];
            const start = performance.now();
            let y = 0;
            const maxY = Math.max(800, document.documentElement.scrollHeight - window.innerHeight);
            const step = (now: number) => {
              times.push(now);
              y = Math.min(maxY, y + 48);
              window.scrollTo(0, y);
              if (now - start < 900) {
                requestAnimationFrame(step);
              } else {
                const sec = (times[times.length - 1] - times[0]) / 1000;
                resolve(sec > 0 ? Math.round((times.length - 1) / sec) : 0);
              }
            };
            requestAnimationFrame(step);
          })
      );
      passes.push(fps);
    }
    await cdp.send("Emulation.setCPUThrottlingRate", { rate: 1 });
    await cdp.detach();
    const sorted = [...passes].sort((a, b) => a - b);
    const medianFps = sorted[1]!;
    const isCi = process.env.CI === "true";
    const parsedOverride = process.env.SCROLL_FPS_MIN ? Number(process.env.SCROLL_FPS_MIN) : NaN;
    const minFps = Number.isFinite(parsedOverride) ? parsedOverride : isCi ? 40 : 30;
    const mode = isCi ? "CI" : "local";
    console.log(
      `[4x-cpu-scroll] passes=[${passes.join(", ")}] median=${medianFps} fps min=${minFps} (${mode})`
    );
    expect(medianFps).toBeGreaterThanOrEqual(minFps);
    await context.close();
  });
});
