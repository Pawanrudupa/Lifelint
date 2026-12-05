import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

sharp.concurrency(1);
sharp.cache(false);

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const SRC_DIR = path.resolve(__dirname, "../assets-src/photos");
const OUT_DIR = path.resolve(__dirname, "../public/images");

const PHOTO_SPECS = [
  { name: "atelier-hero-swatch", file: "atelier-hero-swatch.jpg", widths: [180, 360, 720] },
  {
    name: "atelier-pattern-bench",
    file: "atelier-pattern-bench.jpg",
    widths: [112, 224, 360, 720],
  },
  { name: "atelier-mended-seam", file: "atelier-mended-seam.jpg", widths: [112, 224, 360, 720] },
];

async function generateVariants() {
  fs.mkdirSync(OUT_DIR, { recursive: true });

  // Remove any stale files in OUT_DIR so only generated variants ship in public/images.
  for (const existing of fs.readdirSync(OUT_DIR)) {
    fs.rmSync(path.join(OUT_DIR, existing), { recursive: true, force: true });
  }

  let totalAvif = 0;
  let totalWebp = 0;
  let totalJpg = 0;

  for (const spec of PHOTO_SPECS) {
    const srcPath = path.join(SRC_DIR, spec.file);
    const inputBuffer = fs.readFileSync(srcPath);
    const meta = await sharp(inputBuffer).metadata();
    if (!meta.width || !meta.height) {
      throw new Error(`Missing natural dimensions for ${spec.file}`);
    }

    for (const width of spec.widths) {
      const height = Math.round((width * meta.height) / meta.width);
      const resizedBuffer = await sharp(inputBuffer)
        .resize({
          width,
          height,
          fit: "cover",
          kernel: sharp.kernel.lanczos3,
          withoutEnlargement: true,
        })
        .toBuffer();

      const outputs = [
        {
          ext: "avif",
          pipeline: () =>
            sharp(resizedBuffer).avif({ quality: 70, effort: 6, chromaSubsampling: "4:2:0" }),
        },
        {
          ext: "webp",
          pipeline: () => sharp(resizedBuffer).webp({ quality: 80, effort: 6 }),
        },
        {
          ext: "jpg",
          pipeline: () =>
            sharp(resizedBuffer).jpeg({ quality: 84, mozjpeg: true, progressive: true }),
        },
      ];

      for (const fmt of outputs) {
        const outName = `${spec.name}-${width}.${fmt.ext}`;
        const outPath = path.join(OUT_DIR, outName);
        const buf = await fmt.pipeline().toBuffer();
        fs.writeFileSync(outPath, buf);
        if (fmt.ext === "avif") totalAvif += buf.length;
        if (fmt.ext === "webp") totalWebp += buf.length;
        if (fmt.ext === "jpg") totalJpg += buf.length;
        console.log(`${outName} (${width}x${height}): ${buf.length} B`);
      }
    }
  }

  console.log(
    `Totals across all variants -> AVIF: ${totalAvif} B, WebP: ${totalWebp} B, JPEG: ${totalJpg} B`
  );
}

generateVariants().catch((err) => {
  console.error(err);
  process.exit(1);
});
