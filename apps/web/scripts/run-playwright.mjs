#!/usr/bin/env node
/**
 * Starts the built Next.js fixture server on 127.0.0.1:3000, runs Playwright
 * with PLAYWRIGHT_EXTERNAL_SERVER=1 (disabling Playwright's own webServer),
 * and tears down the entire server process tree on exit or signal.
 *
 * Avoids the Windows hang where Playwright's webServer keeps child pipes open
 * after all tests finish.
 */

import { spawn, spawnSync } from "node:child_process";
import fs from "node:fs";
import net from "node:net";
import path from "node:path";
import process from "node:process";
import { fileURLToPath } from "node:url";
import { createTempNextApp } from "./temp-next-dir.cjs";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const WEB_ROOT = path.resolve(__dirname, "..");
const HOST = "127.0.0.1";
const DEFAULT_PORT = 3000;
const READY_TIMEOUT_MS = 60_000;
const PORT_FREE_TIMEOUT_MS = 5_000;
const POLL_INTERVAL_MS = 250;
const MAX_TAIL_LINES = 40;

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function isPortFree(host, port) {
  return new Promise((resolve) => {
    const tester = net.createServer();
    tester.unref();
    tester.once("error", () => resolve(false));
    tester.once("listening", () => {
      tester.close(() => resolve(true));
    });
    tester.listen(port, host);
  });
}

function findListeningPids(port) {
  const pids = new Set();
  if (process.platform === "win32") {
    const res = spawnSync("netstat", ["-ano", "-p", "TCP"], {
      encoding: "utf-8",
      shell: false,
    });
    if (res.status === 0 && res.stdout) {
      const portToken = `:${port}`;
      for (const rawLine of res.stdout.split(/\r?\n/)) {
        const line = rawLine.trim();
        if (!line.startsWith("TCP")) continue;
        const parts = line.split(/\s+/);
        if (parts.length < 5) continue;
        const localAddr = parts[1];
        const state = parts[3];
        const pid = parts[4];
        if (state === "LISTENING" && localAddr.endsWith(portToken) && /^\d+$/.test(pid)) {
          pids.add(pid);
        }
      }
    }
    return [...pids];
  }

  const lsof = spawnSync("lsof", ["-ti", `tcp:${port}`, "-sTCP:LISTEN"], {
    encoding: "utf-8",
    shell: false,
  });
  if (lsof.status === 0 && lsof.stdout) {
    for (const line of lsof.stdout.split(/\r?\n/)) {
      const pid = line.trim();
      if (/^\d+$/.test(pid)) pids.add(pid);
    }
    return [...pids];
  }

  const ss = spawnSync("ss", ["-tlnp", `sport = :${port}`], {
    encoding: "utf-8",
    shell: false,
  });
  if (ss.status === 0 && ss.stdout) {
    for (const match of ss.stdout.matchAll(/pid=(\d+)/g)) {
      pids.add(match[1]);
    }
  }
  return [...pids];
}

function killServerTree(proc) {
  if (!proc || !proc.pid) return;
  if (proc.exitCode !== null || proc.signalCode !== null) return;

  if (process.platform === "win32") {
    const res = spawnSync("taskkill", ["/pid", String(proc.pid), "/T", "/F"], {
      stdio: "ignore",
      shell: false,
    });
    if (res.status !== 0 && proc.exitCode === null && proc.signalCode === null) {
      try {
        proc.kill("SIGKILL");
      } catch {
        // Already exited.
      }
    }
    return;
  }

  try {
    process.kill(-proc.pid, "SIGTERM");
  } catch {
    try {
      proc.kill("SIGTERM");
    } catch {
      // Already exited.
    }
  }
}

