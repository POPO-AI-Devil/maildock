---
name: Maildock
description: Multi-account secure email workbench combining Apple HIG Plan 1 Liquid Glass Soft Ambient Islands with 7 curated Apple themes (5 light + 2 dark, including Classic Mono).
colors:
  canvas-light: "#ffffff"
  sidebar-light: "#f6f8fb"
  list-light: "#fcfdfe"
  grouped-light: "#f4f6fa"
  selected-light: "#ebf3ff"
  text-primary-light: "#18181b"
  text-secondary-light: "#484a54"
  text-tertiary-light: "#5e616c"
  accent-light: "#0062cc"
  primary-light: "#006be0"
  danger-fill-light: "#d92d20"
  ok-text-light: "#046c4e"
  warn-text-light: "#8a4600"
  brand-squircle-start: "#2563eb"
  brand-squircle-end: "#1d4ed8"
  canvas-dark: "#111317"
  sidebar-dark: "#15181e"
  list-dark: "#13161c"
  surface-dark: "#181c24"
  grouped-dark: "#0e1014"
  selected-dark: "#192945"
  text-primary-dark: "#f1f5f9"
  text-secondary-dark: "#b7c2d4"
  text-tertiary-dark: "#96a5ba"
  accent-dark: "#52a9ff"
  primary-dark: "#0974df"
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
  island: "18px"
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
    backgroundColor: "{colors.primary-light}"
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

**Creative North Star: "Crystal & Liquid Glass 2.0 Soft Ambient Islands" (v2.3.0)**

Maildock is an **Operate-mode** multi-pane security-first email workbench for managing multiple mailboxes (163, Gmail, QQ, iCloud, Outlook, corporate IMAP/SMTP) in a single distraction-free interface. Familiarity, legibility, and zero-mistake ergonomics take priority over decorative novelty: the chrome floats gently over a scheme-adaptive ambient backdrop so senders, subjects, account badges, and message bodies command immediate attention.

Visual identity is anchored by three deliberate constants that survive every theme switch: the fixed Apple-blue Squircle brand mark (`BrandLogo.tsx` and `icon.svg`), **7 curated Apple-style themes (5 featured light + 2 classic dark, including Classic Mono)** with zero-FOUC early boot and seamless legacy migration, and 7 anti-collision account badge palettes that prevent replying from the wrong mailbox.

**Key Characteristics:**
- **Operate-Mode Precision**: High-signal three-pane desktop split view (`Sidebar` + `MessageListPane` + `MessageReaderPane`) with crisp keyboard navigation, tabular counts, and instant state feedback.
- **4-Tier Glass Material System + 4 Adaptive Ambient Backdrops**: Users switch effortlessly between `liquid` (Liquid 2.0 default with layered translucency & 4-edge specular rim), `crystal` (ultra-clear refraction with dual crystal highlight & aurora ribbon), `mica` (Mica 2.0 frosted diffusion), and `solid` (pure opaque surfaces), paired with 4 high-key light / dark-adaptive backdrops (`aurora`, `sky`, `prism`, `nebula`), with automatic solid degradation under `prefers-reduced-transparency: reduce`.
- **WCAG >= 4.5:1 Across Every Theme, Material & Backdrop**: All 7 Apple themes use tiered Apple Vibrant Ink calibration (`mica` / `liquid` / `crystal`) in translucent modes and are CI-guarded across solid surfaces and worst-case ribbon + dual-orb + `saturate`/`brightness` + sheen hotspots across `liquid`, `crystal`, and `mica` × all 4 backdrops so text, accents, destructive fills, and provider badges never drop below `4.5:1` (and star icons never drop below `3.0:1`).
- **4-Layer GPU Cap & Zero Glass-on-Glass**: Desktop persists at most 4 `backdrop-filter` islands (Top Bar, Sidebar, Message List, Message Reader shell); interior controls use translucent `rgba()` variables without nested blur, and all popovers/modals/toasts use crisp opaque surfaces.
- **Touch, Pointer, and Keyboard Parity**: No core action hides exclusively behind `:hover`; every interactive control meets platform hit-target minimums and displays a clear `:focus-visible` ring.

