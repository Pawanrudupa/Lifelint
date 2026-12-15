import fs from "node:fs";
import path from "node:path";
import net from "node:net";
import { spawn, spawnSync } from "node:child_process";
import { chromium } from "@playwright/test";
import sharp from "sharp";

sharp.concurrency(1);
sharp.cache(false);

const webDir = process.cwd();
const outDir = path.join(webDir, "public", "preview");
const buildDir = path.join(webDir, ".next");
const MAX_BYTES = 120 * 1024;
const VIEWPORT = { width: 1440, height: 900 };
const FIXED_CLOCK_ISO = "2026-12-01T10:00:00Z";

function ensureBuildExists() {
  if (!fs.existsSync(path.join(buildDir, "BUILD_ID"))) {
    console.error(
      "No production build found in apps/web/.next. Run `NEXT_PUBLIC_USE_FIXTURES=1 npm run build` first."
    );
    process.exit(1);
  }
}

function getFreePort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on("error", reject);
    server.listen(0, "127.0.0.1", () => {
      const addr = server.address();
      const port = typeof addr === "object" && addr ? addr.port : 3000;
      server.close(() => resolve(port));
    });
  });
}

async function waitForServer(url, outputTail) {
  const deadline = Date.now() + 60_000;
  while (Date.now() < deadline) {
    try {
      const res = await fetch(url);
      if (res.ok) return;
    } catch {
      // Server still booting.
    }
    await new Promise((r) => setTimeout(r, 250));
  }
  throw new Error(`Timed out waiting for ${url}.\nRecent output:\n${outputTail.join("")}`);
}

function killServerTree(child) {
  if (!child || child.exitCode !== null || !child.pid) return;
  try {
    child.kill("SIGKILL");
  } catch {
    // Already exited.
  }
  if (process.platform === "win32") {
    spawnSync("taskkill", ["/pid", String(child.pid), "/T", "/F"], { stdio: "ignore" });
  } else {
    try {
      process.kill(-child.pid, "SIGKILL");
    } catch {
      // Already exited.
    }
  }
  child.stdout?.destroy();
  child.stderr?.destroy();
}

async function waitForNoToasts(page) {
  for (let i = 0; i < 20; i += 1) {
    const count = await page.locator('[data-testid="app-toast"]').count();
    if (count === 0) return;
    await page.clock.runFor(500);
  }
  const remaining = await page.locator('[data-testid="app-toast"]').count();
  if (remaining > 0) {
    throw new Error("Expected all toasts to be dismissed before taking landing preview capture.");
  }
}

async function encodeWithinBudget(baseName, rawPngBuffer) {
  const results = {};

  for (const quality of [68, 58, 50, 42, 34]) {
    const buf = await sharp(rawPngBuffer)
      .resize(VIEWPORT.width, VIEWPORT.height)
      .avif({ quality, effort: 5 })
      .toBuffer();
    if (buf.byteLength <= MAX_BYTES || quality === 34) {
      if (buf.byteLength > MAX_BYTES) {
        throw new Error(`${baseName}.avif exceeded ${MAX_BYTES} bytes (${buf.byteLength})`);
      }
      const target = path.join(outDir, `${baseName}.avif`);
      fs.writeFileSync(target, buf);
      results.avif = buf.byteLength;
      break;
    }
  }

  for (const quality of [82, 72, 62, 52]) {
    const buf = await sharp(rawPngBuffer)
      .resize(VIEWPORT.width, VIEWPORT.height)
      .webp({ quality, effort: 6 })
      .toBuffer();
    if (buf.byteLength <= MAX_BYTES || quality === 52) {
      if (buf.byteLength > MAX_BYTES) {
        throw new Error(`${baseName}.webp exceeded ${MAX_BYTES} bytes (${buf.byteLength})`);
      }
      const target = path.join(outDir, `${baseName}.webp`);
      fs.writeFileSync(target, buf);
      results.webp = buf.byteLength;
      break;
    }
  }

  for (const colours of [128, 96, 64, 48, 32]) {
    const buf = await sharp(rawPngBuffer)
      .resize(VIEWPORT.width, VIEWPORT.height)
      .png({ compressionLevel: 9, palette: true, colours, effort: 10 })
      .toBuffer();
    if (buf.byteLength <= MAX_BYTES || colours === 32) {
      if (buf.byteLength > MAX_BYTES) {
        throw new Error(`${baseName}.png exceeded ${MAX_BYTES} bytes (${buf.byteLength})`);
      }
      const target = path.join(outDir, `${baseName}.png`);
      fs.writeFileSync(target, buf);
      results.png = buf.byteLength;
      break;
    }
  }

  return results;
}

