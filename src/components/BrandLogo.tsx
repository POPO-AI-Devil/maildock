"use client";

import Image from "next/image";

type BrandLogoSize = "sm" | "md" | "lg";

const SIZE_PRESETS: Record<BrandLogoSize, { box: string; px: number }> = {
  sm: { box: "h-7 w-7", px: 28 },
  md: { box: "h-8 w-8", px: 32 },
  lg: { box: "h-10 w-10", px: 40 },
};

export const BRAND_LOGO_SRC = "/icons/brand-logo.png";

/**
 * Fixed Apple-style squircle brand mark for Maildock (Liquid Sapphire Mobius M).
 * Intentionally independent from theme `--md-primary` tokens so brand identity
 * stays visually consistent across all light and dark themes, with a subtle 1px
 * hairline border so the pearlescent porcelain tile stays crisp on both white
 * and dark surfaces.
 */
export function BrandLogo({
  size = "sm",
  className = "",
}: {
  size?: BrandLogoSize | number;
  className?: string;
}) {
  const isCustomNumber = typeof size === "number" && Number.isFinite(size) && size > 0;
  const px = isCustomNumber ? Math.round(size) : SIZE_PRESETS[typeof size === "string" ? size : "sm"].px;
  const sizeClass = isCustomNumber ? "" : SIZE_PRESETS[typeof size === "string" ? size : "sm"].box;

  return (
    <span
      aria-hidden="true"
      data-brand-logo="true"
      style={{
        ...(isCustomNumber ? { width: `${px}px`, height: `${px}px` } : {}),
        boxShadow:
          "0 1px 2px rgba(15, 23, 42, 0.12), inset 0 1px 0 rgba(255, 255, 255, 0.65)",
      }}
      className={`inline-flex shrink-0 items-center justify-center overflow-hidden rounded-[22%] border border-black/10 bg-[#f4f8ff] select-none dark:border-white/15 ${sizeClass} ${className}`}
    >
      <Image
        src={BRAND_LOGO_SRC}
        alt=""
        width={px}
        height={px}
        unoptimized
        priority
        draggable={false}
        className="h-full w-full object-cover"
      />
    </span>
  );
}