## Colors

Maildock ships **7 curated Apple-style semantic themes** (**5 featured light + 2 classic dark**) synchronized 1:1 between `src/lib/themes.ts`, `src/app/globals.css`, and the sandboxed email iframe in `src/lib/security/email-sanitizer.ts`.

### Theme Roster (WCAG 2.1 >= 4.5:1 Calibrated · Solid + Mica + Liquid + Crystal)

| Theme ID | Display Name (ZH / EN) | Scheme | Canvas (`--md-bg`) | Accent / Selected Bar (Solid / Liquid / Crystal) | Primary Fill / Text | Danger Fill (`#fff` text) |
| --- | --- | --- | --- | --- | --- | --- |
| `mono-light` | 经典黑白 / Classic Mono | Light | `#ffffff` | `#18181b` / `#18181b` / `#18181b` | `#18181b` / `#ffffff` | `#d92d20` |
| `paper-light` *(default)* | 晴空浅白 / Apple Cloud | Light | `#ffffff` | `#0062cc` / `#0062cc` / `#005cc5` | `#006be0` / `#ffffff` | `#d92d20` |
| `rose-pine-dawn` | 暖纸柔光 / Apple Warm Paper | Light | `#fffaf3` | `#9c3f5a` / `#78243e` / `#78243e` | `#9c3f5a` / `#fffaf3` | `#c8324a` |
| `arc-frost` | 冰川晨雾 / Apple Glacier | Light | `#ffffff` | `#2864a8` / `#2864a8` / `#2660a2` | `#2561a3` / `#ffffff` | `#c93640` |
| `apple-mint` | 青提薄荷 / Apple Mint Mist | Light | `#ffffff` | `#0a765b` / `#097358` / `#076e54` | `#0a785c` / `#ffffff` | `#cc2f3b` |
| `graphite-dark` | 石墨深空 / Apple Space Gray | Dark | `#111317` | `#52a9ff` / `#9ed4ff` / `#9ed4ff` | `#0974df` / `#ffffff` | `#d83b31` |
| `tokyo-night` | 午夜靛蓝 / Apple Midnight | Dark | `#161824` | `#7aa2f7` / `#b0ceff` / `#b0ceff` | `#7aa2f7` / `#11131e` | `#d63b52` |

### Classic Mono (`mono-light`) Zero-Cast Silver Mist Specification
- **Strict Achromatic Formula (`R === G === B`)**: All ambient canvas stops (`#e5e5e5 → #f7f7f7 → #e2e2e2`), radial orbs (`rgba(196,196,196,0.56)`, `rgba(218,218,218,0.52)`, `rgba(178,178,178,0.48)`), and aurora ribbon stops (`rgba(186,186,186,0.28)` → `rgba(216,216,216,0.24)`) enforce `R === G === B` so W3C `backdrop-filter: saturate(200%–220%)` produces zero blue or yellow color cast.
- **Graphite Charcoal Accent & Gallery Anti-Collision Badges**: Core accents and primary buttons use `#18181b` (`17.72:1` on `#ffffff`, `>= 12.60:1` across all 4 translucent backdrops), stars retain warm amber (`#b45309` / `#a14b06` / `#9a4706`), and all 7 multi-account anti-collision badges use low-saturation high-contrast gallery tints (`>= 4.83:1`).

### Zero-Breakage Legacy Theme Migration
Stored user preferences and `/api/messages/[id]/body?theme=...` queries strictly allowlist and transparently migrate removed legacy theme IDs with zero prototype pollution:
- `"light"` → `"paper-light"`
- `"dark"` → `"graphite-dark"`
- `"catppuccin-latte"` → `"apple-mint"`
- `"catppuccin-mocha"` → `"tokyo-night"`
- `"everforest-dark"` → `"graphite-dark"`

