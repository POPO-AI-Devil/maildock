---
name: Maildock
description: Multi-account secure email workbench combining Apple HIG Liquid Glass clarity with Impeccable Operate-mode restraint.
colors:
  canvas-light: "#ffffff"
  sidebar-light: "#f5f5f7"
  list-light: "#fbfbfd"
  grouped-light: "#f2f2f7"
  selected-light: "#eaf2ff"
  text-primary-light: "#18181b"
  text-secondary-light: "#4a4a52"
  text-tertiary-light: "#63636c"
  accent-light: "#0062ce"
  danger-fill-light: "#de332a"
  ok-text-light: "#046c4e"
  warn-text-light: "#8a4600"
  brand-squircle-start: "#2563eb"
  brand-squircle-end: "#1d4ed8"
  canvas-dark: "#111317"
  sidebar-dark: "#15181e"
  list-dark: "#13161b"
  surface-dark: "#181c24"
  grouped-dark: "#0e1014"
  selected-dark: "#192844"
  text-primary-dark: "#f1f5f9"
  text-secondary-dark: "#b4bfd1"
  text-tertiary-dark: "#94a3b8"
  accent-dark: "#60a5fa"
  danger-fill-dark: "#d83b31"
  ok-text-dark: "#6ee7b7"
  warn-text-dark: "#fcd34d"
typography:
  title:
    fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "PingFang SC", "Hiragino Sans GB", "Helvetica Neue", sans-serif'
    fontSize: "1.125rem"
    fontWeight: 600
    lineHeight: 1.35
    letterSpacing: "-0.018em"
  headline:
    fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "PingFang SC", "Hiragino Sans GB", "Helvetica Neue", sans-serif'
    fontSize: "0.9375rem"
    fontWeight: 600
    lineHeight: 1.35
    letterSpacing: "-0.018em"
  body:
    fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "PingFang SC", "Hiragino Sans GB", "Helvetica Neue", sans-serif'
    fontSize: "0.875rem"
    fontWeight: 400
    lineHeight: 1.55
    letterSpacing: "0em"
  footnote:
    fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "PingFang SC", "Hiragino Sans GB", "Helvetica Neue", sans-serif'
    fontSize: "0.8125rem"
    fontWeight: 400
    lineHeight: 1.45
    letterSpacing: "0em"
  caption-1:
    fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "PingFang SC", "Hiragino Sans GB", "Helvetica Neue", sans-serif'
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.35
    letterSpacing: "0em"
  caption-2:
    fontFamily: '-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "PingFang SC", "Hiragino Sans GB", "Helvetica Neue", sans-serif'
    fontSize: "0.6875rem"
    fontWeight: 500
    lineHeight: 1.3
    letterSpacing: "0.01em"
  mono:
    fontFamily: 'ui-monospace, "SF Mono", Menlo, Monaco, monospace'
    fontSize: "0.75rem"
    fontWeight: 500
    lineHeight: 1.4
    letterSpacing: "0em"
rounded:
  control: "10px"
  card: "14px"
  modal: "22px"
  floating-pill: "28px"
  full: "9999px"
spacing:
  xs: "4px"
  sm: "8px"
  md: "12px"
  lg: "16px"
  xl: "20px"
  2xl: "24px"
components:
  button-primary:
    backgroundColor: "{colors.text-primary-light}"
    textColor: "{colors.canvas-light}"
    rounded: "{rounded.control}"
    padding: "6px 14px"
  button-destructive:
    backgroundColor: "{colors.danger-fill-light}"
    textColor: "{colors.canvas-light}"
    rounded: "{rounded.control}"
    padding: "6px 14px"
  inset-group:
    backgroundColor: "{colors.canvas-light}"
    textColor: "{colors.text-primary-light}"
    rounded: "{rounded.card}"
    padding: "10px 14px"
  floating-tab-bar:
    backgroundColor: "{colors.canvas-light}"
    textColor: "{colors.text-secondary-light}"
    rounded: "{rounded.floating-pill}"
    padding: "4px"
---

# Design System: Maildock

## Overview

**Creative North Star: "The Calm Glass Instrument"**

Maildock is an **Operate-mode** multi-pane security-first email workbench for managing multiple mailboxes (163, Gmail, QQ, iCloud, Outlook, corporate IMAP/SMTP) in a single distraction-free interface. Familiarity, legibility, and zero-mistake ergonomics take priority over decorative novelty: the chrome steps back so senders, subjects, account badges, and message bodies command immediate attention.

