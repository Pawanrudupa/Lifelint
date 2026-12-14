import { spawn, spawnSync } from "node:child_process";
import net from "node:net";
import { createTempNextApp, type TempNextApp } from "./temp-next-dir";

export interface StandaloneDevToolsServer {
  baseUrl: string;
  stop: () => Promise<void>;
}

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

/**
 * When `NEXT_PUBLIC_DEV_TOOLS=1` is already active on the shared Playwright
 * server (as in `run-playwright.mjs --devtools`), returns `baseUrl: ""` cleanly
 * without starting an extra server. Otherwise builds and serves a temporary
 * isolated instance for direct standalone `npx playwright test` invocations.
 */
export async function ensureDevToolsServer(): Promise<StandaloneDevToolsServer> {
  if (process.env.NEXT_PUBLIC_DEV_TOOLS === "1") {
    return {
      baseUrl: "",
      stop: async () => {},
    };
  }

  const staged: TempNextApp = createTempNextApp("lifelint-devtools-standalone-");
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
    staged.cleanup();
    throw new Error(`Standalone dev-tools build failed:\n${buildRes.stderr}\n${buildRes.stdout}`);
  }

  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const serverProc = spawn(
    process.execPath,
    [staged.nextBin, "start", "-H", "127.0.0.1", "-p", String(port)],
    {
      cwd: staged.appDir,
      env,
      stdio: "ignore",
    }
  );
  await pollReady(`${baseUrl}/app`, 45_000);

  return {
    baseUrl,
    stop: async () => {
      serverProc.kill("SIGKILL");
      if (
        process.platform === "win32" &&
        serverProc.pid &&
        serverProc.exitCode === null &&
        serverProc.signalCode === null
      ) {
        spawnSync("taskkill", ["/pid", String(serverProc.pid), "/T", "/F"], {
          stdio: "ignore",
          shell: false,
        });
      }
      if (serverProc.exitCode === null && serverProc.signalCode === null) {
        await Promise.race([
          new Promise<void>((resolve) => serverProc.once("exit", () => resolve())),
          new Promise<void>((resolve) => setTimeout(resolve, 2_000)),
        ]);
      }
      staged.cleanup();
    },
  };
}
