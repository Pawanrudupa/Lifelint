import { expect, type Locator, type Page } from "../fixtures";
import type { GoldenPathInteraction } from "./golden-path";

export interface RecordedPointerEvent {
  type: string;
  tag: string;
  detail: number;
  pointerType: string;
}

export interface SmallButtonFinding {
  step: string;
  label: string;
  height: number;
  isPrimary: boolean;
}

declare global {
  interface Window {
    __lifelintMouseEvents?: RecordedPointerEvent[];
  }
}

/**
 * Installs a capture-phase listener before any navigation that records any
 * mouse/pointer event or non-keyboard click (`detail !== 0` or non-empty `pointerType`).
 */
export async function installMouseEventGuard(page: Page): Promise<void> {
  await page.addInitScript(() => {
    window.__lifelintMouseEvents = [];
    const record = (event: Event) => {
      const target =
        event.target instanceof Element ? event.target.tagName.toLowerCase() : "window";
      const mouse = event as MouseEvent & { pointerType?: string };
      if (event.type === "click") {
        const isKeyboardSynthetic =
          mouse.detail === 0 &&
          mouse.clientX === 0 &&
          mouse.clientY === 0 &&
          (!mouse.pointerType || mouse.pointerType === "");
        if (isKeyboardSynthetic) {
          return;
        }
      }
      window.__lifelintMouseEvents?.push({
        type: event.type,
        tag: target,
        detail: typeof mouse.detail === "number" ? mouse.detail : -1,
        pointerType: typeof mouse.pointerType === "string" ? mouse.pointerType : "",
      });
    };
    for (const type of [
      "pointerdown",
      "pointerup",
      "pointermove",
      "mousedown",
      "mouseup",
      "touchstart",
      "touchend",
      "click",
    ]) {
      window.addEventListener(type, record, { capture: true, passive: true });
    }
  });
}

export async function readRecordedMouseEvents(page: Page): Promise<RecordedPointerEvent[]> {
  return page.evaluate(() => window.__lifelintMouseEvents ?? []);
}

export async function assertVisibleFocus(page: Page): Promise<void> {
  const focusInfo = await page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    if (!el || el === document.body || el === document.documentElement) {
      return { valid: false, reason: "activeElement is body/html", tag: "", text: "" };
    }
    const rect = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    const outlineWidth = Number.parseFloat(cs.outlineWidth || "0");
    const hasOutline = cs.outlineStyle !== "none" && outlineWidth > 0;
    const hasBoxShadow = cs.boxShadow !== "none" && cs.boxShadow !== "";
    const focusVisible = el.matches(":focus-visible");
    return {
      valid: rect.width > 0 && rect.height > 0 && (focusVisible || hasOutline || hasBoxShadow),
      reason: focusVisible
        ? "focus-visible"
        : `outline=${cs.outlineStyle} ${cs.outlineWidth}, shadow=${cs.boxShadow}`,
      tag: el.tagName.toLowerCase(),
      text: (el.innerText || el.getAttribute("aria-label") || el.id || "").trim().slice(0, 40),
    };
  });
  expect(
    focusInfo.valid,
    `Expected visible keyboard focus on ${focusInfo.tag} ("${focusInfo.text}"), got: ${focusInfo.reason}`
  ).toBe(true);
}

async function tabUntilFocused(page: Page, locator: Locator): Promise<void> {
  await expect(locator).toBeVisible({ timeout: 15_000 });
  await expect(locator).toBeEnabled({ timeout: 15_000 });
  const targetHandle = await locator.elementHandle();
  if (!targetHandle) {
    throw new Error("Target locator element handle was not found.");
  }

  for (let i = 0; i < 160; i += 1) {
    const isFocused = await page.evaluate((el) => document.activeElement === el, targetHandle);
    if (isFocused) {
      await assertVisibleFocus(page);
      return;
    }
    await page.keyboard.press("Tab");
  }

  const debugActive = await page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    return el ? `${el.tagName.toLowerCase()}#${el.id}.${el.className}` : "none";
  });
  throw new Error(`Could not reach target via Tab within 160 presses (last=${debugActive}).`);
}

export function createKeyboardInteraction(page: Page): GoldenPathInteraction {
  return {
    activate: async (locator) => {
      await tabUntilFocused(page, locator);
      await page.keyboard.press("Enter");
    },
    setChecked: async (locator, checked) => {
      await tabUntilFocused(page, locator);
      const isChecked = await locator.isChecked();
      if (isChecked !== checked) {
        await page.keyboard.press("Space");
      }
    },
    selectValue: async (locator, value) => {
      await tabUntilFocused(page, locator);
      const delta = await locator.evaluate((el, targetValue) => {
        const select = el as HTMLSelectElement;
        const options = Array.from(select.options);
        const currentIdx = select.selectedIndex;
        const targetIdx = options.findIndex((opt) => opt.value === targetValue);
        if (targetIdx === -1) {
          throw new Error(`Option "${targetValue}" not found in select#${select.id}`);
        }
        return targetIdx - currentIdx;
      }, value);
      const key = delta >= 0 ? "ArrowDown" : "ArrowUp";
      for (let i = 0; i < Math.abs(delta); i += 1) {
        await page.keyboard.press(key);
      }
      await expect(locator).toHaveValue(value);
    },
  };
}

