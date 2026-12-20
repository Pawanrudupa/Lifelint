import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";
import { describe, expect, it } from "vitest";

const here = path.dirname(fileURLToPath(import.meta.url));
const previewDir = path.resolve(here, "../../public/preview");
const socialPreviewPath = path.resolve(here, "../../../../docs/assets/social-preview.png");
const socialPreviewScriptPath = path.resolve(here, "../../scripts/generate-social-preview.mjs");

const EXPECTED_BASES = ["week-loom", "fix-review", "audit-trail"] as const;
const EXPECTED_EXTS = ["avif", "webp", "png"] as const;
const MAX_BYTES = 120 * 1024;
const SOCIAL_PREVIEW_MAX_BYTES = 100 * 1024;
const EXPECTED_WIDTH = 1440;
const EXPECTED_HEIGHT = 900;

describe("landing preview screenshots", () => {
  it("keeps deterministic AVIF, WebP, and PNG assets at 1440x900 within 120 KB", async () => {
    for (const base of EXPECTED_BASES) {
      for (const ext of EXPECTED_EXTS) {
        const filePath = path.join(previewDir, `${base}.${ext}`);
        expect(fs.existsSync(filePath), `Missing preview asset ${base}.${ext}`).toBe(true);
        const stat = fs.statSync(filePath);
        expect(stat.size).toBeGreaterThan(0);
        expect(
          stat.size,
          `${base}.${ext} size ${stat.size} exceeds ${MAX_BYTES}`
        ).toBeLessThanOrEqual(MAX_BYTES);
        const meta = await sharp(filePath).metadata();
        expect(meta.width, `${base}.${ext} width`).toBe(EXPECTED_WIDTH);
        expect(meta.height, `${base}.${ext} height`).toBe(EXPECTED_HEIGHT);
      }
    }
  });

  it("keeps the deterministic 1280x640 social preview PNG within 100 KB and accurate undo copy", async () => {
    expect(fs.existsSync(socialPreviewPath), "Missing docs/assets/social-preview.png").toBe(true);
    const stat = fs.statSync(socialPreviewPath);
    expect(stat.size).toBeGreaterThan(0);
    expect(
      stat.size,
      `social-preview.png size ${stat.size} exceeds ${SOCIAL_PREVIEW_MAX_BYTES}`
    ).toBeLessThanOrEqual(SOCIAL_PREVIEW_MAX_BYTES);
    const meta = await sharp(socialPreviewPath).metadata();
    expect(meta.format).toBe("png");
    expect(meta.width).toBe(1280);
    expect(meta.height).toBe(640);

    const scriptSource = fs.readFileSync(socialPreviewScriptPath, "utf-8");
    expect(scriptSource).toContain("Undo for calendar changes");
    expect(scriptSource).not.toMatch(/one[- ]click undo/i);
  });
});