async function run() {
  ensureBuildExists();
  fs.mkdirSync(outDir, { recursive: true });

  const port = await getFreePort();
  const baseUrl = `http://127.0.0.1:${port}`;
  const nextBin = path.join(webDir, "node_modules", "next", "dist", "bin", "next");
  const outputTail = [];

  const server = spawn(
    process.execPath,
    [nextBin, "start", "-H", "127.0.0.1", "-p", String(port)],
    {
      cwd: webDir,
      shell: false,
      detached: process.platform !== "win32",
      env: {
        ...process.env,
        NEXT_PUBLIC_USE_FIXTURES: "1",
      },
      stdio: ["ignore", "pipe", "pipe"],
    }
  );

  server.stdout.on("data", (chunk) => {
    outputTail.push(chunk.toString());
    if (outputTail.length > 40) outputTail.shift();
  });
  server.stderr.on("data", (chunk) => {
    outputTail.push(chunk.toString());
    if (outputTail.length > 40) outputTail.shift();
  });

  const handleSignal = () => {
    killServerTree(server);
    process.exit(1);
  };
  process.once("SIGINT", handleSignal);
  process.once("SIGTERM", handleSignal);

  let browser;
  try {
    await waitForServer(baseUrl, outputTail);
    browser = await chromium.launch();
    const context = await browser.newContext({
      viewport: VIEWPORT,
      reducedMotion: "reduce",
      deviceScaleFactor: 1,
    });
    const page = await context.newPage();
    await page.clock.install({ time: new Date(FIXED_CLOCK_ISO) });

    // 1. Week Loom after scan + plan (no toast visible, Sandbox + Sample data visible)
    await page.goto(`${baseUrl}/app`, { waitUntil: "networkidle" });
    await page.evaluate(() => document.fonts?.ready);
    await page.locator('[data-testid="loom-workspace"]').waitFor({ state: "visible" });
    await page.getByRole("button", { name: "Scan my week" }).click();

    for (let i = 0; i < 40; i += 1) {
      const railText = await page
        .getByTestId("loom-rail")
        .textContent()
        .catch(() => "");
      if (railText && railText.includes("Snags (8)")) break;
      await page.clock.runFor(250);
    }
    const railText = await page.getByTestId("loom-rail").textContent();
    if (!railText?.includes("Snags (8)")) {
      throw new Error(`Expected Snags (8) in loom-rail after scan, got: ${railText}`);
    }

    await page.getByRole("button", { name: "Plan fixes" }).click();
    for (let i = 0; i < 40; i += 1) {
      const cardCount = await page.locator("[data-patch-card]").count();
      if (cardCount === 5) break;
      await page.clock.runFor(250);
    }
    await page.getByTestId("fixes-ready-section").waitFor({ state: "visible" });
    await waitForNoToasts(page);
    await page.evaluate(() => window.scrollTo(0, 0));

    const loomPng = await page.screenshot({ animations: "disabled" });
    const loomSizes = await encodeWithinBudget("week-loom", loomPng);
    console.log("week-loom:", loomSizes);

    // 2. Fix review page (p_001 with Before/After preview, Sandbox + Sample data visible)
    await page.locator('[data-patch-card="p_001"] a').click();
    await page.waitForURL(/\/app\/patch\/p_001$/);
    await page.evaluate(() => document.fonts?.ready);
    await page.getByTestId("patch-week-preview").waitFor({ state: "visible" });
    await page
      .getByRole("heading", { name: "Block time for promised deliverables" })
      .waitFor({ state: "visible" });
    await waitForNoToasts(page);
    await page.evaluate(() => window.scrollTo(0, 0));

    const fixPng = await page.screenshot({ animations: "disabled" });
    const fixSizes = await encodeWithinBudget("fix-review", fixPng);
    console.log("fix-review:", fixSizes);

    // 3. Audit trail page (Sample data + Sandbox visible, hangtags rendered)
    await page.getByRole("link", { name: "Audit", exact: true }).click();
    await page.waitForURL(/\/app\/audit$/);
    await page.evaluate(() => document.fonts?.ready);
    await page.locator("ol li").first().waitFor({ state: "visible" });
    await waitForNoToasts(page);
    await page.evaluate(() => window.scrollTo(0, 0));

    const auditPng = await page.screenshot({ animations: "disabled" });
    const auditSizes = await encodeWithinBudget("audit-trail", auditPng);
    console.log("audit-trail:", auditSizes);

    await context.close();
  } finally {
    if (browser) {
      await browser.close();
    }
    killServerTree(server);
  }
}

run()
  .then(() => {
    process.exit(0);
  })
  .catch((err) => {
    console.error(err);
    process.exit(1);
  });