### Brand Anchor & Semantic Roles
- **Fixed Brand Anchor** (`BrandLogo.tsx`, linear gradient `#2563eb` to `#1d4ed8`): Intentionally theme-independent so Maildock retains instant recognition in light, warm, glacial, mint, and dark palettes.
- **Text Hierarchy** (`--md-text`, `--md-text-2`, `--md-text-3`): Every readable text level achieves `>= 4.5:1` on all solid surfaces (`--md-bg`, `--md-list`, `--md-sidebar`, `--md-surface`, `--md-surface-2`, `--md-hover`, `--md-selected`, `--md-grouped`, `--md-elevated`) AND on all composited Liquid Glass / Mica surfaces over both the lightest and darkest ambient canvas bounds.
- **Destructive Solid Fill** (`--md-danger-fill`, aliased by `--md-danger-solid`): Always guarantees `>= 4.5:1` behind `#ffffff` white text.
- **Anti-Collision Account Badges** (`emerald`, `coral`, `sky`, `amber`, `violet`, `cyan`, `slate`): Distinct per-theme tinted pills where every foreground/background pair passes `>= 4.5:1`, synchronized with `src/lib/presets.ts`.

### Named Rules
**The Universal 4.5:1 Floor Rule.** Every readable text token, accent link, selection bar, alert label, destructive button fill, and provider badge in all 7 themes must pass WCAG 2.1 `>= 4.5:1` across solid, Mica, Liquid Glass, and Crystal surfaces as verified automatically by `tests/unit/theme-contrast.test.ts`.

**The Fixed Squircle Rule.** Never bind `BrandLogo` or `icon.svg` to `--md-primary` or `--md-accent`; brand chrome stays Apple blue across all themes.

## Typography

**System Font Stack:** `-apple-system, BlinkMacSystemFont, "SF Pro Text", "SF Pro Display", "PingFang SC", "Hiragino Sans GB", "Helvetica Neue", sans-serif` with `ui-monospace, "SF Mono", Menlo, Monaco, monospace` for message metadata, shortcuts, and technical fields.

### Fixed `rem` Scale & Density Ladder
Root `html` stays at `font-size: 100%` so browser zoom and OS Dynamic Type scale every surface without clipping. No UI copy may go below `0.6875rem` (11px).

- **Title** (`1.125rem` / 18px, weight 600, tracking `-0.018em`): Message subject headline in reader pane and login title.
- **Headline** (`0.9375rem` / 15px, weight 600, tracking `-0.018em`): Modal titles, app header brand label.
- **Body** (`0.875rem` / 14px, weight 400, line-height `1.65`): Sandboxed email body and relaxed density base.
- **Footnote / Base UI** (`0.8125rem` / 13px, comfortable default): List senders, sidebar navigation, form inputs, settings rows.
- **Caption 1** (`0.75rem` / 12px): Secondary descriptions, toolbar labels, grouped section headers.
- **Caption 2** (`0.6875rem` / 11px floor): Timestamps, badges, thread counts, mobile tab labels.
- **Tabular Numerals** (`.tabular-nums`): Required for unread counts, timestamps, storage quotas, and percentages.

## Layout

