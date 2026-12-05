import React from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AtelierPicture } from "@/components/journey/AtelierPicture";
import { buildCardTileFallbackUrl, buildCardTileImageSet, getPhotoSlotSpec } from "@/lib/photos";

describe("landing photo helpers and AtelierPicture", () => {
  it("exposes exact 1x and 2x slot widths and intrinsic dimensions", () => {
    expect(getPhotoSlotSpec("hero").widths).toEqual([180, 360]);
    expect(getPhotoSlotSpec("hero").intrinsicWidth).toBe(180);
    expect(getPhotoSlotSpec("hero").intrinsicHeight).toBe(134);

    expect(getPhotoSlotSpec("card").widths).toEqual([360, 720]);
    expect(getPhotoSlotSpec("card").intrinsicWidth).toBe(360);
    expect(getPhotoSlotSpec("card").intrinsicHeight).toBe(269);

    expect(getPhotoSlotSpec("thumb").widths).toEqual([112, 224]);
    expect(getPhotoSlotSpec("thumb").intrinsicWidth).toBe(112);
    expect(getPhotoSlotSpec("thumb").intrinsicHeight).toBe(84);
  });

  it("renders <picture> with AVIF then WebP then JPEG, explicit dimensions, and eager hero vs lazy elsewhere", () => {
    const heroHtml = renderToStaticMarkup(
      React.createElement(AtelierPicture, {
        photo: "atelier-hero-swatch",
        slot: "hero",
        alt: "Hero swatch",
        priority: true,
      })
    );
    const avifIdx = heroHtml.indexOf('type="image/avif"');
    const webpIdx = heroHtml.indexOf('type="image/webp"');
    const imgIdx = heroHtml.indexOf("<img ");
    expect(avifIdx).toBeGreaterThan(-1);
    expect(webpIdx).toBeGreaterThan(avifIdx);
    expect(imgIdx).toBeGreaterThan(webpIdx);
    expect(heroHtml).toContain("atelier-hero-swatch-180.avif 180w");
    expect(heroHtml).toContain("atelier-hero-swatch-360.avif 360w");
    expect(heroHtml).toContain('width="180"');
    expect(heroHtml).toContain('height="134"');
    expect(heroHtml).toContain('loading="eager"');
    expect(heroHtml).toContain('fetchPriority="high"');

    const cardHtml = renderToStaticMarkup(
      React.createElement(AtelierPicture, {
        photo: "atelier-pattern-bench",
        slot: "card",
        alt: "Pattern bench",
      })
    );
    expect(cardHtml).toContain("atelier-pattern-bench-360.avif 360w");
    expect(cardHtml).toContain("atelier-pattern-bench-720.avif 720w");
    expect(cardHtml).toContain('loading="lazy"');
    expect(cardHtml).not.toContain("fetchPriority");
  });

  it("builds image-set and JPEG fallback URLs for interactive shatter tiles", () => {
    const imgSet = buildCardTileImageSet("atelier-mended-seam");
    expect(imgSet.startsWith("image-set(")).toBe(true);
    expect(imgSet.endsWith(")")).toBe(true);
    expect(imgSet).toContain('/images/atelier-mended-seam-360.avif") 1x type("image/avif")');
    expect(imgSet).toContain('/images/atelier-mended-seam-720.webp") 2x type("image/webp")');
    expect(imgSet).toContain('/images/atelier-mended-seam-360.jpg") 1x type("image/jpeg")');
    expect(buildCardTileFallbackUrl("atelier-mended-seam")).toBe(
      'url("/images/atelier-mended-seam-360.jpg")'
    );
  });
});
