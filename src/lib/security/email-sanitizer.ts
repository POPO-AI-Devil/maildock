import sanitizeHtml from "sanitize-html";
import { THEMES, resolveStrictThemeId } from "@/lib/themes";
import { isUnsafeRemoteUrl } from "./ssrf";

export interface SanitizeEmailOptions {
  allowRemoteImages?: boolean;
  inlineCidMap?: Map<string, string>;
  messageId?: string;
}

export function buildInlineImageUrl(messageId: string, cid: string): string {
  const cleanCid = cid.replace(/^<|>$/g, "").trim();
  return `/api/messages/${encodeURIComponent(messageId)}/inline/${encodeURIComponent(cleanCid)}`;
}

export interface SanitizedEmailResult {
  html: string;
  blockedRemoteCount: number;
}

const ALLOWED_TAGS = [
  "p",
  "br",
  "div",
  "span",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
  "blockquote",
  "pre",
  "code",
  "ul",
  "ol",
  "li",
  "b",
  "strong",
  "i",
  "em",
  "u",
  "s",
  "strike",
  "sub",
  "sup",
  "hr",
  "a",
  "img",
  "table",
  "thead",
  "tbody",
  "tfoot",
  "tr",
  "th",
  "td",
  "caption",
  "colgroup",
  "col",
];