- **Desktop (`>= 1024px`)**: Three-pane workbench inside `.md-ambient-shell` — Top Bar (`.md-island-bar`, `min-height: 52px`) + Left Liquid Glass Sidebar (`.md-island-sidebar`, `212px`) + Middle Message List (`.md-island-list`, `344px`) + Flexible Message Reader (`.md-island-reader`).
- **Tablet (`768px – 1023px`)**: Two-pane workbench (`300px` list + flexible reader) with slide-out `MobileDrawer` (`288px`).
- **Mobile (`< 768px`)**: Single-pane list/reader switcher with floating iOS 26 capsule bottom tab bar (`width: min(92vw, 360px)`, centered `left: 50%; transform: translateX(-50%)`, floating `calc(env(safe-area-inset-bottom) + 8px)` above the home indicator).
- **Settings Center**: Fixed `740px × 580px` (`max-w-[94vw] max-h-[86vh]`) two-column shell (`192px` left rail + independent scrollable right grouped pane).
- **Touch & Pointer Hit Regions**:
  - **Mobile / Touch**: Minimum `44px × 44px` (`min-h-[44px] min-w-[44px]`), using `.md-hit-target` (`::before` inset expansion) for compact inline controls.
  - **Desktop / Pointer**: Minimum `28px × 28px` (`min-h-[28px] min-w-[28px]`) for icon buttons and toolbar actions.

## Elevation & Depth

### v2.3.0 4-Tier Glass Material System (`data-glass`) & 4 Adaptive Ambient Backdrops (`data-backdrop`)
Persisted in `localStorage` under `maildock.glass` / `maildock.backdrop` (and synced to `/api/settings/preferences` outside Demo mode) and initialized synchronously in `THEME_EARLY_INIT_SCRIPT` before hydration to prevent first-paint flicker:

1. **`data-glass="liquid"` (Default · Liquid 2.0)**:
   - **Layered Translucency Gradient**: Top Bar `46% / 48%`, Sidebar `50% / 52%`, Message List `62% / 64%`, Message Reader Shell `80% / 82%` (light / dark), paired with 4-edge Specular Rim (`--md-glass-specular`), top glossy Sheen (`--md-glass-sheen`), and scheme-calibrated `backdrop-filter` (`blur(24–26px) saturate(195–200%) brightness(1.04–1.05)` light / `saturate(170–175%) brightness(0.92–0.94)` dark).
   - **Tiered Vibrant Ink Calibration**: Translucent modes calibrate text, secondary, tertiary, accent, and star tokens per theme across `mica` / `liquid` / `crystal` tiers (paired with high-key luminous light backdrops) to preserve bright, airy hues in `mica` and default `liquid` while guaranteeing WCAG `>= 4.5:1` (and `>= 3.0:1` for star icons) over worst-case ribbon + dual-orb + filter + sheen hotspots.
   - **Glass-Aware Interior Controls**: Search input (`--md-glass-input`), selected states (`--md-glass-selected`), hover states (`--md-glass-hover`), and quick-reply footer (`--md-reader-footer-bg`) use pure `rgba()` translucency with **zero nested `backdrop-filter`**.
2. **`data-glass="crystal"` (Crystal Clear · Ultra-Translucent)**:
   - **Ultra-Clear Gradient**: Top Bar `32% / 38%`, Sidebar `36% / 42%`, Message List `50% / 54%`, Message Reader Shell `72% / 74%` (light / dark), paired with dual-ring crystal refraction highlight, enhanced `.md-ambient-ribbon`, and scheme-calibrated `backdrop-filter` (`blur(20–22px) saturate(215–220%) brightness(1.06–1.08)` light / `saturate(175–180%) brightness(0.84–0.88)` dark to prevent dark-orb blowout).
3. **`data-glass="mica"` (Mica 2.0 · Soft Frosted)**:
   - **Calibrated Diffusion**: Top Bar `68% / 70%`, Sidebar `72% / 74%`, List `78% / 80%`, Reader Shell `88% / 90%`, `blur(26–34px) saturate(145%–165%)`, softer orb opacity (`× 0.72`, `blur(64px)`) for calm immersion without flat opacity.
4. **`data-glass="solid"` (Pure Solid)**:
   - Completely hides `.md-ambient-backdrop`, resets `.md-ambient-shell` to `var(--md-bg)`, strips all `backdrop-filter` / sheen, restores solid base ink tokens and solid interior control variables (`--md-surface`, `--md-sidebar`, `--md-list`, `--md-selected`, `--md-hover`).

