import React from "react";
import Image from "next/image";
import clsx from "clsx";

interface AtelierFlatlayCardProps {
  src: string;
  alt: string;
  caption: string;
  badge?: string;
  tiltDeg?: number;
  className?: string;
  priority?: boolean;
}

export function AtelierFlatlayCard({
  src,
  alt,
  caption,
  badge,
  tiltDeg = -1.6,
  className,
  priority = false,
}: AtelierFlatlayCardProps) {
  return (
    <figure
      data-paper-lift="true"
      data-tilt={String(tiltDeg)}
      className={clsx("photo-mount relative p-2.5 pb-3", className)}
      style={{ transform: `rotate(${tiltDeg}deg)` }}
    >
      {/* Washi tape corners */}
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -top-2 left-4 z-10 h-4 w-10 -rotate-6 border border-ink/50 bg-apricot-wash/90"
      />
      <span
        aria-hidden="true"
        className="pointer-events-none absolute -top-2 right-4 z-10 h-4 w-10 rotate-6 border border-ink/50 bg-turmeric/75"
      />

      <div className="relative aspect-[4/3] w-full overflow-hidden rounded-sm border border-ink/80 bg-cotton">
        <Image
          src={src}
          alt={alt}
          width={960}
          height={720}
          priority={priority}
          className="h-full w-full object-cover"
        />
      </div>

      <figcaption className="mt-2.5 flex flex-wrap items-center justify-between gap-2 px-0.5">
        <span className="font-mono text-[11px] leading-tight text-ink">{caption}</span>
        {badge ? (
          <span className="rounded-sm border border-ink bg-apricot-wash px-1.5 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-[0.06em] text-ink">
            {badge}
          </span>
        ) : null}
      </figcaption>
    </figure>
  );
}
