import fs from "node:fs";
import path from "node:path";
import { expect, test, type Page } from "@playwright/test";
import { assertLegibleAndNoOverflow, runAxeCheck } from "./helpers/merge-flow";

async function maybeSaveScreenshot(page: Page, fileName: string): Promise<void> {
  const dir = process.env.LIFELINT_SCREENSHOT_DIR?.trim();
  if (!dir) return;
  fs.mkdirSync(dir, { recursive: true });
  await page.screenshot({ path: path.join(dir, fileName), fullPage: true });
}

async function assertNoRawTimestamps(page: Page): Promise<void> {
  const mainText = await page.locator("main").innerText();
  expect(mainText).not.toMatch(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/);
  expect(mainText).not.toMatch(/\+\d{2}:\d{2}\b|\.\d{3,}Z\b/);
}

async function prepareAndMergeSendPatch(
  page: Page,
  options: { keyboard?: boolean; verifyBeforeAfterDraftPanel?: boolean } = {}
): Promise<{ draftPatchId: string; sendPatchId: string }> {
  await page.goto("/app", { waitUntil: "networkidle" });
  await expect(page.getByText("THE LOOM · NOT SCANNED YET")).toBeVisible();

  await page.getByRole("button", { name: "Scan my week" }).click();
  await expect(page.getByRole("button", { name: "Scan my week" })).toBeEnabled({ timeout: 10_000 });

  await page.getByRole("button", { name: "Plan fixes" }).click();
  await expect(page.getByTestId("fixes-ready-section")).toBeVisible({ timeout: 15_000 });

  if (options.verifyBeforeAfterDraftPanel) {
    await expect(page.getByTestId("fixes-send-reply-section")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Prepare to send" })).toHaveCount(0);
    await expect(page.getByText("Send reply", { exact: true })).toHaveCount(0);
  }

  await page.locator('[data-patch-card="p_005"] a').click();
  await expect(page).toHaveURL(/\/app\/patch\/p_005$/);
  await expect(page.getByTestId("stitch-plan")).toBeVisible();

  if (options.verifyBeforeAfterDraftPanel) {
    await expect(page.getByTestId("send-reply-panel")).toHaveCount(0);
    await expect(page.getByTestId("prepare-send-button")).toHaveCount(0);
    await expect(page.getByRole("button", { name: "Prepare to send" })).toHaveCount(0);
    await expect(page.getByText("Send reply", { exact: true })).toHaveCount(0);
  }

  const draftMergeBtn = page.getByTestId("merge-fix-button");
  if (options.keyboard) {
    await draftMergeBtn.focus();
    await page.keyboard.press("Enter");
  } else {
    await draftMergeBtn.click();
  }
  await expect(page.getByTestId("patch-merged-state")).toBeVisible({ timeout: 10_000 });
  if (options.keyboard) {
    await expect(page.getByTestId("merge-stitch-needle")).toHaveCount(0);
  }

  const sendPanel = page.getByTestId("send-reply-panel");
  await expect(sendPanel).toBeVisible();
  await expect(sendPanel).toContainText("Send reply");
  const prepareBtn = page.getByTestId("prepare-send-button");
  await expect(prepareBtn).toHaveText("Prepare to send");

  if (options.verifyBeforeAfterDraftPanel) {
    await page.getByTestId("merge-back-to-loom-link").click();
    await expect(page).toHaveURL(/\/app$/);
    const loomSendReply = page.getByTestId("fixes-send-reply-section");
    await expect(loomSendReply).toBeVisible();
    await expect(loomSendReply).toContainText("Send reply");
    await expect(loomSendReply.getByRole("button", { name: "Prepare to send" })).toBeVisible();
    await loomSendReply.getByRole("link", { name: "Review draft" }).click();
    await expect(page).toHaveURL(/\/app\/patch\/p_005$/);
    await expect(page.getByTestId("prepare-send-button")).toBeVisible();
  }

  if (options.keyboard) {
    await page.getByTestId("prepare-send-button").focus();
    await page.keyboard.press("Enter");
  } else {
    await page.getByTestId("prepare-send-button").click();
  }

  await expect(page).toHaveURL(/\/app\/patch\/p_(?!005$)\d+$/, { timeout: 10_000 });
  const sendPatchId = page.url().split("/").pop() ?? "";
  expect(sendPatchId).not.toBe("p_005");
  expect(sendPatchId).toMatch(/^p_\d+$/);

  await expect(page.locator("main h1")).toHaveText("Send reply to Neha");
  await expect(page.getByTestId("stitch-plan")).toContainText(
    "Cannot be undone after the settle window"
  );

  const sendMergeBtn = page.getByTestId("merge-fix-button");
  await expect(sendMergeBtn).toBeDisabled();
  await expect(sendMergeBtn).toHaveAttribute("aria-disabled", "true");
  await expect(page.getByTestId("merge-approval-needed-reason")).toHaveText(
    "1 approval still needed"
  );

  if (options.verifyBeforeAfterDraftPanel) {
    await sendMergeBtn.click({ force: true });
    await expect(page.getByTestId("patch-merge-error")).toContainText(
      "Needs your OK: sending mail is irreversible after the settle window. Tick the box on step 1."
    );
  }

  const approveCheckbox = page.locator('[data-testid^="approve-checkbox-"]');
  if (options.keyboard) {
    await approveCheckbox.focus();
    await page.keyboard.press("Space");
  } else {
    await approveCheckbox.check();
  }
  await expect(approveCheckbox).toBeChecked();
  await expect(page.getByTestId("patch-merge-error")).toHaveCount(0);
  await expect(sendMergeBtn).toBeEnabled();

  if (options.keyboard) {
    await sendMergeBtn.focus();
    await page.keyboard.press("Enter");
  } else {
    await sendMergeBtn.click();
  }

  const countdownBox = page.getByTestId(`settle-countdown-${sendPatchId}`);
  await expect(countdownBox).toBeVisible({ timeout: 10_000 });
  await expect(countdownBox).toHaveAttribute("data-settle-state", "scheduled", { timeout: 5000 });
  await expect(page.getByTestId("settle-timer")).toBeVisible();

  return { draftPatchId: "p_005", sendPatchId };
}

test.describe("Settle countdown & cancel flow (fixture mode with page.clock)", () => {
  test("merges draft -> Prepare to send -> approval gate -> countdown announcements only at start/5s/end -> Sent on patch + Week Loom", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.clock.install();

    const { sendPatchId } = await prepareAndMergeSendPatch(page, {
      verifyBeforeAfterDraftPanel: true,
    });

    const countdownBox = page.getByTestId(`settle-countdown-${sendPatchId}`);
    const timer = page.getByTestId("settle-timer");
    const liveAnnouncement = page.getByTestId("settle-live-announcement");
    const progressBar = page.getByTestId("settle-progress-bar");

    await expect(timer).toHaveAttribute("role", "timer");
    await expect(timer).toHaveText(/^Sends in (?:19|20) s$/);
    expect(await timer.evaluate((el) => el.hasAttribute("aria-live"))).toBe(false);

    await expect(page.getByTestId("settle-simulated-note")).toHaveText(
      "Sandbox: no real message is sent"
    );

    await expect(liveAnnouncement).toHaveAttribute("aria-live", "polite");
    await expect(liveAnnouncement).toHaveAttribute("role", "status");
    await expect(liveAnnouncement).toHaveText(
      "Sending in 20 s. Cancel before the countdown finishes."
    );

    const barStyle = await progressBar.evaluate((el) => ({
      transitionProperty: getComputedStyle(el).transitionProperty,
      inlineTransform: el.style.transform,
      inlineWidth: el.style.width,
    }));
    expect(barStyle.transitionProperty).toContain("transform");
    expect(barStyle.transitionProperty).not.toContain("width");
    expect(barStyle.transitionProperty).not.toBe("all");
    expect(barStyle.inlineTransform).toMatch(/^scaleX\(/);
    expect(barStyle.inlineWidth).toBe("");

    await assertNoRawTimestamps(page);
    await runAxeCheck(page);
    await assertLegibleAndNoOverflow(page);
    await maybeSaveScreenshot(page, "b11b-countdown-active-1440.png");

    // Track every change to the polite announcement region across the countdown (including state remount).
    await page.evaluate((patchId) => {
      const container = document.querySelector(`[data-testid="settle-countdown-${patchId}"]`);
      const win = window as unknown as { __settleAnnouncements?: string[] };
      const readAnnouncement = () =>
        container?.querySelector('[data-testid="settle-live-announcement"]')?.textContent ?? "";
      const initial = readAnnouncement();
      win.__settleAnnouncements = initial ? [initial] : [];
      if (!container) return;
      const observer = new MutationObserver(() => {
        const text = readAnnouncement();
        const log = win.__settleAnnouncements ?? [];
        if (text && log[log.length - 1] !== text) {
          log.push(text);
        }
        win.__settleAnnouncements = log;
      });
      observer.observe(container, { childList: true, characterData: true, subtree: true });
    }, sendPatchId);

    const initialScaleMatch = /scaleX\(([\d.]+)\)/.exec(barStyle.inlineTransform);
    const initialScale = initialScaleMatch ? Number.parseFloat(initialScaleMatch[1]!) : 1;

    // Intermediate tick (~16-17s left): timer & transform bar update, NO new announcement.
    await page.clock.fastForward(3000);
    await expect(timer).toHaveText(/^Sends in (?:15|16|17) s$/);
    await expect(liveAnnouncement).toHaveText(
      "Sending in 20 s. Cancel before the countdown finishes."
    );
    const midTransform = await progressBar.evaluate((el) => el.style.transform);
    const midScaleMatch = /scaleX\(([\d.]+)\)/.exec(midTransform);
    expect(midScaleMatch).not.toBeNull();
    expect(Number.parseFloat(midScaleMatch![1]!)).toBeLessThan(initialScale);

    // Jump to 5 seconds left: crossing 5 triggers the single 5s announcement.
    const currentSecondsText = await timer.innerText();
    const currentSeconds = Number.parseInt(currentSecondsText.replace(/\D+/g, ""), 10);
    await page.clock.fastForward((currentSeconds - 5) * 1000);
    await expect(timer).toHaveText(/^Sends in [45] s$/);
    await expect(liveAnnouncement).toHaveText("5 seconds left before send.");

    // Intermediate tick inside <=5s (e.g. 2-3s left): NO extra announcement.
    await page.clock.fastForward(2000);
    await expect(timer).toHaveText(/^Sends in [123] s$/);
    await expect(liveAnnouncement).toHaveText("5 seconds left before send.");

    // Fast-forward past expiry -> settles to Sent.
    await page.clock.fastForward(4500);
    await expect(countdownBox).toHaveAttribute("data-settle-state", "sent", { timeout: 5000 });
    await expect(page.getByTestId("settle-outcome-text")).toHaveText(
      "Sent. This can no longer be undone."
    );
    await expect(liveAnnouncement).toHaveText("Sent. This can no longer be undone.");
    await expect(page.getByTestId("patch-verification-label")).toContainText(
      "Sent. This can no longer be undone."
    );
    await expect(page.getByTestId("settle-cancel-button")).toHaveCount(0);
    await expect(page.getByTestId("sent-mail-recovery")).toBeVisible();
    await expect(page.getByTestId("sent-mail-recovery")).toContainText(
      "SENT MAIL CANNOT BE UNDONE"
    );
    const lockedUndoBtn = page.getByTestId("undo-seam-ripper-button");
    await expect(lockedUndoBtn).toBeDisabled();
    await expect(lockedUndoBtn).toHaveAttribute("aria-disabled", "true");
    await expect(page.getByTestId("settle-audit-link")).toHaveAttribute(
      "href",
      `/app/audit?patch=${sendPatchId}`
    );

    const recordedAnnouncements = await page.evaluate(
      () => (window as unknown as { __settleAnnouncements?: string[] }).__settleAnnouncements ?? []
    );
    expect(recordedAnnouncements).toEqual([
      "Sending in 20 s. Cancel before the countdown finishes.",
      "5 seconds left before send.",
      "Sent. This can no longer be undone.",
    ]);

    await assertNoRawTimestamps(page);
    await runAxeCheck(page);
    await assertLegibleAndNoOverflow(page);
    await maybeSaveScreenshot(page, "b11b-sent-patch-1440.png");

    // Navigate to Week Loom: Sent + audit trail link in fixes section, NOT on calendar grid.
    await page.getByTestId("merge-back-to-loom-link").click();
    await expect(page).toHaveURL(/\/app$/);
    const sendStatusSection = page.getByTestId("fixes-send-status-section");
    await expect(sendStatusSection).toBeVisible();
    const sendCard = sendStatusSection.locator(`[data-send-card="${sendPatchId}"]`);
    await expect(sendCard).toBeVisible();
    await expect(sendCard).toContainText("Sent");
    await expect(sendCard).toContainText("Sent. This can no longer be undone.");
    await expect(sendCard).toContainText("Sandbox: no real message is sent");
    await expect(sendCard.getByTestId(`send-review-link-${sendPatchId}`)).toHaveAttribute(
      "href",
      `/app/patch/${sendPatchId}`
    );
    await expect(sendCard.getByTestId("settle-audit-link")).toHaveAttribute(
      "href",
      `/app/audit?patch=${sendPatchId}`
    );
    await expect(sendCard.getByRole("button", { name: /undo|cancel/i })).toHaveCount(0);
    await expect(page.getByTestId("fixes-send-reply-section")).toHaveCount(0);

    const desktopGrid = page.getByTestId("week-loom-desktop");
    await expect(desktopGrid).not.toContainText("Send reply to Neha");
    await expect(desktopGrid).not.toContainText("Sent. This can no longer be undone.");
    await expect(desktopGrid).not.toContainText("Sent");

    await assertNoRawTimestamps(page);
    await runAxeCheck(page);
    await assertLegibleAndNoOverflow(page);
    await maybeSaveScreenshot(page, "b11b-sent-loom-1440.png");

    // Re-entering patch view re-fetches state and preserves final Sent outcome with disabled Undo.
    await sendCard.getByTestId(`send-review-link-${sendPatchId}`).click();
    await expect(page).toHaveURL(new RegExp(`/app/patch/${sendPatchId}$`));
    await expect(page.getByTestId(`settle-countdown-${sendPatchId}`)).toHaveAttribute(
      "data-settle-state",
      "sent"
    );
    await expect(page.getByTestId("settle-outcome-text")).toHaveText(
      "Sent. This can no longer be undone."
    );
    await expect(page.getByTestId("settle-cancel-button")).toHaveCount(0);
    await expect(page.getByTestId("undo-seam-ripper-button")).toBeDisabled();

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("cancelling inside the settle window disables button while pending, marks reverted, and restores Prepare to send", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.clock.install();

    const { sendPatchId } = await prepareAndMergeSendPatch(page);
    await page.clock.fastForward(4000);
    await expect(page.getByTestId("settle-timer")).toHaveText(/^Sends in (?:14|15|16) s$/);

    const cancelBtn = page.getByTestId("settle-cancel-button");
    await cancelBtn.click();
    await expect(cancelBtn).toBeDisabled();
    await expect(cancelBtn).toHaveAttribute("aria-busy", "true");
    await expect(cancelBtn).toHaveText("Cancelling...");

    const revertedState = page.getByTestId("patch-reverted-state");
    await expect(revertedState).toBeVisible({ timeout: 5000 });
    await expect(revertedState).toContainText("Cancelled");
    await expect(page.getByTestId("patch-reverted-status")).toHaveText(
      "Send cancelled. Your draft is still saved and nothing was sent."
    );
    await expect(page.getByTestId("patch-page-position")).toHaveText("Cancelled");
    await expect(page.getByTestId(`stitch-undone-tag-${sendPatchId}_a_1`)).toHaveText("Cancelled");
    await expect(page.getByTestId("patch-merge-error")).toHaveCount(0);
    await expect(page.getByRole("button", { name: /seam ripper/i })).toHaveCount(0);

    await assertNoRawTimestamps(page);
    await runAxeCheck(page);
    await assertLegibleAndNoOverflow(page);

    // Returning to draft restores Prepare to send on p_005 and on Week Loom.
    await page.getByTestId("reverted-back-to-draft-link").click();
    await expect(page).toHaveURL(/\/app\/patch\/p_005$/);
    await expect(page.getByTestId("send-reply-panel")).toBeVisible();
    await expect(page.getByTestId("prepare-send-button")).toBeEnabled();

    await page.getByTestId("merge-back-to-loom-link").click();
    await expect(page).toHaveURL(/\/app$/);
    await expect(page.getByTestId("fixes-send-status-section")).toHaveCount(0);
    const sendReplySection = page.getByTestId("fixes-send-reply-section");
    await expect(sendReplySection).toBeVisible();
    await expect(sendReplySection.getByRole("button", { name: "Prepare to send" })).toBeEnabled();

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("clock-skew immunity and 409 cancel-after-expiry race show calm settled outcome", async ({
    page,
  }) => {
    const consoleErrors: string[] = [];
    const pageErrors: string[] = [];
    page.on("console", (msg) => {
      if (msg.type() === "error") consoleErrors.push(msg.text());
    });
    page.on("pageerror", (err) => pageErrors.push(err.message));

    await page.setViewportSize({ width: 1440, height: 900 });
    await page.clock.install();

    const { sendPatchId } = await prepareAndMergeSendPatch(page);
    const timer = page.getByTestId("settle-timer");
    const timerBeforeSkew = await timer.innerText();

    // Skew browser wall clock (Date.now) past dueAt while monotonic clock stays inside window.
    const skewedMs = await page.evaluate(() => Date.now() + 25_000);
    await page.clock.setSystemTime(skewedMs);
    await page.evaluate(() => {
      window.dispatchEvent(new Event("focus"));
      document.dispatchEvent(new Event("visibilitychange"));
    });

    await expect(timer).toHaveText(timerBeforeSkew);
    const cancelBtn = page.getByTestId("settle-cancel-button");
    await expect(cancelBtn).toBeEnabled();

    // Clicking Cancel hits expired server/fixture state -> 409 SETTLE_ALREADY_SENT -> calm settled state.
    await cancelBtn.click();

    const countdownBox = page.getByTestId(`settle-countdown-${sendPatchId}`);
    await expect(countdownBox).toHaveAttribute("data-settle-state", "sent", { timeout: 5000 });
    await expect(page.getByTestId("settle-outcome-text")).toHaveText(
      "It was already sent. This can no longer be undone."
    );
    await expect(page.getByTestId("settle-live-announcement")).toHaveText(
      "It was already sent. This can no longer be undone."
    );
    await expect(page.getByTestId("patch-verification-label")).toContainText(
      "It was already sent. This can no longer be undone."
    );
    await expect(page.getByTestId("patch-merge-error")).toHaveCount(0);
    await expect(page.getByTestId("app-toast")).toHaveCount(0);
    await expect(countdownBox).toHaveClass(/border-healed/);
    await expect(countdownBox).not.toHaveClass(/border-snag/);

    await assertNoRawTimestamps(page);
    await runAxeCheck(page);
    await assertLegibleAndNoOverflow(page);

    // Navigating to Week Loom shows calm Sent status in fixes section.
    await page.getByTestId("merge-back-to-loom-link").click();
    await expect(page).toHaveURL(/\/app$/);
    const sendCard = page
      .getByTestId("fixes-send-status-section")
      .locator(`[data-send-card="${sendPatchId}"]`);
    await expect(sendCard).toBeVisible();
    await expect(sendCard).toContainText("Sent");
    await expect(sendCard).toContainText("It was already sent. This can no longer be undone.");

    expect(consoleErrors).toEqual([]);
    expect(pageErrors).toEqual([]);
  });

  test("1024px tablet and 390px mobile reduced-motion countdown, keyboard order, and axe checks", async ({
    browser,
  }) => {
    for (const viewport of [
      { width: 1024, height: 768, tag: "1024" },
      { width: 390, height: 844, tag: "390" },
    ]) {
      const context = await browser.newContext({
        viewport: { width: viewport.width, height: viewport.height },
        reducedMotion: "reduce",
      });
      const page = await context.newPage();
      const consoleErrors: string[] = [];
      const pageErrors: string[] = [];
      page.on("console", (msg) => {
        if (msg.type() === "error") consoleErrors.push(msg.text());
      });
      page.on("pageerror", (err) => pageErrors.push(err.message));

      await page.clock.install();
      const { sendPatchId } = await prepareAndMergeSendPatch(page, { keyboard: true });

      const progressBar = page.getByTestId("settle-progress-bar");
      const barTransition = await progressBar.evaluate(
        (el) => getComputedStyle(el).transitionProperty
      );
      expect(barTransition).toBe("none");

      const timer = page.getByTestId("settle-timer");
      await expect(timer).toHaveText(/^Sends in (?:19|20) s$/);

      // Text countdown still ticks cleanly under reduced motion.
      await page.clock.fastForward(5000);
      await expect(timer).toHaveText(/^Sends in (?:13|14|15) s$/);

      // Verify keyboard Tab order through active countdown controls.
      const cancelBtn = page.getByTestId("settle-cancel-button");
      await cancelBtn.focus();
      await expect(cancelBtn).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(page.getByTestId("merge-next-fix-link")).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(page.getByTestId("merge-back-to-loom-link")).toBeFocused();
      await page.keyboard.press("Tab");
      await expect(page.getByRole("link", { name: "View audit trail" })).toBeFocused();

      await assertNoRawTimestamps(page);
      await assertLegibleAndNoOverflow(page);
      await runAxeCheck(page);
      await maybeSaveScreenshot(page, `b11b-countdown-active-${viewport.tag}.png`);

      // Expire to Sent and re-check responsive layout + axe + screenshot.
      await page.clock.fastForward(16_000);
      await expect(page.getByTestId(`settle-countdown-${sendPatchId}`)).toHaveAttribute(
        "data-settle-state",
        "sent",
        { timeout: 5000 }
      );
      await expect(page.getByTestId("settle-outcome-text")).toHaveText(
        "Sent. This can no longer be undone."
      );
      await assertNoRawTimestamps(page);
      await assertLegibleAndNoOverflow(page);
      await runAxeCheck(page);
      await maybeSaveScreenshot(page, `b11b-sent-${viewport.tag}.png`);

      await page.getByTestId("merge-back-to-loom-link").click();
      await expect(page).toHaveURL(/\/app$/);
      await expect(page.getByTestId("fixes-send-status-section")).toBeVisible();
      await assertNoRawTimestamps(page);
      await assertLegibleAndNoOverflow(page);
      await runAxeCheck(page);

      expect(consoleErrors).toEqual([]);
      expect(pageErrors).toEqual([]);
      await context.close();
    }
  });
});
