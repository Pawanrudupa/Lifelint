"use client";

import React, { useCallback, useEffect, useRef, useState } from "react";
import clsx from "clsx";
import {
  buildCardTileFallbackUrl,
  buildCardTileImageSet,
  type AtelierPhotoName,
} from "@/lib/photos";
import { createPrng } from "@/lib/prng";
import { AtelierPicture } from "./AtelierPicture";

interface BackDetail {
  label: string;
  value: string;
}

interface AtelierFlatlayCardProps {
  photo: AtelierPhotoName;
  slot?: "hero" | "card";
  alt: string;
  caption: string;
  badge?: string;
  tiltDeg?: number;
  className?: string;
  priority?: boolean;
  interactive?: boolean;
  seed?: number;
  backTitle?: string;
  backNote?: string;
  backDetails?: BackDetail[];
}

const TILE_POSITIONS = [
  "0% 0%",
  "50% 0%",
  "100% 0%",
  "0% 50%",
  "50% 50%",
  "100% 50%",
  "0% 100%",
  "50% 100%",
  "100% 100%",
];

function getTileFractures(seed: number) {
  const rng = createPrng(seed);
  return TILE_POSITIONS.map((pos, idx) => ({
    idx,
    pos,
    dx: Math.round((rng() - 0.5) * 44),
    dy: Math.round((rng() - 0.5) * 38),
    rot: Math.round((rng() - 0.5) * 16),
  }));
}

