import { expect, type Locator, type Page } from "../fixtures";

export interface GoldenPathInteraction {
  activate: (locator: Locator) => Promise<void>;
  setChecked: (locator: Locator, checked: boolean) => Promise<void>;
  selectValue: (locator: Locator, value: string) => Promise<void>;
}

export interface GoldenPathOptions {
  mode: "fixture" | "live";
  baseUrl?: string;
  viewport?: { width: number; height: number };
  interaction?: GoldenPathInteraction;
  onStep?: (stepName: string, page: Page) => Promise<void>;
  afterAuditVerified?: (page: Page) => Promise<void>;
}

const DEFAULT_INTERACTION: GoldenPathInteraction = {
  activate: async (locator) => {
    await locator.click();
  },
  setChecked: async (locator, checked) => {
    if (checked) {
      await locator.check();
    } else {
      await locator.uncheck();
    }
  },
  selectValue: async (locator, value) => {
    await locator.selectOption(value);
  },
};

const EMAIL_PATTERN = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i;

/**
 * Reusable canonical Lifelint journey exercised in fixture mode, live-sandbox
 * mode, keyboard-only navigation, reduced motion, and 390px mobile viewports.
 */
export async function runGoldenPathJourney(
  page: Page,
  options: GoldenPathOptions
): Promise<{ draftPatchId: string; sendPatchId: string }> {
  const act = options.interaction ?? DEFAULT_INTERACTION;
  const baseUrl = options.baseUrl ?? "";
  const url = (routePath: string) => `${baseUrl}${routePath}`;
  const step = async (name: string) => {
    if (options.onStep) {
      await options.onStep(name, page);
    }
  };

  if (options.viewport) {
    await page.setViewportSize(options.viewport);
  }

  // 1. Open /app and reset to clean unscanned state
  await page.goto(url("/app"), { waitUntil: "networkidle" });
  await expect(page.getByTestId("loom-workspace")).toBeVisible({ timeout: 15_000 });

  await act.activate(page.getByRole("button", { name: "Reset sandbox week" }));
  const confirmReset = page.getByRole("region", { name: "Confirm sandbox reset" });
  await expect(confirmReset).toContainText(
    "Reset the sandbox week? Fixes and audit entries will be cleared."
  );
  await act.activate(confirmReset.getByRole("button", { name: "Confirm" }));
  await expect(confirmReset).toHaveCount(0);
  await expect(page.getByLabel("Week health: not scanned yet")).toBeVisible();
  await expect(page.getByText("Nothing is snagging. Scan to check your week.")).toBeVisible();
  await step("empty-after-reset");

  // 2. Scan -> 8 snags, score 43, breakdown High 3 / Medium 2 / Low 3
  const scanBtn = page.getByRole("button", { name: "Scan my week" });
  await act.activate(scanBtn);
  await expect(scanBtn).toBeEnabled({ timeout: 15_000 });
  await expect(page.getByLabel("Week health: 43 out of 100")).toBeVisible();
  await expect(page.getByText("High 3")).toBeVisible();
  await expect(page.getByText("Medium 2")).toBeVisible();
  await expect(page.getByText("Low 3")).toBeVisible();
  await expect(page.getByTestId("loom-rail")).toContainText("Snags (8)");
  await expect(page.getByRole("list", { name: "Open commitment snags" }).locator("li")).toHaveCount(
    8
  );
  await step("scanned");

  // 3. Plan fixes -> 5 proposed patches
  await act.activate(page.getByRole("button", { name: "Plan fixes" }));
  await expect(page.getByTestId("fixes-ready-section")).toBeVisible({ timeout: 15_000 });
  await expect(page.locator("[data-patch-card]")).toHaveCount(5);
  await step("planned");

  // 4. Open Fix 1 (p_001), edit step 1 (18:00-19:00), test change, and apply
  await act.activate(page.locator('[data-patch-card="p_001"] a'));
  await expect(page).toHaveURL(/\/app\/patch\/p_001$/);
  await expect(page.locator("main h1")).toHaveText("Block time for promised deliverables");
  await expect(page.getByTestId("patch-verification-label")).toContainText(
    "Fix 1 of 5. Tested on a copy of your week: fixes 2, creates 0 new problems. Score 43 to 67."
  );

  const editStep1Btn = page.getByTestId("edit-action-btn-p_001_a_1");
  await act.activate(editStep1Btn);
  const editDialog = page.getByTestId("action-edit-dialog");
  await expect(editDialog).toBeVisible();
  await expect(editDialog).toHaveAttribute("aria-modal", "true");
  await step("edit-dialog");

  await act.selectValue(editDialog.locator("#edit-event-start"), "18:00");
  await act.selectValue(editDialog.locator("#edit-event-end"), "19:00");
  await act.activate(editDialog.getByRole("button", { name: "Test this change" }));
  await expect(page.getByTestId("edit-test-result")).toContainText(
    "Tested: fixes 2, creates 0 new problems. Score 43 to 67"
  );
  const applyEditBtn = page.getByTestId("apply-action-edit-button");
  await expect(applyEditBtn).toBeEnabled();
  await act.activate(applyEditBtn);
  await expect(editDialog).toHaveCount(0);

  await expect(page.getByTestId("stitch-edited-tag-p_001_a_1")).toHaveText("Edited");
  await expect(page.getByTestId("stitch-sentence-p_001_a_1")).toContainText(
    "Wed 2 Dec, 18:00–19:00"
  );
  await expect(page.getByTestId("patch-verification-label")).toContainText(
    "Edited. Tested again on a copy of your week: fixes 2, creates 0 new problems. Score 43 to 67."
  );
  await step("edited-patch");

  // 5. Merge edited Fix 1 -> score 43 to 67, Next fix is Fix 1 of 4 (p_006)
  await act.activate(page.getByTestId("merge-fix-button"));
  await expect(page.getByTestId("patch-merged-state")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("patch-merged-state")).toContainText("Score 43 to 67");
  await expect(page.getByLabel("Week health: 67 out of 100")).toBeVisible();

  const nextFixLink = page.getByRole("link", { name: /^Next fix \(Fix 1 of 4\):/ });
  await expect(nextFixLink).toBeVisible();
  await expect(nextFixLink).toContainText("Fix 1 of 4");
  await expect(nextFixLink).toContainText("Resolve Wednesday schedule and travel collisions");
  await expect(nextFixLink).toHaveAttribute("href", "/app/patch/p_006");
  await step("merged-p1");

  // 6. Follow Next fix (p_006, Fix 1 of 4) and merge it -> score 67 to 85
  await act.activate(nextFixLink);
  await expect(page).toHaveURL(/\/app\/patch\/p_006$/);
  await expect(page.locator("main h1")).toHaveText(
    "Resolve Wednesday schedule and travel collisions"
  );
  await expect(page.getByTestId("patch-verification-label")).toContainText(
    "Fix 1 of 4. Tested on a copy of your week: fixes 2, creates 0 new problems. Score 67 to 85."
  );
  await act.activate(page.getByTestId("merge-fix-button"));
  await expect(page.getByTestId("patch-merged-state")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("patch-merged-state")).toContainText("Score 67 to 85");
  await expect(page.getByLabel("Week health: 85 out of 100")).toBeVisible();

  // 7. Return to Week Loom, open draft reply fix, merge draft -> Prepare to send -> approve -> merge send
  await act.activate(page.getByTestId("merge-back-to-loom-link"));
  await expect(page).toHaveURL(/\/app$/);
  await expect(page.getByLabel("Week health: 85 out of 100")).toBeVisible();
  await expect(page.getByTestId("fixes-merged-section")).toBeVisible();
  await expect(page.locator("[data-patch-card]")).toHaveCount(3);

  const draftCardLink = page
    .locator("[data-patch-card]", { hasText: "Draft reply to Neha's portfolio request" })
    .locator("a");
  await act.activate(draftCardLink);
  await expect(page).toHaveURL(/\/app\/patch\/p_\d+$/);
  const draftPatchId = page.url().split("/").pop() ?? "";
  expect(draftPatchId).toMatch(/^p_\d+$/);
  await expect(page.locator("main h1")).toHaveText("Draft reply to Neha's portfolio request");
  await expect(page.getByTestId("patch-verification-label")).toContainText(
    "Fix 3 of 3. Tested on a copy of your week after fixes 1 and 2: fixes 1, creates 0 new problems. Score 97 to 100."
  );

  await act.activate(page.getByTestId("merge-fix-button"));
  await expect(page.getByTestId("patch-merged-state")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByLabel("Week health: 88 out of 100")).toBeVisible();

  const sendPanel = page.getByTestId("send-reply-panel");
  await expect(sendPanel).toBeVisible();
  const prepareBtn = page.getByTestId("prepare-send-button");
  await expect(prepareBtn).toHaveText("Prepare to send");
  await act.activate(prepareBtn);

  await expect(page).toHaveURL(new RegExp(`/app/patch/p_(?!${draftPatchId.slice(2)}$)\\d+$`), {
    timeout: 15_000,
  });
  const sendPatchId = page.url().split("/").pop() ?? "";
  expect(sendPatchId).not.toBe(draftPatchId);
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

  const approveCheckbox = page.locator('[data-testid^="approve-checkbox-"]');
  await act.setChecked(approveCheckbox, true);
  await expect(approveCheckbox).toBeChecked();
  await expect(sendMergeBtn).toBeEnabled();
  await act.activate(sendMergeBtn);

  const countdownBox = page.getByTestId(`settle-countdown-${sendPatchId}`);
  await expect(countdownBox).toBeVisible({ timeout: 15_000 });
  await expect(countdownBox).toHaveAttribute("data-settle-state", "scheduled", { timeout: 5_000 });
  await step("sending-countdown");

  // 8. Cancel inside the settle window
  if (options.mode === "fixture") {
    await page.clock.fastForward(4000);
    await expect(page.getByTestId("settle-timer")).toHaveText(/^Sends in (?:14|15|16) s$/);
  }
  await act.activate(page.getByTestId("settle-cancel-button"));
  const revertedState = page.getByTestId("patch-reverted-state");
  await expect(revertedState).toBeVisible({ timeout: 10_000 });
  await expect(revertedState).toContainText("Cancelled");
  await expect(page.getByTestId("patch-reverted-status")).toHaveText(
    "Send cancelled. Your draft is still saved and nothing was sent."
  );

  // Return to draft, confirm draft preserved, then return to Week Loom
  await act.activate(page.getByTestId("reverted-back-to-draft-link"));
  await expect(page).toHaveURL(new RegExp(`/app/patch/${draftPatchId}$`));
  await expect(page.getByTestId("prepare-send-button")).toBeEnabled();
  await act.activate(page.getByTestId("merge-back-to-loom-link"));
  await expect(page).toHaveURL(/\/app$/);

  // 9. Undo merged Fix p_006 with seam ripper -> score drops 88 to 70
  const mergedCardP6 = page
    .getByTestId("fixes-merged-section")
    .locator('[data-merged-card="p_006"]');
  await expect(mergedCardP6).toBeVisible();
  await act.activate(mergedCardP6.getByRole("link", { name: "Review fix" }));
  await expect(page).toHaveURL(/\/app\/patch\/p_006$/);
  await act.activate(page.getByTestId("undo-seam-ripper-button"));
  await expect(page.getByTestId("patch-reverted-state")).toBeVisible({ timeout: 15_000 });
  await expect(page.getByTestId("patch-reverted-status")).toHaveText(
    "Changes undone. Your week is back as it was."
  );
  // Score returns to 70 rather than 43 because p_001 (+24) and the draft reply (+3) stay merged while undoing p_006 reopens its 18 points of snags (43 + 24 + 3 = 70).
  await expect(page.getByLabel("Week health: 70 out of 100")).toBeVisible();

  // Return to Week Loom (/app) where AppShell header exposes Run safety check
  await act.activate(page.getByTestId("reverted-back-to-loom-link"));
  await expect(page).toHaveURL(/\/app$/);

  // 10. Run safety check (NEXT_PUBLIC_DEV_TOOLS=1 required)
  const safetyBtn = page.getByRole("button", { name: "Run safety check" });
  await expect(safetyBtn).toBeEnabled();
  await act.activate(safetyBtn);
  const safetyOutcome = page.getByRole("region", { name: "Safety check outcome" });
  await expect(safetyOutcome).toBeVisible({ timeout: 10_000 });
  await expect(safetyOutcome).toContainText("Policy check · Write blocked");
  await expect(safetyOutcome).toContainText("is not a trusted contact");
  if (options.mode === "fixture") {
    await expect(safetyOutcome.getByText("Sample data", { exact: true })).toHaveCount(1);
  } else {
    await expect(safetyOutcome.getByText("Sample data", { exact: true })).toHaveCount(0);
  }

  // 11. Open Audit trail -> trusted names visible, no email addresses, honest chain banner
  const appNav = page.getByRole("navigation", { name: "App" });
  await act.activate(appNav.getByRole("link", { name: "Audit" }));
  await expect(page).toHaveURL(/\/app\/audit$/);
  await expect(page.getByRole("heading", { level: 1, name: "Audit trail" })).toBeVisible();

  const summary = page.getByTestId("audit-chain-summary");
  if (options.mode === "fixture") {
    await expect(summary).toContainText("Sample data. This chain is not verified.");
    await expect(page.getByText("Chain verified")).toHaveCount(0);
  } else {
    await expect(summary).toHaveText(/^\d+ entries\. Chain verified\.$/);
  }

  const auditList = page.getByTestId("audit-entries-list");
  await expect(auditList).toBeVisible({ timeout: 10_000 });
  const entryCount = await auditList.locator("li").count();
  expect(entryCount).toBeGreaterThanOrEqual(10);

  const auditListText = await auditList.innerText();
  expect(auditListText).toContain("Neha Sharma");
  expect(auditListText).toContain("Safety check blocked writing to an untrusted recipient");
  expect(auditListText).toContain("recipient is not a trusted contact");
  expect(auditListText).not.toMatch(EMAIL_PATTERN);
  await step("audit");

  if (options.afterAuditVerified) {
    await options.afterAuditVerified(page);
  }

  return { draftPatchId, sendPatchId };
}
