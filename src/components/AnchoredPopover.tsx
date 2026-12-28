"use client";

import { useEffect, useLayoutEffect, useRef, type ReactNode, type RefObject } from "react";
import { createPortal } from "react-dom";

export interface AnchoredPopoverProps {
  open: boolean;
  triggerRef: RefObject<HTMLElement | null>;
  onClose: () => void;
  role: "menu" | "dialog";
  ariaLabel: string;
  widthClassName?: string;
  zIndexClassName?: string;
  anchorPoint?: { x: number; y: number } | null;
  children: ReactNode;
}

/**
 * Viewport-aware Portal popover mounted to document.body at z-40 (above Topbar &
 * MobileBottomBar z-30, below modals/drawers z-50).
 *
 * Uses an opaque high-contrast solid surface (--md-surface + --md-border +
 * --md-shadow-popover) to prevent glass-on-glass backdrop-filter nesting,
 * escapes ancestor overflow-hidden clipping, listens to pointerdown for both
 * mouse and iOS touch outside clicks, and restores focus to the trigger on Escape.
 */
export function AnchoredPopover({
  open,
  triggerRef,
  onClose,
  role,
  ariaLabel,
  widthClassName = "w-60",
  zIndexClassName,
  anchorPoint = null,
  children,
}: AnchoredPopoverProps) {
  const popoverRef = useRef<HTMLDivElement>(null);

  useLayoutEffect(() => {
    if (!open) return;

    const updatePosition = () => {
      const trigger = triggerRef.current;
      const panel = popoverRef.current;
      if (!panel || (!trigger && !anchorPoint)) return;

      const rect = trigger?.getBoundingClientRect();
      const margin = 12;
      const gap = anchorPoint ? 2 : 6;
      const viewportW = window.innerWidth;
      const viewportH = window.innerHeight;
      const panelW = Math.min(panel.offsetWidth || 256, viewportW - margin * 2);

      if (anchorPoint) {
        const left = Math.max(
          margin,
          Math.min(Math.round(anchorPoint.x), viewportW - panelW - margin)
        );
        panel.style.left = `${left}px`;
        panel.style.right = "";
      } else if (rect) {
        const clampedRightEdge = Math.max(rect.right, panelW + margin);
        const right = Math.max(margin, Math.round(viewportW - clampedRightEdge));
        panel.style.right = `${right}px`;
        panel.style.left = "";
      }

      const anchorTop = anchorPoint ? anchorPoint.y : (rect?.top ?? margin);
      const anchorBottom = anchorPoint ? anchorPoint.y : (rect?.bottom ?? margin);
      const availableBelow = viewportH - (anchorBottom + gap) - margin;
      const availableAbove = anchorTop - gap - margin;
      const maxCap = Math.round(viewportH * 0.72);

      if (availableBelow >= 180 || availableBelow >= availableAbove) {
        const top = Math.max(margin, Math.round(anchorBottom + gap));
        panel.style.top = `${top}px`;
        panel.style.bottom = "";
        panel.style.maxHeight = `${Math.max(120, Math.min(availableBelow, maxCap))}px`;
      } else {
        const bottom = Math.max(margin, Math.round(viewportH - anchorTop + gap));
        panel.style.top = "";
        panel.style.bottom = `${bottom}px`;
        panel.style.maxHeight = `${Math.max(120, Math.min(availableAbove, maxCap))}px`;
      }
    };

    updatePosition();
    window.addEventListener("resize", updatePosition, { passive: true });
    window.addEventListener("scroll", updatePosition, { capture: true, passive: true });
    return () => {
      window.removeEventListener("resize", updatePosition);
      window.removeEventListener("scroll", updatePosition, { capture: true });
    };
  }, [anchorPoint, open, triggerRef]);

  useEffect(() => {
    if (!open) return;

    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Node | null;
      if (!target) return;
      if (popoverRef.current?.contains(target) || triggerRef.current?.contains(target)) {
        return;
      }
      onClose();
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.isComposing || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "Escape") {
        e.preventDefault();
        e.stopPropagation();
        onClose();
        triggerRef.current?.focus();
      }
    };

    document.addEventListener("pointerdown", onPointerDown);
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      document.removeEventListener("pointerdown", onPointerDown);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, [open, onClose, triggerRef]);

  if (!open || typeof document === "undefined") {
    return null;
  }

  return createPortal(
    <div
      ref={popoverRef}
      role={role}
      aria-label={ariaLabel}
      style={{
        boxShadow: "var(--md-shadow-popover)",
        maxWidth: "calc(100vw - 1.5rem)",
      }}
      className={`${zIndexClassName ? `fixed ${zIndexClassName}` : "fixed z-40"} ${widthClassName} overflow-y-auto rounded-[14px] border border-[var(--md-border)] bg-[var(--md-surface)] p-1.5`}
    >
      {children}
    </div>,
    document.body
  );
}
