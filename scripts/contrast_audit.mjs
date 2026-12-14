#!/usr/bin/env node
/**
 * Contrast and palette token audit for apps/web (landing page `/` and `/app`).
 * Parses `:root` tokens from `apps/web/src/app/globals.css`, cross-checks
 * single-source-of-truth parity in `palette.ts` and `icon.svg`, scans components
 * for removed tokens/hard-coded literals, and verifies WCAG 2.1 contrast ratios
 * for every foreground/background pair used on `/` and `/app`.
 */
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const GLOBALS_PATH = path.join(ROOT, "apps/web/src/app/globals.css");
const PALETTE_PATH = path.join(ROOT, "apps/web/src/lib/palette.ts");
const ICON_PATH = path.join(ROOT, "apps/web/src/app/icon.svg");
const TAILWIND_PATH = path.join(ROOT, "apps/web/tailwind.config.ts");
const COMPONENTS_DIR = path.join(ROOT, "apps/web/src/components");

function parseCssVars(cssText) {
  const vars = {};
  const re = /--([a-z0-9-]+):\s*([^;]+);/gi;
  let match;
  while ((match = re.exec(cssText)) !== null) {
    vars[match[1]] = match[2].trim();
  }
  return vars;
}

function hexToRgb(hex) {
  const clean = hex.replace("#", "").trim();
  if (!/^[0-9a-f]{6}$/i.test(clean)) {
    throw new Error(`Invalid hex color: ${hex}`);
  }
  return [
    Number.parseInt(clean.slice(0, 2), 16),
    Number.parseInt(clean.slice(2, 4), 16),
    Number.parseInt(clean.slice(4, 6), 16),
  ];
}

function blend(fg, bg, alpha) {
  return fg.map((channel, i) => channel * alpha + bg[i] * (1 - alpha));
}

function relativeLuminance([r, g, b]) {
  const lin = (v) => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4;
  };
  return 0.2126 * lin(r) + 0.7152 * lin(g) + 0.0722 * lin(b);
}

function contrastRatio(c1, c2) {
  const l1 = relativeLuminance(c1);
  const l2 = relativeLuminance(c2);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}

function walkFiles(dir) {
  const out = [];
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walkFiles(full));
    else if (/\.(ts|tsx|css|svg)$/.test(entry.name)) out.push(full);
  }
  return out;
}

const globalsText = fs.readFileSync(GLOBALS_PATH, "utf8");
const paletteText = fs.readFileSync(PALETTE_PATH, "utf8");
const iconText = fs.readFileSync(ICON_PATH, "utf8");
const tailwindText = fs.readFileSync(TAILWIND_PATH, "utf8");
const cssVars = parseCssVars(globalsText);

const errors = [];

// 1. Validate RGB-channel consistency and v2 token definitions
const expectedTokens = [
  "cotton",
  "paper",
  "ink",
  "apricot",
  "apricot-wash",
  "apricot-deep",
  "snag",
  "healed",
  "thread",
];
for (const token of expectedTokens) {
  if (!cssVars[token] || !cssVars[`${token}-rgb`]) {
    errors.push(`Missing CSS variable --${token} or --${token}-rgb in globals.css`);
    continue;
  }
  const rgb = hexToRgb(cssVars[token]).join(" ");
  if (cssVars[`${token}-rgb`] !== rgb) {
    errors.push(`Mismatch: --${token} (${cssVars[token]} -> ${rgb}) != --${token}-rgb (${cssVars[`${token}-rgb`]})`);
  }
}

for (const banned of ["--indigo", "--indigo-wash", "--turmeric", "--sage-wash"]) {
  if (globalsText.includes(banned) || tailwindText.includes(banned.slice(2))) {
    errors.push(`Banned legacy token ${banned} still present in CSS or Tailwind config`);
  }
}

if (cssVars.snag?.toLowerCase() !== "#b3123f") {
  errors.push(`Expected --snag to be #B3123F (crimson), found ${cssVars.snag}`);
}
if (cssVars.thread?.toLowerCase() !== "#c9c6bb") {
  errors.push(`Expected --thread to be #C9C6BB, found ${cssVars.thread}`);
}