### 4 Scheme-Adaptive Ambient Backdrops (`data-backdrop`)
- **`aurora` *(default)***: Uses each of the 7 Apple themes' native diffuse aurora orbs and ribbon (high-key luminous mist in light themes, strictly achromatic silver mist in `mono-light`, deep high-energy aurora in dark themes).
- **`sky`**: Morning Sky (sky blue + warm peach sunrise in light; twilight indigo + horizon glow in dark).
- **`prism`**: Liquid Prism (cyan/violet/rose prism glow in light; deep marine cyan + aurora magenta in dark).
- **`nebula`**: Deep Nebula (violet starlight mist in light; cosmic indigo-cyan nebula in dark).

### Dual-Layer Reading Architecture & Strict 4-Layer GPU Compositing Cap
- **Translucent Shell + Opaque Eye-Care Paper Card**: `.md-island-reader` participates in the glass hierarchy while the sandboxed HTML `iframe` (`MessageReaderPane.tsx`) remains 100% opaque `var(--md-surface)` with `12px` radius and `--md-sheet-shadow` for maximum real-world email legibility.
- **Strict 4-Layer Desktop `backdrop-filter` Cap**: Only the 4 persistent workspace islands (`.md-island-bar`, `.md-island-sidebar`, `.md-island-list`, `.md-island-reader`) carry `backdrop-filter` on desktop. Static `.md-ambient-backdrop` uses `contain: strict` and removes `will-change: transform` from `.md-ambient-orb` (`blur(48–64px)`, zero per-frame JS/CSS animation). On mobile (`< 768px`), `.md-ambient-ribbon` is hidden and list/reader blur drops to `14px`.
- **Zero Glass-on-Glass Overlays**: `AnchoredPopover`, `SettingsModal`, `ComposeModal`, `AccountWizardModal`, `ThemePicker`, `ShortcutsModal`, `AttachmentPreviewModal`, `RecipientChipInput`, and `UndoSendToast` all render on opaque `--md-surface` / `--md-elevated` surfaces with `--md-shadow-popover` / `--md-shadow-modal`.

### Accessibility Media Query Fallbacks & Motion
- `@media (prefers-reduced-transparency: reduce)`: Automatically hides `.md-ambient-backdrop`, sets `.md-ambient-shell` to solid `var(--md-bg)`, strips all `backdrop-filter` and sheen, restores all 7 themes' solid ink tokens, and maps interior control tokens back to solid fills.
- `@media (prefers-contrast: more)`: Forces all translucent panel alphas to `>= 0.92` across light/dark `liquid`/`crystal`/`mica` and strengthens `--md-border`, `--md-border-soft`, `--md-separator`, and `--md-glass-border` (`0.50` solid line).
- `@media (prefers-reduced-motion: reduce)`: Collapses all animation and transition durations to `0.01ms` and disables smooth scroll.
- **Motion Grammar**: Unified Apple damping curve `--md-ease-apple: cubic-bezier(0.32, 0.72, 0, 1)` at `0.18s–0.28s`.

## Shapes

Concentric corner geometry follows `R_outer = R_inner + padding`:
- **Floating Mobile Capsule Tab Bar**: `28px` outer radius (`--md-radius-pill`) with `4px` padding and `22px` inner tab pills.
- **Modal & Popover Shells**: `22px` outer radius (`--md-radius-lg`).
- **Floating Workspace Islands**: `16px` top bar (`.md-island-bar`) and `18px` pane islands (`.md-island-sidebar`, `.md-island-list`, `.md-island-reader`).
- **Grouped Inset List Cards**: `14px` radius (`--md-radius-md`).
- **Inner Controls, Inputs & Theme Tiles**: `10px` radius (`--md-radius-sm`).
- **BrandLogo Squircle**: Fixed geometric `8px / 9px / 11px` box with concentric inner envelope stroke.

## Components