const SAFE_DATA_IMAGE_RE = /^data:image\/(png|jpeg|jpg|gif|webp);base64,[A-Za-z0-9+/=]+$/i;
const SAFE_INLINE_IMAGE_PATH_RE = /^\/api\/messages\/[A-Za-z0-9._~%-]+\/inline\/[A-Za-z0-9._~%-]+$/;
const SAFE_MESSAGE_ID_RE = /^[A-Za-z0-9_-]{1,128}$/;
const SAFE_COLOR_RE = /^(#[0-9a-f]{3,8}|rgb\(\s*\d{1,3}\s*,\s*\d{1,3}\s*,\s*\d{1,3}\s*\)|[a-z]{1,20})$/i;
const SAFE_LENGTH_RE = /^\d+(?:\.\d+)?(px|em|rem|%|pt)$/;
const SAFE_ALIGN_RE = /^(left|right|center|justify)$/i;

function sanitizeInlineStyle(rawStyle: string | undefined, onBlockedRemote: () => void): string | undefined {
  if (!rawStyle) return undefined;
  const declarations = rawStyle.split(";");
  const safeParts: string[] = [];

  for (const decl of declarations) {
    const colon = decl.indexOf(":");
    if (colon <= 0) continue;
    const prop = decl.slice(0, colon).trim().toLowerCase();
    const val = decl.slice(colon + 1).trim();
    if (!val) continue;

    // Never allow url(...), expression(...), or @import inside inline styles
    if (/url\s*\(|expression\s*\(|@import|javascript:|vbscript:/i.test(val)) {
      if (/url\s*\(/i.test(val)) {
        onBlockedRemote();
      }
      continue;
    }

    if ((prop === "color" || prop === "background-color") && SAFE_COLOR_RE.test(val)) {
      safeParts.push(`${prop}: ${val}`);
    } else if (prop === "text-align" && SAFE_ALIGN_RE.test(val)) {
      safeParts.push(`${prop}: ${val.toLowerCase()}`);
    } else if (prop === "font-weight" && /^(normal|bold|[1-9]00)$/i.test(val)) {
      safeParts.push(`${prop}: ${val}`);
    } else if (prop === "font-style" && /^(normal|italic)$/i.test(val)) {
      safeParts.push(`${prop}: ${val}`);
    } else if (prop === "text-decoration" && /^(none|underline|line-through)$/i.test(val)) {
      safeParts.push(`${prop}: ${val}`);
    } else if (
      (prop === "font-size" ||
        prop === "line-height" ||
        prop === "width" ||
        prop === "max-width" ||
        prop === "margin" ||
        prop === "margin-top" ||
        prop === "margin-bottom" ||
        prop === "margin-left" ||
        prop === "margin-right" ||
        prop === "padding" ||
        prop === "padding-top" ||
        prop === "padding-bottom" ||
        prop === "padding-left" ||
        prop === "padding-right") &&
      val.split(/\s+/).every((token) => SAFE_LENGTH_RE.test(token) || token === "auto" || token === "0")
    ) {
      safeParts.push(`${prop}: ${val}`);
    } else if (prop === "border-collapse" && /^(collapse|separate)$/i.test(val)) {
      safeParts.push(`${prop}: ${val}`);
    }
  }

  return safeParts.length > 0 ? safeParts.join("; ") : undefined;
}

function lookupInlineCidSource(
  cid: string,
  inlineCidMap: Map<string, string>,
  messageId?: string
): string | null {
  if (!cid) return null;
  const direct = inlineCidMap.get(cid);
  if (direct) return direct;

  const lower = cid.toLowerCase();
  for (const [k, v] of inlineCidMap.entries()) {
    if (k.toLowerCase() === lower) return v;
  }

  if (inlineCidMap.size === 0 && messageId && SAFE_MESSAGE_ID_RE.test(messageId)) {
    return buildInlineImageUrl(messageId, cid);
  }
  return null;
}

function isSafeInlineImageSrc(resolved: string): boolean {
  if (SAFE_DATA_IMAGE_RE.test(resolved)) return true;
  if (
    SAFE_INLINE_IMAGE_PATH_RE.test(resolved) &&
    !resolved.includes("..") &&
    !/%2e%2e|%2f|%5c/i.test(resolved)
  ) {
    return true;
  }
  return false;
}

export function sanitizeEmailHtml(rawHtml: string, options: SanitizeEmailOptions = {}): SanitizedEmailResult {
  const allowRemoteImages = Boolean(options.allowRemoteImages);
  const inlineCidMap = options.inlineCidMap ?? new Map<string, string>();
  const messageId = options.messageId;
  let blockedRemoteCount = 0;

  // Count remote URLs inside <style> blocks or background attributes before stripping
  const styleUrlMatches = rawHtml.match(/<style[\s\S]*?<\/style>/gi);
  if (styleUrlMatches) {
    for (const block of styleUrlMatches) {
      const urls = block.match(/url\s*\(\s*['"]?(?:https?:|\/\/)/gi);
      if (urls) {
        blockedRemoteCount += urls.length;
      }
    }
  }

  const sanitized = sanitizeHtml(rawHtml, {
    allowedTags: ALLOWED_TAGS,
    allowedAttributes: {
      a: ["href", "title", "target", "rel"],
      img: ["src", "alt", "title", "width", "height", "data-maildock-blocked", "style"],
      table: ["border", "cellpadding", "cellspacing", "width", "style"],
      th: ["colspan", "rowspan", "align", "valign", "width", "style"],
      td: ["colspan", "rowspan", "align", "valign", "width", "style"],
      "*": ["style", "align"],
    },
    allowedSchemes: ["http", "https", "mailto"],
    allowedSchemesByTag: {
      a: ["http", "https", "mailto"],
      img: ["http", "https", "data", "cid"],
    },
    disallowedTagsMode: "discard",
    nonTextTags: ["script", "style", "textarea", "option", "noscript", "iframe", "object", "embed", "svg", "math"],
    transformTags: {
      a: (_tagName, attribs) => {
        const href = attribs.href?.trim() ?? "";
        const safeHref = /^(https?:|mailto:)/i.test(href) ? href : undefined;
        return {
          tagName: "a",
          attribs: {
            ...(safeHref ? { href: safeHref } : {}),
            ...(attribs.title ? { title: attribs.title } : {}),
            target: "_blank",
            rel: "noopener noreferrer nofollow",
          },
        };
      },
      img: (_tagName, attribs) => {
        const rawSrc = attribs.src?.trim() ?? "";
        const safeStyle = sanitizeInlineStyle(attribs.style, () => {
          blockedRemoteCount += 1;
        });

        const baseAttribs: Record<string, string> = {};
        if (attribs.alt) baseAttribs.alt = attribs.alt;
        if (attribs.title) baseAttribs.title = attribs.title;
        if (attribs.width && /^\d{1,4}$/.test(attribs.width)) baseAttribs.width = attribs.width;
        if (attribs.height && /^\d{1,4}$/.test(attribs.height)) baseAttribs.height = attribs.height;
        if (safeStyle) baseAttribs.style = safeStyle;

        if (!rawSrc) {
          return { tagName: "img", attribs: baseAttribs };
        }

        // Resolve inline cid: attachments to validated safe inline URLs or raster data URIs
        if (/^cid:/i.test(rawSrc)) {
          const cid = rawSrc.slice(4).replace(/^<|>$/g, "").trim();
          const resolved = lookupInlineCidSource(cid, inlineCidMap, messageId);
          if (resolved && isSafeInlineImageSrc(resolved)) {
            return {
              tagName: "img",
              attribs: { ...baseAttribs, src: resolved },
            };
          }
          return {
            tagName: "img",
            attribs: { ...baseAttribs, alt: baseAttribs.alt || "[内嵌图片不可用]" },
          };
        }

        // Allow safe raster data URIs (strictly excludes data:image/svg+xml & data:text/html)
        if (/^data:/i.test(rawSrc)) {
          if (SAFE_DATA_IMAGE_RE.test(rawSrc)) {
            return {
              tagName: "img",
              attribs: { ...baseAttribs, src: rawSrc },
            };
          }
          return {
            tagName: "img",
            attribs: { ...baseAttribs, alt: "[已拦截不安全内联数据]" },
          };
        }

        // Remote image handling: blocked by default; SSRF-checked even when user opts in
        const normalizedRemote = rawSrc.startsWith("//") ? `https:${rawSrc}` : rawSrc;
        if (!allowRemoteImages) {
          blockedRemoteCount += 1;
          return {
            tagName: "img",
            attribs: {
              ...baseAttribs,
              "data-maildock-blocked": "1",
              alt: baseAttribs.alt ? `[已阻止远程图片: ${baseAttribs.alt}]` : "[已阻止远程图片]",
            },
          };
        }

        if (isUnsafeRemoteUrl(normalizedRemote)) {
          blockedRemoteCount += 1;
          return {
            tagName: "img",
            attribs: {
              ...baseAttribs,
              "data-maildock-blocked": "ssrf",
              alt: "[已拦截内网或异常远程资源]",
            },
          };
        }

        return {
          tagName: "img",
          attribs: { ...baseAttribs, src: normalizedRemote },
        };
      },
      "*": (tagName, attribs) => {
        const nextAttribs = { ...attribs };
        if (nextAttribs.style) {
          const cleaned = sanitizeInlineStyle(nextAttribs.style, () => {
            blockedRemoteCount += 1;
          });
          if (cleaned) {
            nextAttribs.style = cleaned;
          } else {
            delete nextAttribs.style;
          }
        }
        return { tagName, attribs: nextAttribs };
      },
    },
  });

  return {
    html: sanitized,
    blockedRemoteCount,
  };
}

export function buildEmailBodyCsp(options: { allowRemoteImages?: boolean; includeSandbox?: boolean } = {}): string {
  const imgSrc = options.allowRemoteImages ? "https: http: data: 'self'" : "data: 'self'";
  const directives = [
    ...(options.includeSandbox ? ["sandbox allow-popups allow-popups-to-escape-sandbox"] : []),
    "default-src 'none'",
    `img-src ${imgSrc}`,
    "style-src 'unsafe-inline'",
    "script-src 'none'",
    "connect-src 'none'",
    "frame-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
    "font-src 'none'",
    "media-src 'none'",
    ...(options.includeSandbox ? ["frame-ancestors 'self'"] : []),
  ];
  return directives.join("; ");
}

const NAMED_COLOR_LUMINANCE: Record<string, number> = {
  black: 0,
  navy: 0.04,
  darkblue: 0.05,
  mediumblue: 0.07,
  darkgreen: 0.14,
  maroon: 0.08,
  darkred: 0.1,
  purple: 0.12,
  indigo: 0.09,
  midnightblue: 0.08,
  darkslategray: 0.16,
  darkslategrey: 0.16,
  dimgray: 0.27,
  dimgrey: 0.27,
  slategray: 0.38,
  gray: 0.45,
  grey: 0.45,
  silver: 0.72,
  lightgray: 0.82,
  lightgrey: 0.82,
  gainsboro: 0.86,
  whitesmoke: 0.96,
  beige: 0.93,
  ivory: 0.99,
  snow: 0.99,
  ghostwhite: 0.97,
  aliceblue: 0.96,
  lavender: 0.9,
  white: 1,
};

function parseCssColorLuminance(raw: string): number | null {
  const val = raw.trim().toLowerCase();
  if (val in NAMED_COLOR_LUMINANCE) {
    return NAMED_COLOR_LUMINANCE[val]!;
  }
  const hexMatch = val.match(/^#([0-9a-f]{3,8})$/i);
  if (hexMatch) {
    const hex = hexMatch[1]!;
    let r = 0;
    let g = 0;
    let b = 0;
    if (hex.length === 3 || hex.length === 4) {
      r = parseInt(hex[0]! + hex[0]!, 16);
      g = parseInt(hex[1]! + hex[1]!, 16);
      b = parseInt(hex[2]! + hex[2]!, 16);
    } else if (hex.length === 6 || hex.length === 8) {
      r = parseInt(hex.slice(0, 2), 16);
      g = parseInt(hex.slice(2, 4), 16);
      b = parseInt(hex.slice(4, 6), 16);
    } else {
      return null;
    }
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  }
  const rgbMatch = val.match(/^rgb\(\s*(\d{1,3})\s*,\s*(\d{1,3})\s*,\s*(\d{1,3})\s*\)$/i);
  if (rgbMatch) {
    const r = Math.min(255, Number(rgbMatch[1]));
    const g = Math.min(255, Number(rgbMatch[2]));
    const b = Math.min(255, Number(rgbMatch[3]));
    return (0.299 * r + 0.587 * g + 0.114 * b) / 255;
  }
  return null;
}

const STYLE_ATTR_RE = /(<[a-zA-Z0-9]+\b[^>]*?\sstyle\s*=\s*)(?:"([^"]*)"|'([^']*)')/gi;

function adaptDarkThemeInlineStyles(html: string, darkFallbackText: string): string {
  let hasExplicitLightBg = false;
  STYLE_ATTR_RE.lastIndex = 0;
  let match: RegExpExecArray | null;
  while ((match = STYLE_ATTR_RE.exec(html)) !== null) {
    const styleStr = match[2] ?? match[3] ?? "";
    for (const decl of styleStr.split(";")) {
      const colon = decl.indexOf(":");
      if (colon <= 0) continue;
      const prop = decl.slice(0, colon).trim().toLowerCase();
      const val = decl.slice(colon + 1).trim();
      if (prop === "background-color") {
        const lum = parseCssColorLuminance(val);
        if (lum !== null && lum >= 0.55) {
          hasExplicitLightBg = true;
          break;
        }
      }
    }
    if (hasExplicitLightBg) break;
  }

  return html.replace(STYLE_ATTR_RE, (_full, prefix: string, dbl?: string, sgl?: string) => {
    const quote = dbl !== undefined ? '"' : "'";
    const rawStyle = dbl ?? sgl ?? "";
    const parts = rawStyle
      .split(";")
      .map((s) => s.trim())
      .filter(Boolean);

    let hasBg = false;
    let hasLightBg = false;
    let hasColor = false;
    const nextParts: string[] = [];

    for (const decl of parts) {
      const colon = decl.indexOf(":");
      if (colon <= 0) continue;
      const prop = decl.slice(0, colon).trim().toLowerCase();
      const val = decl.slice(colon + 1).trim();
      if (prop === "background-color") {
        hasBg = true;
        const lum = parseCssColorLuminance(val);
        if (lum !== null && lum >= 0.55) {
          hasLightBg = true;
        }
      } else if (prop === "color") {
        hasColor = true;
      }
    }

    for (const decl of parts) {
      const colon = decl.indexOf(":");
      if (colon <= 0) continue;
      const prop = decl.slice(0, colon).trim().toLowerCase();
      const val = decl.slice(colon + 1).trim();
      if (!hasExplicitLightBg && !hasBg && prop === "color") {
        const lum = parseCssColorLuminance(val);
        if (lum !== null && lum < 0.35) {
          nextParts.push(`color: ${darkFallbackText}`);
          continue;
        }
      }
      nextParts.push(`${prop}: ${val}`);
    }

    if (hasLightBg && !hasColor) {
      nextParts.push("color: #18181b");
    }

    return `${prefix}${quote}${nextParts.join("; ")}${quote}`;
  });
}

export function buildSandboxedEmailDocument(
  sanitizedHtml: string,
  options: { allowRemoteImages?: boolean; theme?: unknown } = {}
): string {
  const csp = buildEmailBodyCsp({ allowRemoteImages: options.allowRemoteImages, includeSandbox: false });
  const themeId = resolveStrictThemeId(options.theme);
  const theme = THEMES[themeId];
  const { tokens, scheme } = theme;
  const renderedHtml =
    scheme === "dark" ? adaptDarkThemeInlineStyles(sanitizedHtml, tokens.text) : sanitizedHtml;

  return `<!DOCTYPE html>
<html lang="zh-CN" data-theme="${theme.id}">
<head>
<meta charset="utf-8" />
<meta name="color-scheme" content="${scheme}" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<style>
  :root {
    color-scheme: ${scheme};
  }
  body {
    margin: 0;
    padding: 16px;
    font-family: -apple-system, BlinkMacSystemFont, "SF Pro Text", "PingFang SC", "Hiragino Sans GB", "Helvetica Neue", sans-serif;
    font-size: 14px;
    line-height: 1.65;
    color: ${tokens.text};
    background: ${tokens.surface};
    word-break: break-word;
    -webkit-font-smoothing: antialiased;
  }
  a { color: ${tokens.accent}; text-decoration: underline; }
  img { max-width: 100%; height: auto; }
  img[data-maildock-blocked] {
    display: inline-block;
    padding: 4px 10px;
    margin: 4px 0;
    border: 1px dashed ${tokens.border};
    border-radius: 6px;
    background: ${tokens.surface2};
    color: ${tokens.text2};
    font-size: 12px;
  }
  blockquote {
    margin: 8px 0;
    padding-left: 12px;
    border-left: 3px solid ${tokens.border};
    color: ${tokens.text2};
  }
  pre, code {
    font-family: ui-monospace, "SF Mono", Menlo, Monaco, monospace;
  }
  pre {
    background: ${tokens.surface2};
    color: ${tokens.text};
    padding: 10px;
    border-radius: 8px;
    border: 1px solid ${tokens.borderSoft};
    overflow-x: auto;
  }
  hr {
    border: none;
    border-top: 1px solid ${tokens.border};
  }
  table { border-collapse: collapse; max-width: 100%; }
  th, td { border-color: ${tokens.border}; }
</style>
</head>
<body>${renderedHtml}</body>
</html>`;
}

export function plainTextToHtml(text: string): string {
  const escaped = text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
  return `<div style="white-space: pre-wrap;">${escaped}</div>`;
}