// 2. Verify palette.ts and icon.svg stay synced to globals.css
const paletteMap = {
  cotton: "cotton",
  paper: "paper",
  ink: "ink",
  apricot: "apricot",
  apricotWash: "apricot-wash",
  apricotDeep: "apricot-deep",
  snag: "snag",
  healed: "healed",
  thread: "thread",
};
for (const [key, cssName] of Object.entries(paletteMap)) {
  const m = paletteText.match(new RegExp(`${key}:\\s*"(#[0-9A-Fa-f]{6})"`));
  if (!m) {
    errors.push(`Missing ${key} in palette.ts`);
  } else if (m[1].toLowerCase() !== cssVars[cssName].toLowerCase()) {
    errors.push(`palette.ts.${key} (${m[1]}) != globals.css --${cssName} (${cssVars[cssName]})`);
  }
}

for (const legacyHex of ["#c6281e", "#d93226", "#f0b323", "#f49b56", "#443732"]) {
  for (const [name, content] of [
    ["globals.css", globalsText],
    ["palette.ts", paletteText],
    ["icon.svg", iconText],
  ]) {
    if (content.toLowerCase().includes(legacyHex)) {
      errors.push(`Legacy off-palette hex ${legacyHex} found in ${name}`);
    }
  }
}

// 3. Scan components for forbidden tokens, sub-12px sizing, or hard-coded hex/rgb literals
for (const file of walkFiles(COMPONENTS_DIR)) {
  const rel = path.relative(ROOT, file);
  const src = fs.readFileSync(file, "utf8");
  if (/turmeric|indigo|sage-wash|sage-linen/i.test(src)) {
    errors.push(`Legacy color token reference in component ${rel}`);
  }
  if (/text-\[(?:[1-9]|1[01])px\]/.test(src)) {
    errors.push(`Sub-12px typography token found in component ${rel}`);
  }
  if (/#[0-9a-fA-F]{3,8}\b/.test(src) || /rgba?\(\s*\d/i.test(src)) {
    errors.push(`Hard-coded hex or raw numeric rgb/rgba literal in component ${rel}`);
  }
}

// 4. Compute contrast ratios for all pairs used on `/` and `/app`
const C = Object.fromEntries(expectedTokens.map((t) => [t, hexToRgb(cssVars[t])]));
const ledgerCardBg = blend(C.cotton, C.paper, 0.70);