async function waitForExit(proc, timeoutMs) {
  if (!proc || proc.exitCode !== null || proc.signalCode !== null) return true;
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(false), timeoutMs);
    proc.once("exit", () => {
      clearTimeout(timer);
      resolve(true);
    });
  });
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, HOST, () => {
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

async function stopServerAndVerifyPortFree(proc, port) {
  if (proc && proc.pid) {
    killServerTree(proc);
    const exited = await waitForExit(proc, 4_000);
    if (!exited) {
      if (process.platform === "win32") {
        try {
          proc.kill("SIGKILL");
        } catch {
          // Already exited.
        }
      } else {
        try {
          process.kill(-proc.pid, "SIGKILL");
        } catch {
          try {
            proc.kill("SIGKILL");
          } catch {
            // Already exited.
          }
        }
      }
      await waitForExit(proc, 1_500);
    }
  }

  const deadline = Date.now() + PORT_FREE_TIMEOUT_MS;
  while (Date.now() < deadline) {
    if (await isPortFree(HOST, port)) {
      return true;
    }
    await sleep(150);
  }
  return isPortFree(HOST, port);
}

async function waitForServerReady(baseUrl, proc, getTail, timeoutMs, warmPaths = ["/", "/app"]) {
  const deadline = Date.now() + timeoutMs;
  for (const routePath of warmPaths) {
    const targetUrl = `${baseUrl}${routePath}`;
    let lastError = "server did not respond";
    let ready = false;
    while (Date.now() < deadline) {
      if (proc.exitCode !== null || proc.signalCode !== null) {
        throw new Error(
          `Next.js server exited prematurely (code=${proc.exitCode}, signal=${proc.signalCode}).\n` +
            `Server output tail:\n${getTail()}`
        );
      }
      try {
        const res = await fetch(targetUrl);
        await res.text().catch(() => "");
        if (res.ok || res.status < 500) {
          ready = true;
          break;
        }
        lastError = `HTTP ${res.status}`;
      } catch (error) {
        lastError = error instanceof Error ? error.message : String(error);
      }
      await sleep(POLL_INTERVAL_MS);
    }
    if (!ready) {
      throw new Error(
        `Timed out after ${timeoutMs / 1000}s waiting for ${targetUrl} (${lastError}).\n` +
          `Server output tail:\n${getTail()}`
      );
    }
  }
}

async function runServerPhase({
  appDir,
  nextBin,
  playwrightCli,
  serverEnv,
  specs,
  port = DEFAULT_PORT,
}) {
  const baseUrl = `http://${HOST}:${port}`;
  const portFreeAtStart = await isPortFree(HOST, port);
  if (!portFreeAtStart) {
    const pids = findListeningPids(port);
    const pidText = pids.length > 0 ? `PID ${pids.join(", ")}` : "an existing process";
    console.error(
      `[run-playwright] Port ${port} on ${HOST} is already in use by ${pidText}. ` +
        `Stop that process and re-run; this runner will not kill other processes.`
    );
    return 1;
  }

  const outputLines = [];
  const recordOutput = (chunk) => {
    const text = String(chunk);
    for (const line of text.split(/\r?\n/)) {
      if (line.length === 0) continue;
      outputLines.push(line);
      if (outputLines.length > MAX_TAIL_LINES) {
        outputLines.splice(0, outputLines.length - MAX_TAIL_LINES);
      }
    }
  };
  const getTail = () =>
    outputLines.length > 0 ? outputLines.join("\n") : "(no server output captured)";

  const serverProc = spawn(process.execPath, [nextBin, "start", "-H", HOST, "-p", String(port)], {
    cwd: appDir,
    shell: false,
    detached: process.platform !== "win32",
    env: serverEnv,
    stdio: ["ignore", "pipe", "pipe"],
  });

  serverProc.stdout?.on("data", recordOutput);
  serverProc.stderr?.on("data", recordOutput);

  let pwProc = null;
  let cleanedUp = false;
  let exitCode = 1;

  const cleanup = async () => {
    if (cleanedUp) return true;
    cleanedUp = true;
    if (pwProc && pwProc.exitCode === null && pwProc.signalCode === null) {
      try {
        pwProc.kill("SIGTERM");
      } catch {
        // Ignore if already exited.
      }
    }
    return stopServerAndVerifyPortFree(serverProc, port);
  };

  const onSignal = (signal) => {
    void cleanup().finally(() => {
      process.exit(signal === "SIGINT" ? 130 : 143);
    });
  };

  process.once("SIGINT", () => onSignal("SIGINT"));
  process.once("SIGTERM", () => onSignal("SIGTERM"));

  try {
    await waitForServerReady(baseUrl, serverProc, getTail, READY_TIMEOUT_MS);

    pwProc = spawn(process.execPath, [playwrightCli, "test", ...specs], {
      cwd: WEB_ROOT,
      shell: false,
      stdio: "inherit",
      env: {
        ...serverEnv,
        PLAYWRIGHT_EXTERNAL_SERVER: "1",
        PLAYWRIGHT_BASE_URL: baseUrl,
      },
    });

    exitCode = await new Promise((resolve, reject) => {
      pwProc.once("error", reject);
      pwProc.once("exit", (code, signal) => {
        if (typeof code === "number") {
          resolve(code);
        } else if (signal) {
          resolve(1);
        } else {
          resolve(1);
        }
      });
    });
  } catch (error) {
    console.error(`[run-playwright] ${error instanceof Error ? error.message : String(error)}`);
    exitCode = 1;
  } finally {
    process.removeAllListeners("SIGINT");
    process.removeAllListeners("SIGTERM");
    const freed = await cleanup();
    if (!freed) {
      const pids = findListeningPids(port);
      console.error(
        `[run-playwright] Warning: port ${port} is still bound after shutdown` +
          (pids.length > 0 ? ` (PID ${pids.join(", ")})` : "") +
          "."
      );
      if (exitCode === 0) {
        exitCode = 1;
      }
    }
  }

  return exitCode;
}

async function main() {
  const rawArgs = process.argv.slice(2);
  let shouldBuild = false;
  let parsingDevtools = false;
  const playwrightArgs = [];
  const devtoolsArgs = [];
  for (const arg of rawArgs) {
    if (arg === "--build") {
      shouldBuild = true;
    } else if (arg === "--devtools") {
      parsingDevtools = true;
    } else if (parsingDevtools) {
      devtoolsArgs.push(arg);
    } else {
      playwrightArgs.push(arg);
    }
  }

  const nextBin = path.join(WEB_ROOT, "node_modules", "next", "dist", "bin", "next");
  const playwrightCli = path.join(WEB_ROOT, "node_modules", "@playwright", "test", "cli.js");
  const buildIdPath = path.join(WEB_ROOT, ".next", "BUILD_ID");

  if (shouldBuild) {
    const buildRes = spawnSync(process.execPath, [nextBin, "build"], {
      cwd: WEB_ROOT,
      shell: false,
      stdio: "inherit",
      env: {
        ...process.env,
        NEXT_PUBLIC_USE_FIXTURES: "1",
      },
    });
    if (buildRes.status !== 0) {
      process.exit(buildRes.status ?? 1);
    }
  }

  let exitCode = 0;

  if (playwrightArgs.length > 0 || devtoolsArgs.length === 0) {
    if (!fs.existsSync(buildIdPath)) {
      console.error(
        `[run-playwright] Missing production build (${buildIdPath}).\n` +
          `Build first with: NEXT_PUBLIC_USE_FIXTURES=1 npm run build\n` +
          `Or pass --build (e.g. npm run test:e2e -- --build).`
      );
      process.exit(1);
    }

    exitCode = await runServerPhase({
      appDir: WEB_ROOT,
      nextBin,
      playwrightCli,
      serverEnv: {
        ...process.env,
        NEXT_PUBLIC_USE_FIXTURES: "1",
      },
      specs: playwrightArgs,
    });
    if (exitCode !== 0) {
      process.exit(exitCode);
    }
  }

  if (devtoolsArgs.length > 0) {
    const staged = createTempNextApp("lifelint-devtools-build-");
    try {
      const buildStart = Date.now();
      const devtoolsEnv = {
        ...process.env,
        NEXT_PUBLIC_USE_FIXTURES: "1",
        NEXT_PUBLIC_DEV_TOOLS: "1",
      };
      const buildRes = spawnSync(process.execPath, [staged.nextBin, "build"], {
        cwd: staged.appDir,
        shell: false,
        stdio: "pipe",
        encoding: "utf-8",
        env: devtoolsEnv,
      });
      const buildSecs = ((Date.now() - buildStart) / 1000).toFixed(1);
      if (buildRes.status !== 0) {
        console.error(
          `[run-playwright] Dev-tools Next.js build failed in ${buildSecs}s:\n${buildRes.stderr}\n${buildRes.stdout}`
        );
        process.exit(buildRes.status ?? 1);
      }
      console.log(`[run-playwright] Built NEXT_PUBLIC_DEV_TOOLS=1 fixture bundle in ${buildSecs}s`);

      const devtoolsPort = await getFreePort();
      exitCode = await runServerPhase({
        appDir: staged.appDir,
        nextBin: staged.nextBin,
        playwrightCli,
        serverEnv: devtoolsEnv,
        specs: devtoolsArgs,
        port: devtoolsPort,
      });
    } finally {
      staged.cleanup();
    }
  }

  process.exit(exitCode);
}

void main();
