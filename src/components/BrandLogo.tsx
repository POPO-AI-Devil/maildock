"use client";

type BrandLogoSize = "sm" | "md" | "lg";

const SIZE_CLASSES: Record<BrandLogoSize, { box: string; icon: string }> = {
  sm: { box: "h-7 w-7 rounded-[8px]", icon: "h-4 w-4" },
  md: { box: "h-8 w-8 rounded-[9px]", icon: "h-[18px] w-[18px]" },
  lg: { box: "h-10 w-10 rounded-[11px]", icon: "h-[22px] w-[22px]" },
};

/**
 * Fixed Apple-style squircle brand mark for Maildock.
 * Intentionally independent from theme `--md-primary` tokens so brand identity
 * stays visually consistent across all light and dark themes.
 */
export function BrandLogo({
  size = "sm",
  className = "",
}: {
  size?: BrandLogoSize;
  className?: string;
}) {
  const dims = SIZE_CLASSES[size];

  return (
    <span
      aria-hidden="true"
      data-brand-logo="true"
      style={{
        background: "linear-gradient(145deg, #2563eb 0%, #1d4ed8 100%)",
        boxShadow:
          "inset 0 1px 0 rgba(255, 255, 255, 0.22), inset 0 0 0 1px rgba(255, 255, 255, 0.14), 0 1px 2px rgba(15, 23, 42, 0.16)",
      }}
      className={`inline-flex shrink-0 items-center justify-center text-white select-none ${dims.box} ${className}`}
    >
      <svg
        viewBox="0 0 20 20"
        fill="none"
        className={dims.icon}
        aria-hidden="true"
      >
        <rect
          x="2.75"
          y="4.5"
          width="14.5"
          height="11"
          rx="2.6"
          fill="rgba(255, 255, 255, 0.14)"
          stroke="#ffffff"
          strokeWidth="1.75"
          strokeLinejoin="round"
        />
        <path
          d="M3.65 6.15L10 10.9L16.35 6.15"
          stroke="#ffffff"
          strokeWidth="1.75"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
    </span>
  );
}
