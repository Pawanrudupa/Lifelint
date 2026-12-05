export type AtelierPhotoName =
  "atelier-hero-swatch" | "atelier-pattern-bench" | "atelier-mended-seam";

export type AtelierPhotoSlot = "hero" | "card" | "thumb";

interface SlotSpec {
  widths: readonly [number, number];
  intrinsicWidth: number;
  intrinsicHeight: number;
  defaultSizes: string;
}

const SLOT_SPECS: Record<AtelierPhotoSlot, SlotSpec> = {
  hero: {
    widths: [180, 360],
    intrinsicWidth: 180,
    intrinsicHeight: 134,
    defaultSizes: "154px",
  },
  card: {
    widths: [360, 720],
    intrinsicWidth: 360,
    intrinsicHeight: 269,
    defaultSizes: "(min-width: 1280px) 316px, (min-width: 768px) 30vw, calc(100vw - 68px)",
  },
  thumb: {
    widths: [112, 224],
    intrinsicWidth: 112,
    intrinsicHeight: 84,
    defaultSizes: "80px",
  },
};

export function getPhotoSlotSpec(slot: AtelierPhotoSlot): SlotSpec {
  return SLOT_SPECS[slot];
}

export function buildPhotoSrc(
  photo: AtelierPhotoName,
  width: number,
  ext: "avif" | "webp" | "jpg"
): string {
  return `/images/${photo}-${width}.${ext}`;
}

export function buildPhotoSrcSet(
  photo: AtelierPhotoName,
  widths: readonly [number, number],
  ext: "avif" | "webp" | "jpg"
): string {
  return widths.map((w) => `${buildPhotoSrc(photo, w, ext)} ${w}w`).join(", ");
}

/**
 * CSS `image-set` for the 9-tile shatter grid inside interactive craft cards (AVIF -> WebP -> JPEG).
 */
export function buildCardTileImageSet(photo: AtelierPhotoName): string {
  const [w1, w2] = SLOT_SPECS.card.widths;
  const entries = [
    `url("${buildPhotoSrc(photo, w1, "avif")}") 1x type("image/avif")`,
    `url("${buildPhotoSrc(photo, w2, "avif")}") 2x type("image/avif")`,
    `url("${buildPhotoSrc(photo, w1, "webp")}") 1x type("image/webp")`,
    `url("${buildPhotoSrc(photo, w2, "webp")}") 2x type("image/webp")`,
    `url("${buildPhotoSrc(photo, w1, "jpg")}") 1x type("image/jpeg")`,
    `url("${buildPhotoSrc(photo, w2, "jpg")}") 2x type("image/jpeg")`,
  ];
  return `image-set(${entries.join(", ")})`;
}

export function buildCardTileFallbackUrl(photo: AtelierPhotoName): string {
  return `url("${buildPhotoSrc(photo, SLOT_SPECS.card.widths[0], "jpg")}")`;
}
