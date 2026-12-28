/**
 * Pure CSS GPU-composited ambient diffuse backdrop for Plan 1 (Liquid Glass Islands).
 * - Zero JS animation or runtime layout cost (uses CSS custom properties per theme)
 * - Automatically hidden via CSS in `data-glass="solid"` and `prefers-reduced-transparency: reduce`
 * - Strictly decorative (`aria-hidden="true"`, `pointer-events-none`)
 */
export function AmbientBackdrop({ className = "" }: { className?: string }) {
  return (
    <div
      aria-hidden="true"
      data-ambient-backdrop="true"
      className={`md-ambient-backdrop pointer-events-none select-none ${className}`.trim()}
    >
      <div className="md-ambient-orb md-ambient-orb-1" />
      <div className="md-ambient-orb md-ambient-orb-2" />
      <div className="md-ambient-orb md-ambient-orb-3" />
    </div>
  );
}