const PAIRS = [
  { name: "ink on cotton (body, headings, /app bg)", fg: C.ink, bg: C.cotton, min: 4.5, where: "Layout body, Hero, Chapters 1-7" },
  { name: "ink/85 on cotton (chapter lead copy)", fg: blend(C.ink, C.cotton, 0.85), bg: C.cotton, min: 4.5, where: "JourneyTrack chapters" },
  { name: "ink/80 on cotton (secondary hints)", fg: blend(C.ink, C.cotton, 0.80), bg: C.cotton, min: 4.5, where: "CraftStrip, WorkbenchScenes" },
  { name: "ink/75 on cotton (scroll pct & subtitles)", fg: blend(C.ink, C.cotton, 0.75), bg: C.cotton, min: 4.5, where: "JourneyTrack spool, SealWorkbench" },
  { name: "ink on paper (cards, CareLabel, /app, 404)", fg: C.ink, bg: C.paper, min: 4.5, where: "Cards, CareLabel, AppShell, /app, 404, error" },
  { name: "ink/85 on paper (card body & lists)", fg: blend(C.ink, C.paper, 0.85), bg: C.paper, min: 4.5, where: "AppLoomView, SafetyBoundary, 404" },
  { name: "ink/80 on paper (card descriptions & nav idle)", fg: blend(C.ink, C.paper, 0.80), bg: C.paper, min: 4.5, where: "TopAtelierBar, AppShell nav/counts, Inspection" },
  { name: "ink/75 on paper (rationales & SewingNav idle)", fg: blend(C.ink, C.paper, 0.75), bg: C.paper, min: 4.5, where: "Hangtag, SewingButtonNav, PatchWorkbench" },
  { name: "ink/70 on paper (digest & meta keys)", fg: blend(C.ink, C.paper, 0.70), bg: C.paper, min: 4.5, where: "error.tsx, FlatlayCard dt" },
  { name: "ink/70 on cotton/70 over paper (basting idle & ledger)", fg: blend(C.ink, ledgerCardBg, 0.70), bg: ledgerCardBg, min: 4.5, where: "BastingStitchTimeline, Ledger details" },
  { name: "ink/70 on apricot-wash/60 over paper (basting active)", fg: blend(C.ink, blend(C["apricot-wash"], C.paper, 0.60), 0.70), bg: blend(C["apricot-wash"], C.paper, 0.60), min: 4.5, where: "BastingStitchTimeline active" },
  { name: "ink/80 on apricot-wash/60 over paper (AppShell nav hover)", fg: blend(C.ink, blend(C["apricot-wash"], C.paper, 0.60), 0.80), bg: blend(C["apricot-wash"], C.paper, 0.60), min: 4.5, where: "AppShell inactive tab hover" },
  { name: "ink on apricot-wash (AppShell chips, active tab, SafetyBoundary)", fg: C.ink, bg: C["apricot-wash"], min: 4.5, where: "AppShell Sandbox chip/active tab/reset confirm, SafetyBoundary" },
  { name: "ink/85 on cotton (AppLoomView snag card summary)", fg: blend(C.ink, C.cotton, 0.85), bg: C.cotton, min: 4.5, where: "AppLoomView open snag cards, JourneyTrack" },
  { name: "ink/85 on apricot-wash (flip back body)", fg: blend(C.ink, C["apricot-wash"], 0.85), bg: C["apricot-wash"], min: 4.5, where: "AtelierFlatlayCard backNote" },
  { name: "ink/80 on apricot-wash (WeekLoom work-block meta)", fg: blend(C.ink, C["apricot-wash"], 0.80), bg: C["apricot-wash"], min: 4.5, where: "WeekLoom mobile work block card" },
  { name: "ink/75 on apricot-wash (WeekLoom clamped wash label)", fg: blend(C.ink, C["apricot-wash"], 0.75), bg: C["apricot-wash"], min: 4.5, where: "WeekLoom work block secondary hint" },
  { name: "paper on apricot-deep (WeekLoom Now pill)", fg: C.paper, bg: C["apricot-deep"], min: 4.5, where: "WeekLoom Now (sandbox clock) marker" },
  { name: "ink on apricot-wash/75 over paper (SewingNav active)", fg: C.ink, bg: blend(C["apricot-wash"], C.paper, 0.75), min: 4.5, where: "SewingButtonNav active (fixed)" },
  { name: "ink on apricot (CTA, Patch, ProofChart, Ledger badge)", fg: C.ink, bg: C.apricot, min: 4.5, where: "Button primary, Patch, ProofChart, Ledger" },
  { name: "ink/90 on apricot (ProofChart copy)", fg: blend(C.ink, C.apricot, 0.90), bg: C.apricot, min: 4.5, where: "ProofChart summary" },
  { name: "ink/80 on apricot (Patch subtitle)", fg: blend(C.ink, C.apricot, 0.80), bg: C.apricot, min: 4.5, where: "PatchWorkbench drag label" },
  { name: "apricot-deep on paper (thread labels, Proof bar, Leaves device)", fg: C["apricot-deep"], bg: C.paper, min: 4.5, where: "BastingStitchTimeline, ProofChart bar, PrivacySection Leaves device badge" },
  { name: "apricot-deep on cotton/70 over paper (Ledger numerals)", fg: C["apricot-deep"], bg: ledgerCardBg, min: 4.5, where: "AtelierLedgerStrip numerals" },
  { name: "apricot-deep on cotton (chapter eyebrows, pattern)", fg: C["apricot-deep"], bg: C.cotton, min: 4.5, where: "Chapters 01-05, 07, Pattern pieces" },
  { name: "ink/90 on cotton (PrivacySection cards & mode summaries)", fg: blend(C.ink, C.cotton, 0.90), bg: C.cotton, min: 4.5, where: "PrivacySection reader mode cards" },
  { name: "ink/85 on apricot-wash (PrivacySection Hosted destination)", fg: blend(C.ink, C["apricot-wash"], 0.85), bg: C["apricot-wash"], min: 4.5, where: "PrivacySection Hosted model destination & AtelierFlatlayCard backNote" },
  { name: "snag (#B3123F) on cotton (SnagPin, ThreadCanvas)", fg: C.snag, bg: C.cotton, min: 4.5, where: "SnagPin, Workbench" },
  { name: "snag (#B3123F) on paper (pill, global-error, canvas)", fg: C.snag, bg: C.paper, min: 4.5, where: "BastingStitchTimeline, global-error, canvas" },
  { name: "snag (#B3123F) on apricot-wash (crimson snag over wash)", fg: C.snag, bg: C["apricot-wash"], min: 4.5, where: "Cross-check highlight" },
  { name: "paper on snag (#FDFCF7 on #B3123F) (SnagPin badge)", fg: C.paper, bg: C.snag, min: 4.5, where: "WeekLoom SnagPin number badge" },
  { name: "healed (#237857) on paper (verified stitch label)", fg: C.healed, bg: C.paper, min: 4.5, where: "CareLabel healed, Proof bar, PolicyBadge allow, FixesReady score" },
  { name: "healed (#237857) on apricot-wash/75 over paper (attached)", fg: C.healed, bg: blend(C["apricot-wash"], C.paper, 0.75), min: 4.5, where: "PatchWorkbench attached" },
  { name: "snag (#B3123F) on apricot-wash/60 over paper (denied & introduces alert)", fg: C.snag, bg: blend(C["apricot-wash"], C.paper, 0.60), min: 4.5, where: "StitchPlan denied alert, AppPatchView introduces warning" },
  { name: "snag (#B3123F) on apricot-wash/60 over cotton (removed preview item)", fg: C.snag, bg: blend(C["apricot-wash"], C.cotton, 0.60), min: 4.5, where: "PatchWeekPreview removed event badge" },
  { name: "ink on apricot-wash/80 over paper (stitch approval checkbox)", fg: C.ink, bg: blend(C["apricot-wash"], C.paper, 0.80), min: 4.5, where: "StitchPlan ask approval checkbox" },
  { name: "paper on healed (approved stitch knot)", fg: C.paper, bg: C.healed, min: 4.5, where: "StitchPlan approved action knot" },
  { name: "snag (#B3123F) on cotton (dialog validation & input error)", fg: C.snag, bg: C.cotton, min: 4.5, where: "ActionEditDialog inline error" },
  { name: "ink/75 on paper (dialog hints & counters)", fg: blend(C.ink, C.paper, 0.75), bg: C.paper, min: 4.5, where: "ActionEditDialog hints & counters, StitchPlan Changed from" },
  { name: "paper on ink (TopAtelierBar ticker)", fg: C.paper, bg: C.ink, min: 4.5, where: "TopAtelierBar ticker" },
  { name: "ink/70 on cotton (disabled button text)", fg: blend(C.ink, C.cotton, 0.70), bg: C.cotton, min: 4.5, where: ".tactile-btn:disabled" },
  { name: "ink/70 on paper (unlit snag card & meta keys)", fg: blend(C.ink, C.paper, 0.70), bg: C.paper, min: 4.5, where: "InspectionWorkbench unlit, FlatlayCard, error.tsx" },
  { name: "focus outer ink vs cotton/paper", fg: C.ink, bg: C.cotton, min: 3.0, where: "Global :focus-visible outer ring" },
  { name: "focus inner apricot-deep vs cotton/paper", fg: C["apricot-deep"], bg: C.cotton, min: 3.0, where: "Global :focus-visible inner ring" },
];