export function AtelierFlatlayCard({
  photo,
  slot = "card",
  alt,
  caption,
  badge,
  tiltDeg = -1.6,
  className,
  priority = false,
  interactive = true,
  seed = 101,
  backTitle = "Thread Pattern Specification",
  backNote = "Checked on a copy of your week before anything touches your calendar.",
  backDetails = [
    { label: "Status", value: "Verified · 0 new snags" },
    { label: "Undo", value: "Instant via seam ripper" },
  ],
}: AtelierFlatlayCardProps) {
  const [flipped, setFlipped] = useState(false);
  const [hovered, setHovered] = useState(false);
  const [tilt, setTilt] = useState<{ rx: number; ry: number }>({ rx: 0, ry: 0 });
  const imgRef = useRef<HTMLImageElement | null>(null);
  const shatterGridRef = useRef<HTMLDivElement | null>(null);

  const syncTileBackgrounds = useCallback(() => {
    const grid = shatterGridRef.current;
    if (!grid) return;
    const supportsImageSet =
      typeof CSS !== "undefined" &&
      typeof CSS.supports === "function" &&
      CSS.supports("background-image", 'image-set(url("x.avif") 1x type("image/avif"))');
    grid.style.setProperty(
      "--shatter-bg",
      supportsImageSet ? buildCardTileImageSet(photo) : buildCardTileFallbackUrl(photo)
    );
  }, [photo]);

  useEffect(() => {
    if (interactive && imgRef.current?.complete && imgRef.current.naturalWidth > 0) {
      syncTileBackgrounds();
    }
  }, [interactive, syncTileBackgrounds]);

  const tiles = React.useMemo(() => getTileFractures(seed), [seed]);

  const handleMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!interactive || flipped) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const nx = (e.clientX - rect.left) / Math.max(1, rect.width) - 0.5;
    const ny = (e.clientY - rect.top) / Math.max(1, rect.height) - 0.5;
    setTilt({ rx: Math.round(-ny * 9 * 10) / 10, ry: Math.round(nx * 10 * 10) / 10 });
  };

  const resetHover = () => {
    setHovered(false);
    setTilt({ rx: 0, ry: 0 });
  };

  if (!interactive) {
    return (
      <figure
        data-paper-lift="true"
        data-tilt={String(tiltDeg)}
        className={clsx("photo-mount relative p-2.5 pb-3", className)}
        style={{ transform: `rotate(${tiltDeg}deg)` }}
      >
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -top-2 left-4 z-10 h-4 w-10 -rotate-6 border border-ink/50 bg-apricot-wash/90"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute -top-2 right-4 z-10 h-4 w-10 rotate-6 border border-ink/70 bg-apricot/85"
        />
        <div className="relative aspect-[4/3] w-full overflow-hidden rounded-sm border border-ink/80 bg-cotton">
          <AtelierPicture
            photo={photo}
            slot={slot}
            alt={alt}
            priority={priority}
            className="h-full w-full object-cover"
          />
        </div>
        <figcaption className="mt-2.5 flex flex-wrap items-center justify-between gap-2 px-0.5">
          <span className="font-mono text-xs leading-tight text-ink">{caption}</span>
          {badge ? (
            <span className="rounded-sm border border-ink bg-apricot-wash px-1.5 py-0.5 font-mono text-xs font-semibold uppercase tracking-[0.06em] text-ink">
              {badge}
            </span>
          ) : null}
        </figcaption>
      </figure>
    );
  }

  return (
    <div
      data-paper-lift="true"
      data-tilt={String(tiltDeg)}
      onMouseEnter={() => setHovered(true)}
      onMouseMove={handleMouseMove}
      onMouseLeave={resetHover}
      className={clsx("perspective-1000 relative", className)}
    >
      {/* Washi tape corners */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -top-2 left-4 z-20 h-4 w-10 -rotate-6 border border-ink/50 bg-apricot-wash/90"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -top-2 right-4 z-20 h-4 w-10 rotate-6 border border-ink/70 bg-apricot/85"
      />

      {/* 3D Rotatable Inner Card */}
      <div
        className={clsx(
          "preserve-3d relative min-h-[340px] transition-transform duration-500 ease-out motion-reduce:transition-none",
          flipped && "rotate-y-180"
        )}
        style={{
          transform: flipped
            ? "rotateY(180deg)"
            : `rotate(${tiltDeg}deg) rotateX(${tilt.rx}deg) rotateY(${tilt.ry}deg) translateY(${
                hovered ? -4 : 0
              }px)`,
        }}
      >
        {/* Front Face: 3x3 Scroll-Shatter & Hover-Seam Photo */}
        <div
          aria-hidden={flipped}
          className={clsx(
            "backface-hidden photo-mount relative flex min-h-[340px] flex-col justify-between p-2.5 pb-3 transition-shadow duration-200",
            hovered && "shadow-[7px_7px_0_rgb(var(--ink-rgb)/0.22)]"
          )}
        >
          <div
            data-shatter-card="true"
            className="relative aspect-[4/3] w-full overflow-hidden rounded-sm border border-ink/85 bg-apricot-wash/40"
          >
            {/* Semantic lazy/preloaded picture element */}
            <AtelierPicture
              photo={photo}
              slot={slot}
              alt={alt}
              priority={priority}
              imgRef={imgRef}
              onLoad={syncTileBackgrounds}
              className="pointer-events-none absolute inset-0 h-full w-full object-cover opacity-0"
            />

            {/* 9 synchronized pieces that break apart on scroll & separate subtly on hover */}
            <div
              ref={shatterGridRef}
              className={clsx(
                "grid h-full w-full grid-cols-3 grid-rows-3 transition-[gap,padding] duration-300 ease-out",
                hovered ? "gap-1.5 bg-apricot/40 p-1" : "gap-0 p-0"
              )}
            >
              {tiles.map((tile) => (
                <div
                  key={tile.idx}
                  data-shatter-tile="true"
                  data-dx={String(tile.dx)}
                  data-dy={String(tile.dy)}
                  data-rot={String(tile.rot)}
                  className={clsx(
                    "shatter-tile-bg h-full w-full bg-no-repeat transition-transform duration-300 ease-out",
                    hovered && tile.idx % 2 === 0 && "scale-[0.97]",
                    hovered && tile.idx === 4 && "scale-[1.03]"
                  )}
                  style={{
                    backgroundSize: "300% 300%",
                    backgroundPosition: tile.pos,
                  }}
                />
              ))}
            </div>
          </div>

          <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2 px-0.5">
            <span className="font-mono text-xs leading-tight text-ink">{caption}</span>
            <div className="flex items-center gap-1.5">
              {badge ? (
                <span className="rounded-sm border border-ink bg-apricot-wash px-1.5 py-0.5 font-mono text-xs font-semibold uppercase tracking-[0.06em] text-ink">
                  {badge}
                </span>
              ) : null}
              <button
                type="button"
                onClick={() => setFlipped(true)}
                tabIndex={flipped ? -1 : 0}
                className="rounded-sm border border-ink bg-ink px-2 py-0.5 font-mono text-xs font-semibold uppercase tracking-[0.06em] text-paper transition-colors hover:bg-apricot hover:text-ink"
              >
                Flip card
              </button>
            </div>
          </div>
        </div>

        {/* Back Face: Pattern Spec & Live Thread Breakdown */}
        <div
          aria-hidden={!flipped}
          className="backface-hidden rotate-y-180 photo-mount absolute inset-0 flex flex-col justify-between bg-apricot-wash p-3.5 text-ink"
        >
          <div>
            <div className="flex items-center justify-between gap-2 border-b border-ink/25 pb-2">
              <span className="font-mono text-xs font-semibold uppercase tracking-[0.08em] text-ink">
                {badge ?? "PATTERN NOTE"}
              </span>
              <button
                type="button"
                onClick={() => setFlipped(false)}
                tabIndex={flipped ? 0 : -1}
                className="rounded-sm border border-ink bg-paper px-2 py-0.5 font-mono text-xs font-semibold uppercase tracking-[0.06em] text-ink transition-colors hover:bg-apricot"
              >
                Back to photo
              </button>
            </div>
            <h3 className="mt-2.5 font-serif text-xl leading-tight text-ink">{backTitle}</h3>
            <p className="mt-1.5 text-[15px] leading-snug text-ink/85">{backNote}</p>
          </div>

          <dl className="space-y-1 rounded border border-ink/35 bg-paper p-2.5">
            {backDetails.map((d) => (
              <div key={d.label} className="flex items-baseline justify-between gap-2">
                <dt className="font-mono text-xs uppercase tracking-wide text-ink/75">{d.label}</dt>
                <dd className="font-mono text-xs font-semibold text-ink">{d.value}</dd>
              </div>
            ))}
          </dl>
        </div>
      </div>
    </div>
  );
}