Visual identity is anchored by three deliberate constants that survive every theme switch: the fixed Apple-blue Squircle brand mark (`BrandLogo.tsx` and `icon.svg`), eight curated eye-friendly light and dark themes with zero-FOUC early boot, and seven anti-collision account badge palettes that prevent replying from the wrong mailbox.

**Key Characteristics:**
- **Operate-Mode Precision**: High-signal three-pane desktop split view (`Sidebar` + `MessageListPane` + `MessageReaderPane`) with crisp keyboard navigation, tabular counts, and instant state feedback.
- **Two-Layer Material Honesty**: Regular Liquid Glass belongs exclusively on floating navigation and overlay surfaces; reading, listing, and composing always sit on opaque semantic surfaces.
- **WCAG >= 4.5:1 Across Every Theme**: All eight themes are mathematically calibrated and CI-guarded so muted metadata, accents, destructive fills, and provider badges never drop below `4.5:1`.
- **Touch, Pointer, and Keyboard Parity**: No core action hides exclusively behind `:hover`; every interactive control meets platform hit-target minimums and displays a clear `:focus-visible` ring.

## Colors

Maildock ships **8 curated semantic themes** (4 light + 4 dark) synchronized 1:1 between `src/lib/themes.ts`, `src/app/globals.css`, and the sandboxed email iframe in `src/lib/security/email-sanitizer.ts`.

### Theme Roster (WCAG 2.1 >= 4.5:1 Calibrated)

| Theme ID | Scheme | Canvas (`--md-bg`) | Accent / Selected Bar | Primary Fill / Text | Danger Fill (`#fff` text) |
| --- | --- | --- | --- | --- | --- |
| `paper-light` | Light | `#ffffff` | `#0062ce` | `#18181b` / `#ffffff` | `#de332a` |
| `rose-pine-dawn` | Light | `#fffaf3` | `#9e445e` | `#9e445e` / `#fffaf3` | `#c8324a` |
| `catppuccin-latte` | Light | `#f8f9fc` | `#3755fc` | `#3755fc` / `#ffffff` | `#cf263e` |
| `arc-frost` | Light | `#ffffff` | `#3e5f87` | `#2e3440` / `#ffffff` | `#c93640` |
| `graphite-dark` | Dark | `#111317` | `#60a5fa` | `#f8fafc` / `#0f172a` | `#d83b31` |
| `catppuccin-mocha` | Dark | `#1e1e2e` | `#cba6f7` | `#cba6f7` / `#11111b` | `#d23850` |
| `tokyo-night` | Dark | `#1a1b26` | `#7aa2f7` | `#7aa2f7` / `#15161e` | `#d63b52` |
| `everforest-dark` | Dark | `#272e33` | `#a7c080` | `#a7c080` / `#232a2e` | `#c84649` |

### Brand Anchor & Semantic Roles
- **Fixed Brand Anchor** (`BrandLogo.tsx`, linear gradient `#2563eb` to `#1d4ed8`): Intentionally theme-independent so Maildock retains instant recognition in light, warm, pastel, and dark palettes.
- **Text Hierarchy** (`--md-text`, `--md-text-2`, `--md-text-3`): Every readable text level achieves `>= 4.5:1` on `--md-bg`, `--md-list`, `--md-sidebar`, `--md-surface`, `--md-surface-2`, `--md-selected`, `--md-grouped`, and `--md-elevated`. Strictly non-text decorative chrome uses `--md-text-4` or `--md-separator`.
- **Destructive Solid Fill** (`--md-danger-fill`, aliased by `--md-danger-solid`): Always guarantees `>= 4.5:1` behind `#ffffff` white text (used for destructive confirmations, error toasts, and mobile unread badges).
- **Anti-Collision Account Badges** (`emerald`, `coral`, `sky`, `amber`, `violet`, `cyan`, `slate`): Distinct per-theme tinted pills where every foreground/background pair passes `>= 4.5:1`, synchronized with `src/lib/presets.ts`.

### Named Rules
**The Universal 4.5:1 Floor Rule.** Every readable text token, accent link, selection bar, alert label, destructive button fill, and provider badge in all 8 themes must pass WCAG 2.1 `>= 4.5:1` as verified automatically by `tests/unit/theme-contrast.test.ts`.

**The Fixed Squircle Rule.** Never bind `BrandLogo` or `icon.svg` to `--md-primary` or `--md-accent`; brand chrome stays Apple blue across all themes.

## Typography

**System Font Stack:** `-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "PingFang SC", "Hiragino Sans GB", "Helvetica Neue", sans-serif` with `ui-monospace, "SF Mono", Menlo, Monaco, monospace` for message metadata, shortcuts, and technical fields. Using the native system font stack is an explicit Operate-mode choice for CJK + Latin crispness and zero webfont latency.

