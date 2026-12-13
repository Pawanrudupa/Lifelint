import { expect, test } from "./fixtures";
import { ensureDevToolsServer, type StandaloneDevToolsServer } from "./helpers/devtools-server";
import { runGoldenPathJourney } from "./helpers/golden-path";
import {
  assertMobile390LayoutAndTargets,
  assertNoRunningTransformAnimations,
  createKeyboardInteraction,
  installMouseEventGuard,
  readRecordedMouseEvents,
  type SmallButtonFinding,
  verifyEditDialogKeyboardTrapAndEscape,
} from "./helpers/golden-path-variants";

test.describe("Canonical golden path (fixture mode, dev tools on)", () => {
  let server: StandaloneDevToolsServer | null = null;

  test.beforeAll(async () => {
    test.setTimeout(120_000);
    server = await ensureDevToolsServer();
  });

  test.afterAll(async () => {
    await server?.stop();
  });

  test("reset -> scan (8) -> plan (5) -> edit & merge Fix 1 -> merge Fix 1 of 4 -> prepare/approve/cancel send -> undo -> safety check -> audit trail", async ({
    page,
  }) => {
    await page.clock.install();
    const { draftPatchId, sendPatchId } = await runGoldenPathJourney(page, {
      mode: "fixture",
      baseUrl: server?.baseUrl ?? "",
      viewport: { width: 1440, height: 900 },
    });
    expect(draftPatchId).not.toBe(sendPatchId);
  });

  test("keyboard-only golden path: zero mouse events, visible focus, dialog trap, and Escape", async ({
    page,
  }) => {
    test.setTimeout(90_000);
    await installMouseEventGuard(page);
    await page.clock.install();

    const keyboard = createKeyboardInteraction(page);
    const { draftPatchId, sendPatchId } = await runGoldenPathJourney(page, {
      mode: "fixture",
      baseUrl: server?.baseUrl ?? "",
      viewport: { width: 1440, height: 900 },
      interaction: keyboard,
      onStep: async (stepName, activePage) => {
        if (stepName === "edit-dialog") {
          await verifyEditDialogKeyboardTrapAndEscape(activePage);
        }
      },
    });
    expect(draftPatchId).not.toBe(sendPatchId);
    expect(await readRecordedMouseEvents(page)).toEqual([]);
  });

  test("reduced-motion golden path: no running transform animations and all text states appear", async ({
    page,
  }) => {
    await page.emulateMedia({ reducedMotion: "reduce" });
    await page.clock.install();
    await runGoldenPathJourney(page, {
      mode: "fixture",
      baseUrl: server?.baseUrl ?? "",
      viewport: { width: 1440, height: 900 },
      onStep: async (stepName, activePage) => {
        await assertNoRunningTransformAnimations(activePage, stepName);
      },
    });
  });

  test("390px mobile golden path: zero overflow, reachable controls, and primary button >= 44px height", async ({
    page,
  }) => {
    await page.clock.install();
    const smallButtons: SmallButtonFinding[] = [];
    await runGoldenPathJourney(page, {
      mode: "fixture",
      baseUrl: server?.baseUrl ?? "",
      viewport: { width: 390, height: 844 },
      onStep: async (stepName, activePage) => {
        await assertMobile390LayoutAndTargets(activePage, stepName, smallButtons);
      },
    });
    if (smallButtons.length > 0) {
      console.log("[390px fixture primary buttons < 44px]", JSON.stringify(smallButtons));
    }
    expect(smallButtons).toEqual([]);
  });
});