export async function verifyEditDialogKeyboardTrapAndEscape(page: Page): Promise<void> {
  const titleInput = page.locator("#edit-event-title");
  await expect(titleInput).toBeFocused();
  await assertVisibleFocus(page);

  for (let i = 0; i < 10; i += 1) {
    await page.keyboard.press("Tab");
    const inside = await page.evaluate(() => {
      const dlg = document.querySelector('[data-testid="action-edit-dialog"]');
      return Boolean(dlg && document.activeElement && dlg.contains(document.activeElement));
    });
    expect(inside, `Tab ${i + 1} escaped modal focus trap`).toBe(true);
    await assertVisibleFocus(page);
  }

  for (let i = 0; i < 2; i += 1) {
    await page.keyboard.press("Shift+Tab");
    const inside = await page.evaluate(() => {
      const dlg = document.querySelector('[data-testid="action-edit-dialog"]');
      return Boolean(dlg && document.activeElement && dlg.contains(document.activeElement));
    });
    expect(inside, `Shift+Tab ${i + 1} escaped modal focus trap`).toBe(true);
  }

  await page.keyboard.press("Escape");
  const dialog = page.getByTestId("action-edit-dialog");
  await expect(dialog).toHaveCount(0);

  const editStep1Btn = page.getByTestId("edit-action-btn-p_001_a_1");
  await expect(editStep1Btn).toBeFocused();
  await assertVisibleFocus(page);

  // Re-open with Enter so the journey edits and saves step 1
  await page.keyboard.press("Enter");
  await expect(dialog).toBeVisible();
  await expect(titleInput).toBeFocused();
}

export async function assertNoRunningTransformAnimations(
  page: Page,
  stepName: string
): Promise<void> {
  const runningTransforms = await page.evaluate(() => {
    const offending: string[] = [];
    for (const anim of document.getAnimations()) {
      if (anim.playState !== "running") continue;
      const effect = anim.effect as KeyframeEffect | null;
      if (!effect || typeof effect.getKeyframes !== "function") continue;
      const frames = effect.getKeyframes();
      const hasTransform = frames.some(
        (frame) => typeof frame.transform === "string" && frame.transform !== "none"
      );
      if (hasTransform) {
        const target = effect.target as Element | null;
        offending.push(
          `${target?.tagName?.toLowerCase() ?? "unknown"}[${target?.getAttribute("data-testid") ?? ""}]`
        );
      }
    }
    return offending;
  });
  expect(
    runningTransforms,
    `Reduced motion (${stepName}) had running transform animations: ${runningTransforms.join(", ")}`
  ).toEqual([]);
}

export async function assertMobile390LayoutAndTargets(
  page: Page,
  stepName: string,
  findings: SmallButtonFinding[]
): Promise<void> {
  const result = await page.evaluate((currentStep) => {
    const overflow = document.documentElement.scrollWidth - window.innerWidth;
    const clipped: string[] = [];
    const primaryTooSmall: Array<{
      step: string;
      label: string;
      height: number;
      isPrimary: boolean;
    }> = [];

    const controls = Array.from(
      document.querySelectorAll<HTMLElement>(
        'button, a[href], input:not([type="hidden"]), select, textarea'
      )
    );
    for (const el of controls) {
      const style = getComputedStyle(el);
      if (style.display === "none" || style.visibility === "hidden") continue;
      const rect = el.getBoundingClientRect();
      if (rect.width === 0 || rect.height === 0) continue;
      if (el.closest(".sr-only") || el.classList.contains("sr-only")) continue;

      const label = (
        el.innerText ||
        el.getAttribute("aria-label") ||
        el.getAttribute("data-testid") ||
        el.id ||
        el.tagName
      )
        .replace(/\s+/g, " ")
        .trim()
        .slice(0, 45);

      if (rect.left < -1 || rect.right > window.innerWidth + 1) {
        clipped.push(`${label} [${Math.round(rect.left)}..${Math.round(rect.right)}]`);
      }

      const isPrimary = el.classList.contains("tactile-btn-primary");
      if (isPrimary && rect.height < 44) {
        primaryTooSmall.push({
          step: currentStep,
          label,
          height: Number(rect.height.toFixed(1)),
          isPrimary: true,
        });
      }
    }

    return {
      overflow,
      scrollWidth: document.documentElement.scrollWidth,
      innerWidth: window.innerWidth,
      clipped,
      primaryTooSmall,
    };
  }, stepName);

  expect(
    result.overflow,
    `Horizontal overflow at step "${stepName}": scrollWidth=${result.scrollWidth} > innerWidth=${result.innerWidth}`
  ).toBeLessThanOrEqual(1);
  expect(
    result.clipped,
    `Controls clipped outside 390px at step "${stepName}": ${result.clipped.join(", ")}`
  ).toEqual([]);
  findings.push(...result.primaryTooSmall);
}