for (const stop of [0, 0.25, 0.5, 0.75, 1]) {
  const washBg = blend(C["apricot-wash"], C.cotton, stop);
  const pct = Math.round(stop * 100);
  PAIRS.push(
    { name: `ink on scroll-wash ${pct}%`, fg: C.ink, bg: washBg, min: 4.5, where: `Landing scroll wash ${pct}%` },
    { name: `ink/85 on scroll-wash ${pct}%`, fg: blend(C.ink, washBg, 0.85), bg: washBg, min: 4.5, where: `Landing lead copy wash ${pct}%` },
    { name: `ink/80 on scroll-wash ${pct}%`, fg: blend(C.ink, washBg, 0.80), bg: washBg, min: 4.5, where: `Landing hints wash ${pct}%` },
    { name: `snag on scroll-wash ${pct}%`, fg: C.snag, bg: washBg, min: 4.5, where: `Landing snag pins wash ${pct}%` }
  );
}

console.log("| Pair | Ratio | Min | Status | Where used |");
console.log("| :--- | :---: | :---: | :---: | :--- |");
for (const p of PAIRS) {
  const ratio = contrastRatio(p.fg, p.bg);
  const ok = ratio >= p.min;
  if (!ok) {
    errors.push(`Contrast failure (${ratio.toFixed(2)}:1 < ${p.min}:1): ${p.name}`);
  }
  console.log(`| ${p.name} | ${ratio.toFixed(2)}:1 | ${p.min.toFixed(1)}:1 | ${ok ? "PASS" : "FAIL"} | ${p.where} |`);
}

if (errors.length > 0) {
  console.error("\nAudit failed:");
  for (const err of errors) console.error(`- ${err}`);
  process.exit(1);
}

console.log(`\nPalette v2 audit passed: ${PAIRS.length} colour pairs verified, zero violations.`);
