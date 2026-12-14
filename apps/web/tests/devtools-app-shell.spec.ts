import { expect, test, waitForIdleNetwork } from "./fixtures";
import { expectNoSeriousAxeViolations } from "./helpers/axe-sweep";
import { ensureDevToolsServer, type StandaloneDevToolsServer } from "./helpers/devtools-server";

test.describe("Lifelint dev-tools app shell (/app with NEXT_PUBLIC_DEV_TOOLS=1)", () => {
  let server: StandaloneDevToolsServer | null = null;

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    server = await ensureDevToolsServer();
  });

  test.afterAll(async () => {
    await server?.stop();
  });

  test("safety check button appears and renders crimson policy denial when NEXT_PUBLIC_DEV_TOOLS=1", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await page.goto(`${server?.baseUrl ?? ""}/app`, { waitUntil: "domcontentloaded" });
    await expect(page.getByTestId("loom-workspace")).toBeVisible({ timeout: 15_000 });
    await waitForIdleNetwork(page);

    const safetyBtn = page.getByRole("button", { name: "Run safety check" });
    await expect(safetyBtn).toBeEnabled();
    await safetyBtn.click();

    const outcome = page.getByRole("region", { name: "Safety check outcome" });
    await expect(outcome).toBeVisible();
    await expect(outcome).toContainText("Policy check · Write blocked");
    await expect(outcome).toContainText(
      "Denied: recipient audit@evil-mail.example is not a trusted contact."
    );
    await expect(outcome.locator("svg").first()).toBeVisible();
    await expectNoSeriousAxeViolations(page, "app-shell-safety-check @1440");
  });
});
