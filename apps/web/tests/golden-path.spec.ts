import { spawn, spawnSync } from "node:child_process";
import net from "node:net";
import { expect, test } from "./fixtures";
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
import { createTempNextApp, type TempNextApp } from "./helpers/temp-next-dir";

function getFreePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      if (!addr || typeof addr === "string") {
        server.close(() => reject(new Error("Could not allocate local port.")));
        return;
      }
      const { port } = addr;
      server.close(() => resolve(port));
    });
  });
}

async function pollReady(url: string, timeoutMs: number): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Wait for Next server startup
    }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

test.describe("Canonical golden path (fixture mode, dev tools on)", () => {
  let staged: TempNextApp | null = null;
  let serverProc: ReturnType<typeof spawn> | null = null;
  let standaloneBaseUrl = "";

  test.beforeAll(async () => {
    if (process.env.NEXT_PUBLIC_DEV_TOOLS === "1") {
      return;
    }
    test.setTimeout(120_000);
    staged = createTempNextApp("lifelint-golden-devtools-");
    const env = {
      ...process.env,
      NEXT_PUBLIC_USE_FIXTURES: "1",
      NEXT_PUBLIC_DEV_TOOLS: "1",
    };
    const buildRes = spawnSync(process.execPath, [staged.nextBin, "build"], {
      cwd: staged.appDir,
      env,
      stdio: "pipe",
      encoding: "utf-8",
    });
    if (buildRes.status !== 0) {
      throw new Error(`Standalone dev-tools build failed:\n${buildRes.stderr}\n${buildRes.stdout}`);
    }
    const port = await getFreePort();
    standaloneBaseUrl = `http://127.0.0.1:${port}`;
    serverProc = spawn(
      process.execPath,
      [staged.nextBin, "start", "-H", "127.0.0.1", "-p", String(port)],
      {
        cwd: staged.appDir,
        env,
        stdio: "ignore",
      }
    );
    await pollReady(`${standaloneBaseUrl}/app`, 45_000);
  });

  test.afterAll(async () => {
    if (serverProc) {
      serverProc.kill("SIGKILL");
      if (serverProc.exitCode === null && serverProc.signalCode === null) {
        await Promise.race([
          new Promise<void>((resolve) => serverProc?.once("exit", () => resolve())),
          new Promise<void>((resolve) => setTimeout(resolve, 2_000)),
        ]);
      }
    }
    staged?.cleanup();
  });

  test("reset -> scan (8) -> plan (5) -> edit & merge Fix 1 -> merge Fix 1 of 4 -> prepare/approve/cancel send -> undo -> safety check -> audit trail", async ({
    page,
  }) => {
    await page.clock.install();
    const { draftPatchId, sendPatchId } = await runGoldenPathJourney(page, {
      mode: "fixture",
      baseUrl: standaloneBaseUrl,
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
      baseUrl: standaloneBaseUrl,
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
      baseUrl: standaloneBaseUrl,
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
      baseUrl: standaloneBaseUrl,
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
