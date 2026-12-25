import sanitizeHtml from "sanitize-html";
import { isUnsafeRemoteUrl } from "./ssrf";

export interface SanitizeEmailOptions {
  allowRemoteImages?: boolean;
  inlineCidMap?: Map<string, string>;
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

export function sanitizeEmailHtml(rawHtml: string, options: SanitizeEmailOptions = {}): SanitizedEmailResult {
  const allowRemoteImages = Boolean(options.allowRemoteImages);
  const inlineCidMap = options.inlineCidMap ?? new Map<string, string>();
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

        // Resolve inline cid: attachments to validated safe raster data URIs
        if (/^cid:/i.test(rawSrc)) {
          const cid = rawSrc.slice(4).replace(/^<|>$/g, "").trim();
          const resolved = inlineCidMap.get(cid);
          if (resolved && SAFE_DATA_IMAGE_RE.test(resolved)) {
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
  const imgSrc = options.allowRemoteImages ? "https: http: data:" : "data:";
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

export function buildSandboxedEmailDocument(
  sanitizedHtml: string,
  options: { allowRemoteImages?: boolean } = {}
): string {
  const csp = buildEmailBodyCsp({ allowRemoteImages: options.allowRemoteImages, includeSandbox: false });

  return `<!DOCTYPE html>
<html lang="zh-CN">
<head>
<meta charset="utf-8" />
<meta http-equiv="Content-Security-Policy" content="${csp}" />
<style>
  body {
    margin: 0;
    padding: 16px;
    font-family: -apple-system, BlinkMacSystemFont, "PingFang SC", "Microsoft YaHei", "Segoe UI", sans-serif;
    font-size: 14px;
    line-height: 1.65;
    color: #1e293b;
    background: #ffffff;
    word-break: break-word;
  }
  a { color: #2563eb; text-decoration: underline; }
  img { max-width: 100%; height: auto; }
  img[data-maildock-blocked] {
    display: inline-block;
    padding: 4px 10px;
    margin: 4px 0;
    border: 1px dashed #cbd5e1;
    border-radius: 6px;
    background: #f8fafc;
    color: #64748b;
    font-size: 12px;
  }
  blockquote {
    margin: 8px 0;
    padding-left: 12px;
    border-left: 3px solid #cbd5e1;
    color: #475569;
  }
  pre {
    background: #f8fafc;
    padding: 10px;
    border-radius: 6px;
    overflow-x: auto;
  }
  table { border-collapse: collapse; max-width: 100%; }
</style>
</head>
<body>${sanitizedHtml}</body>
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
