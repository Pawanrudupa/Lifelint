import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "@playwright/test";
import sharp from "sharp";

sharp.concurrency(1);
sharp.cache(false);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const repoRoot = path.resolve(__dirname, "../../..");
const outDir = path.join(repoRoot, "docs", "assets");
const outPath = path.join(outDir, "social-preview.png");

const WIDTH = 1280;
const HEIGHT = 640;

const HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <style>
      :root {
        --cotton: #f5f4ee;
        --paper: #fdfcf7;
        --ink: #1f1815;
        --apricot: #f7a96c;
        --apricot-wash: #fce8d5;
        --apricot-deep: #b84b17;
        --snag: #b3123f;
        --healed: #237857;
        --thread: #c9c6bb;
      }

      * {
        box-sizing: border-box;
        margin: 0;
        padding: 0;
      }

      html,
      body {
        width: ${WIDTH}px;
        height: ${HEIGHT}px;
        overflow: hidden;
        background-color: var(--cotton);
        background-image:
          linear-gradient(to right, rgba(31, 24, 21, 0.045) 1px, transparent 1px),
          linear-gradient(to bottom, rgba(31, 24, 21, 0.045) 1px, transparent 1px),
          linear-gradient(to right, rgba(184, 75, 23, 0.055) 1px, transparent 1px),
          linear-gradient(to bottom, rgba(184, 75, 23, 0.055) 1px, transparent 1px);
        background-size: 32px 32px, 32px 32px, 160px 160px, 160px 160px;
        color: var(--ink);
        font-family: "Segoe UI", "Helvetica Neue", Arial, sans-serif;
        -webkit-font-smoothing: antialiased;
      }

      .frame {
        width: 100%;
        height: 100%;
        padding: 36px 44px;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
      }

      .card {
        width: 100%;
        height: 100%;
        background: var(--paper);
        border: 3px solid var(--ink);
        border-radius: 18px;
        box-shadow: 8px 8px 0 rgba(31, 24, 21, 0.16);
        padding: 40px 48px 36px 48px;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
        position: relative;
      }

      .topbar {
        display: flex;
        align-items: center;
        justify-content: space-between;
      }

      .brand {
        display: flex;
        align-items: center;
        gap: 16px;
      }

      .wordmark {
        font-family: Georgia, "Times New Roman", serif;
        font-size: 40px;
        font-weight: 700;
        letter-spacing: -0.02em;
        color: var(--ink);
      }

      .care-label {
        position: relative;
        background: var(--apricot-wash);
        border: 2px solid var(--ink);
        border-left: 8px solid var(--apricot-deep);
        border-radius: 4px;
        padding: 9px 18px;
        font-family: Consolas, "Courier New", monospace;
        font-size: 16px;
        font-weight: 700;
        letter-spacing: 0.08em;
        color: var(--ink);
        box-shadow: 3px 3px 0 rgba(31, 24, 21, 0.14);
      }

      .main {
        display: flex;
        align-items: center;
        justify-content: space-between;
        gap: 44px;
        margin: 12px 0;
      }

      .copy {
        flex: 1 1 auto;
        max-width: 710px;
        display: flex;
        flex-direction: column;
        gap: 20px;
      }

      .tagline {
        font-family: Georgia, "Times New Roman", serif;
        font-size: 76px;
        font-weight: 700;
        line-height: 1.02;
        letter-spacing: -0.03em;
        color: var(--ink);
      }

      .tagline-accent {
        display: inline-block;
        background: var(--apricot);
        padding: 0 14px 4px 14px;
        border-radius: 8px;
        border: 2.5px solid var(--ink);
        box-shadow: 4px 4px 0 rgba(31, 24, 21, 0.15);
      }

      .subtitle {
        font-size: 24px;
        line-height: 1.45;
        color: rgba(31, 24, 21, 0.86);
        font-weight: 500;
      }

      .loom-panel {
        flex: 0 0 340px;
        height: 274px;
        background: var(--cotton);
        border: 2.5px solid var(--ink);
        border-radius: 14px;
        box-shadow: 5px 5px 0 rgba(31, 24, 21, 0.14);
        padding: 20px;
        display: flex;
        flex-direction: column;
        justify-content: space-between;
      }

      .loom-label {
        font-family: Consolas, "Courier New", monospace;
        font-size: 13px;
        font-weight: 700;
        letter-spacing: 0.08em;
        text-transform: uppercase;
        color: var(--apricot-deep);
      }

      .ribbon {
        display: flex;
        align-items: center;
        justify-content: space-between;
        background: var(--apricot);
        border: 2.5px solid var(--ink);
        border-radius: 10px;
        padding: 16px 26px;
        box-shadow: 4px 4px 0 rgba(31, 24, 21, 0.16);
      }

      .ribbon-item {
        display: flex;
        align-items: center;
        gap: 10px;
        font-family: Consolas, "Courier New", monospace;
        font-size: 17px;
        font-weight: 700;
        color: var(--ink);
      }

      .dot {
        width: 10px;
        height: 10px;
        border-radius: 999px;
        background: var(--ink);
      }
    </style>
  </head>
  <body>
    <div class="frame">
      <div class="card">
        <div class="topbar">
          <div class="brand">
            <svg width="48" height="48" viewBox="0 0 48 48" fill="none" xmlns="http://www.w3.org/2000/svg">
              <rect x="3" y="3" width="42" height="42" rx="11" fill="#fce8d5" stroke="#1f1815" stroke-width="3" />
              <path d="M14 34 L34 14" stroke="#1f1815" stroke-width="3.2" stroke-linecap="round" />
              <ellipse cx="32.5" cy="15.5" rx="3.2" ry="1.8" transform="rotate(-45 32.5 15.5)" fill="#fdfcf7" stroke="#1f1815" stroke-width="2" />
              <path d="M12 22 C18 22, 18 32, 26 32 C31 32, 33 27, 36 27" stroke="#b84b17" stroke-width="2.6" stroke-dasharray="4 3" stroke-linecap="round" fill="none" />
            </svg>
            <span class="wordmark">Lifelint</span>
          </div>
          <div class="care-label">OPEN SOURCE · MIT · MCP AGENT</div>
        </div>

        <div class="main">
          <div class="copy">
            <h1 class="tagline">Your life, <span class="tagline-accent">linted.</span></h1>
            <p class="subtitle">
              Checks mail and calendar commitments for snags, then prepares verified, reversible fixes you can review, merge, and undo.
            </p>
          </div>

          <div class="loom-panel">
            <div class="loom-label">LINT · REVIEW · MERGE · UNDO</div>
            <svg width="296" height="196" viewBox="0 0 296 196" fill="none" xmlns="http://www.w3.org/2000/svg">
              <!-- Subtle weave rows -->
              <line x1="8" y1="36" x2="288" y2="36" stroke="#c9c6bb" stroke-width="2" />
              <line x1="8" y1="98" x2="288" y2="98" stroke="#c9c6bb" stroke-width="2" />
              <line x1="8" y1="160" x2="288" y2="160" stroke="#c9c6bb" stroke-width="2" />

              <!-- Row 1: Snag knot -->
              <path d="M16 36 C70 36, 90 22, 134 36 C168 48, 210 36, 280 36" stroke="#b84b17" stroke-width="3" fill="none" />
              <circle cx="134" cy="36" r="14" fill="#fdfcf7" stroke="#b3123f" stroke-width="3" />
              <path d="M127 29 L141 43 M141 29 L127 43" stroke="#b3123f" stroke-width="3" stroke-linecap="round" />
              <rect x="164" y="21" width="108" height="30" rx="6" fill="#fdfcf7" stroke="#b3123f" stroke-width="2" />
              <text x="218" y="40" text-anchor="middle" font-family="Consolas, monospace" font-size="13" font-weight="700" fill="#b3123f">SNAG FOUND</text>

              <!-- Row 2: Patch card -->
              <rect x="24" y="74" width="248" height="48" rx="10" fill="#fce8d5" stroke="#1f1815" stroke-width="2.5" stroke-dasharray="6 4" />
              <rect x="38" y="86" width="24" height="24" rx="5" fill="#f7a96c" stroke="#1f1815" stroke-width="2" />
              <path d="M44 98 L49 103 L57 93" stroke="#1f1815" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round" />
              <text x="76" y="103" font-family="Consolas, monospace" font-size="14" font-weight="700" fill="#1f1815">SHADOW-VERIFIED FIX</text>

              <!-- Row 3: Healed thread -->
              <path d="M16 160 L280 160" stroke="#237857" stroke-width="3.5" stroke-linecap="round" />
              <circle cx="52" cy="160" r="12" fill="#fdfcf7" stroke="#237857" stroke-width="3" />
              <path d="M46 160 L50.5 164.5 L58.5 155.5" stroke="#237857" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round" />
              <rect x="156" y="145" width="116" height="30" rx="6" fill="#fdfcf7" stroke="#237857" stroke-width="2" />
              <text x="214" y="164" text-anchor="middle" font-family="Consolas, monospace" font-size="13" font-weight="700" fill="#237857">REVERSIBLE</text>
            </svg>
          </div>
        </div>

        <div class="ribbon">
          <span class="ribbon-item"><span class="dot"></span>Verified on a shadow copy</span>
          <span class="ribbon-item"><span class="dot"></span>Undo for calendar changes</span>
          <span class="ribbon-item"><span class="dot"></span>Hash-chained audit trail</span>
        </div>
      </div>
    </div>
  </body>
</html>`;

async function main() {
  fs.mkdirSync(outDir, { recursive: true });
  const browser = await chromium.launch();
  try {
    const context = await browser.newContext({
      viewport: { width: WIDTH, height: HEIGHT },
      deviceScaleFactor: 1,
      reducedMotion: "reduce",
    });
    const page = await context.newPage();
    await page.setContent(HTML, { waitUntil: "load" });
    const rawPng = await page.screenshot({ animations: "disabled" });
    const finalBuf = await sharp(rawPng)
      .resize(WIDTH, HEIGHT)
      .png({ compressionLevel: 9, effort: 10 })
      .toBuffer();
    fs.writeFileSync(outPath, finalBuf);
    console.log(`Generated ${outPath} (${WIDTH}x${HEIGHT}, ${finalBuf.byteLength} bytes)`);
    await context.close();
  } finally {
    await browser.close();
  }
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