### Fixed `rem` Scale & Density Ladder
Root `html` stays at `font-size: 100%` so browser zoom and OS Dynamic Type scale every surface without clipping. No UI copy may go below `0.6875rem` (11px).

- **Title** (`1.125rem` / 18px, weight 600, tracking `-0.018em`): Message subject headline in reader pane and login title.
- **Headline** (`0.9375rem` / 15px, weight 600, tracking `-0.018em`): Modal titles, app header brand label.
- **Body** (`0.875rem` / 14px, weight 400, line-height `1.65`): Sandboxed email body and relaxed density base.
- **Footnote / Base UI** (`0.8125rem` / 13px, comfortable default): List senders, sidebar navigation, form inputs, settings rows.
- **Caption 1** (`0.75rem` / 12px): Secondary descriptions, toolbar labels, grouped section headers.
- **Caption 2** (`0.6875rem` / 11px floor): Timestamps, badges, thread counts, keyboard hints (`<kbd>`), mobile tab labels.
- **Tabular Numerals** (`.tabular-nums`): Required for unread counts, timestamps, storage quotas, and percentages so numbers align cleanly without jitter.

Density presets (`compact` / `comfortable` / `relaxed`) adjust `--md-font-size-base`, `--md-font-size-sm`, `--md-font-size-xs` (never below `0.6875rem`), and row padding (`--md-list-row-py`, `--md-nav-py`).

## Layout

- **Desktop (`>= 1024px`)**: Three-pane workbench — Top Bar (`min-height: 52px`) + Left Liquid Glass Sidebar (`212px`) + Middle Message List (`344px`) + Flexible Message Reader.
- **Tablet (`768px – 1023px`)**: Two-pane workbench (`300px` list + flexible reader) with slide-out `MobileDrawer` (`288px`).
- **Mobile (`< 768px`)**: Single-pane list/reader switcher with floating iOS 26 capsule bottom tab bar (`width: min(92vw, 360px)`, centered `left: 50%; transform: translateX(-50%)`, floating `calc(env(safe-area-inset-bottom) + 8px)` above the home indicator). Scrollable list content reserves `calc(env(safe-area-inset-bottom) + 6rem)` bottom clearance so the last message row is never obscured.
- **Settings Center**: Fixed `740px × 580px` (`max-w-[94vw] max-h-[86vh]`) two-column shell (`192px` left rail + independent scrollable right grouped pane) so switching between all 7 tabs produces zero frame jump.
- **Touch & Pointer Hit Regions**:
  - **Mobile / Touch**: Minimum `44px × 44px` (`min-h-[44px] min-w-[44px]`), using `.md-hit-target` (`::before` inset expansion) for compact inline controls such as recipient chip remove buttons and toggle switches.
  - **Desktop / Pointer**: Minimum `28px × 28px` (`min-h-[28px] min-w-[28px]`) for icon buttons and toolbar actions.

## Elevation & Depth

### Dual-Layer Liquid Glass Discipline
1. **Functional Navigation & Overlay Layer (Regular Liquid Glass)**: Top bar (`.md-glass-bar`), desktop navigation sidebar (`.md-glass-sidebar`), floating popovers and modal shells (`.md-glass-panel`), and mobile floating capsule tab bar (`.md-glass-pill`) use `backdrop-filter: blur(24px) saturate(180%)`, translucent `--md-glass-bg` / `--md-glass-surface`, a `0.5px` `--md-glass-border`, and an `inset 0 1px 0 var(--md-glass-highlight)` top specular rim. Modal scrims use plain `bg-black/45` without extra blur to avoid stacking glass on glass.
2. **Content Layer (Strictly Opaque)**: `MessageListPane` (`--md-list`), `MessageReaderPane` (`--md-surface`), compose editor (`--md-bg`), login card (`--md-surface`), settings grouped cards (`--md-surface` on `--md-grouped`), and sandboxed email body iframes (`tokens.surface`) never apply `backdrop-filter` or translucency.

### Accessibility Media Query Fallbacks & Motion
- `@media (prefers-reduced-transparency: reduce)`: All `.md-glass-*` surfaces immediately fall back to solid opaque `--md-elevated` with `--md-border` and `backdrop-filter: none`.
- `@media (prefers-contrast: more)`: Strengthens `--md-border`, `--md-border-soft`, `--md-separator`, and `--md-glass-border` in both light and dark schemes.
- `@media (prefers-reduced-motion: reduce)`: Collapses all animation and transition durations to `0.01ms` and disables smooth scroll.
- **Motion Grammar**: Unified Apple damping curve `--md-ease-apple: cubic-bezier(0.32, 0.72, 0, 1)` at `0.18s–0.28s` for subtle surface transitions and tactile feedback.

