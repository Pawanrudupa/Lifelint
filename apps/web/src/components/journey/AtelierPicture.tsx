import React from "react";
import {
  buildPhotoSrc,
  buildPhotoSrcSet,
  getPhotoSlotSpec,
  type AtelierPhotoName,
  type AtelierPhotoSlot,
} from "@/lib/photos";

interface AtelierPictureProps {
  photo: AtelierPhotoName;
  slot: AtelierPhotoSlot;
  alt: string;
  sizes?: string;
  priority?: boolean;
  className?: string;
  imgRef?: React.Ref<HTMLImageElement>;
  onLoad?: () => void;
}

/**
 * Renders `<picture>` with static AVIF -> WebP -> JPEG `<source>` candidates sized to `slot`.
 */
export function AtelierPicture({
  photo,
  slot,
  alt,
  sizes,
  priority = false,
  className,
  imgRef,
  onLoad,
}: AtelierPictureProps) {
  const spec = getPhotoSlotSpec(slot);
  const resolvedSizes = sizes ?? spec.defaultSizes;
  const fallbackSrc = buildPhotoSrc(photo, spec.widths[0], "jpg");

  return (
    <picture className="contents">
      <source
        type="image/avif"
        srcSet={buildPhotoSrcSet(photo, spec.widths, "avif")}
        sizes={resolvedSizes}
      />
      <source
        type="image/webp"
        srcSet={buildPhotoSrcSet(photo, spec.widths, "webp")}
        sizes={resolvedSizes}
      />
      <img
        ref={imgRef}
        src={fallbackSrc}
        srcSet={buildPhotoSrcSet(photo, spec.widths, "jpg")}
        sizes={resolvedSizes}
        alt={alt}
        width={spec.intrinsicWidth}
        height={spec.intrinsicHeight}
        loading={priority ? "eager" : "lazy"}
        fetchPriority={priority ? "high" : undefined}
        decoding={priority ? "sync" : "async"}
        onLoad={onLoad}
        className={className}
      />
    </picture>
  );
}