- **Ambient Backdrop (`AmbientBackdrop.tsx`)**: Zero-JS GPU-composited (`contain: strict`, no `will-change: transform`) diffuse canvas + aurora ribbon + 3 orbs driven purely by per-theme & per-backdrop CSS custom properties; auto-hidden in `solid` mode and `prefers-reduced-transparency`.
- **Glass Style & Backdrop Picker (`GlassStylePicker.tsx`)**: Bilingual 4-tier visual card `radiogroup` (`Liquid Glass` / `Crystal Clear` / `Frosted Mica` / `Pure Solid`) in a 2×2 grid plus a 4-option `AmbientBackdropPicker` (`Soft Aurora` / `Morning Sky` / `Liquid Prism` / `Deep Nebula`) with live CSS-token previews, roving `tabIndex` keyboard navigation, `aria-disabled` focus preservation, and `44px` touch targets inside `SettingsModal`.
- **Theme Picker (`ThemePicker.tsx`)**: Grouped `Featured Light (5)` + `Classic Dark (2)` high-contrast opaque popover (`--md-surface` + `--md-shadow-popover`, zero glass-on-glass) with ambient gradient preview strips, surface/accent chips, keyboard navigation, and `44px` mobile touch targets.
- **Settings Appearance Theme Grid (`SettingsModal.tsx`)**: Renders the 5 light themes as a symmetric `1 featured full-width card (Classic Mono, sm:col-span-2) + 2×2 grid` and the 2 dark themes as a 2-column row inside the fixed `740×580px` modal.
- **Apple Grouped Inset List (`.md-inset-group`, `.md-inset-row`, `.md-inset-section-title`)**: Used across `SettingsModal` tabs on `--md-grouped`.
- **Apple Pill Switch (`.md-switch`)**: Unified `44px × 26px` rounded pill toggle with `::before` touch target expansion.
- **Mobile Floating Capsule Tab Bar (`MobileBottomBar.tsx`)**: Centered `min(92vw, 360px)` `28px`-radius Liquid Glass capsule with `44×44px` minimum targets.

## Do's and Don'ts

### Do:
- **Do** preserve all 7 Apple themes (5 light + 2 dark, including `mono-light`), strict allowlist legacy migration (`light`, `dark`, `catppuccin-latte`, `catppuccin-mocha`, `everforest-dark`), and zero-FOUC `THEME_EARLY_INIT_SCRIPT` (including `data-glass` and `data-backdrop`) in `src/app/layout.tsx`.
- **Do** keep all Tailwind v4 custom rules strictly inside `@layer base` or `@layer components` so utility classes are never overridden by unlayered styles.
- **Do** keep `BrandLogo` fixed Apple blue (`#2563eb` → `#1d4ed8`) independent of theme tokens.
- **Do** run `tests/unit/theme-contrast.test.ts` and `tests/unit/v22-themes-glass.test.ts` whenever adjusting any color or glass opacity token.
- **Do** use `rem` units (`>= 0.6875rem`) for all typography and `.md-hit-target` or `min-h-[44px]` for mobile touch controls.
- **Do** guard every keyboard handler with `e.isComposing` and keep all CSP / iframe `sandbox` / CSRF / SSRF protections intact.

### Don't:
- **Don't** stack extra `backdrop-blur` on modal scrims behind glass shells or place raw JS animations inside `AmbientBackdrop.tsx`.
- **Don't** render visible `<kbd>` shortcut badges inside buttons, pickers, or menus (only `ShortcutsModal.tsx` renders keyboard shortcut tables).
- **Don't** hide interactive controls exclusively behind `:hover` without `:focus-within`, selected-state, and `@media (hover: none)` visibility.
- **Don't** place white text over `--md-accent` in dark themes; use `--md-primary` / `--md-primary-fg` or `--md-danger-fill` for guaranteed `>= 4.5:1` contrast.
- **Don't** introduce font sizes smaller than `0.6875rem` (11px) or hardcode non-scaling `px` font sizes for new UI copy.