## Shapes

Concentric corner geometry follows `R_outer = R_inner + padding`:
- **Floating Mobile Capsule Tab Bar**: `28px` outer radius (`--md-radius-pill`) with `4px` padding and `22px` inner tab pills.
- **Modal & Popover Shells**: `22px` outer radius (`--md-radius-lg`).
- **Grouped Inset List Cards**: `14px` radius (`--md-radius-md`) nested cleanly inside modal shells with `20px` padding.
- **Inner Controls, Inputs & Theme Tiles**: `10px` radius (`--md-radius-sm`).
- **BrandLogo Squircle**: Fixed geometric `8px / 9px / 11px` box with concentric inner envelope stroke.

## Components

- **Apple Grouped Inset List (`.md-inset-group`, `.md-inset-row`, `.md-inset-section-title`)**: Used across all 7 `SettingsModal` tabs on a `--md-grouped` canvas, pairing `14px` opaque `--md-surface` cards with `14px` left-indented `0.5px` `--md-separator` hairlines and `min-height: 44px` rows.
- **Apple Pill Switch (`.md-switch`)**: Unified `44px × 26px` rounded pill track (`--md-switch-on` Apple green `#34c759` / `#30d158`, `--md-switch-off` neutral track) with `22px` pure white thumb animated via `--md-ease-apple` and `::before` hit-region expansion.
- **Mobile Floating Capsule Tab Bar (`MobileBottomBar.tsx`)**: Centered `min(92vw, 360px)` `28px`-radius Regular Liquid Glass capsule with `44×44px` minimum targets, `aria-current="page"`, and `--md-danger-fill` white-on-red unread badge.
- **Message List Row (`MessageListPane.tsx`)**: Retains Maildock's signature `3px` left selection bar (`--md-selected-bar`), keyboard `role="button"` + `tabIndex={0}` + `Enter`/`Space` support, and non-hover-only checkbox/star visibility (visible on selected rows, `:focus-within`, `:hover`, and permanently visible via `@media (hover: none)`).
- **Layered Escape & Keyboard Navigation**: Global `Escape` respects `e.isComposing` and never hijacks modified system shortcuts, dismissing overlays in strict z-order: `AttachmentPreviewModal` → Popovers (`RecipientChipInput`, Snooze/Move, Schedule Picker, `ThemePicker`) → `SettingsModal` → `ShortcutsModal` → `ComposeModal` → `AccountWizardModal` → `MobileDrawer`. Both `,` and `⌘/Ctrl + ,` open Settings. Global `:focus-visible` renders a `3px solid var(--md-accent)` focus ring.

## Do's and Don'ts

### Do:
- **Do** preserve all 8 themes, legacy `"light"`/`"dark"` migration, and the minimal allowlisted zero-FOUC `THEME_EARLY_INIT_SCRIPT` in `src/app/layout.tsx`.
- **Do** keep `BrandLogo` fixed Apple blue (`#2563eb` → `#1d4ed8`) independent of theme tokens.
- **Do** keep the `3px` `--md-selected-bar` on selected email rows (explicit project exemption from generic single-side accent bar bans), calibrated to `>= 4.5:1`.
- **Do** run `tests/unit/theme-contrast.test.ts` whenever adjusting any color in `src/lib/themes.ts`, `src/app/globals.css`, or `src/lib/presets.ts`.
- **Do** use `rem` units (`>= 0.6875rem`) for all typography and `.md-hit-target` or `min-h-[44px]` for mobile touch controls.
- **Do** guard every keyboard handler with `e.isComposing` and keep all CSP / iframe `sandbox` / CSRF / SSRF protections intact.

### Don't:
- **Don't** apply Liquid Glass (`.md-glass-*` or `backdrop-filter`) to the content layer (`MessageListPane`, `MessageReaderPane`, email body iframe, compose textarea, or grouped settings cards), and never stack blur on modal backdrops behind glass shells.
- **Don't** hide interactive controls with `hidden group-hover:inline-flex` or pure `opacity-0 group-hover:opacity-100` without `:focus-within`, selected-state, and `@media (hover: none)` visibility.
- **Don't** place white text over `--md-accent` in dark themes; use `--md-primary` / `--md-primary-fg` or `--md-danger-fill` for guaranteed `>= 4.5:1` contrast.
- **Don't** alter `SettingsModal`'s fixed `740px × 580px` desktop frame or introduce layout shift when switching settings tabs.
- **Don't** introduce font sizes smaller than `0.6875rem` (11px) or hardcode non-scaling `px` font sizes for new UI copy.
