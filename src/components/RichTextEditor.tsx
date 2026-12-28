"use client";

import {
  forwardRef,
  useCallback,
  useEffect,
  useImperativeHandle,
  useMemo,
  useRef,
  useState,
  type ClipboardEvent,
} from "react";
import { EditorContent, useEditor, type Editor } from "@tiptap/react";
import StarterKit from "@tiptap/starter-kit";
import Link from "@tiptap/extension-link";
import Image from "@tiptap/extension-image";
import {
  Bold,
  Check,
  Code2,
  Heading2,
  ImagePlus,
  Italic,
  Link2,
  List,
  ListOrdered,
  Quote,
  Unlink,
  X,
} from "lucide-react";

export interface InlineEditorImage {
  cid: string;
  filename: string;
  mimeType: string;
  size: number;
  file: File;
  previewUrl: string;
}

export interface RichTextEditorHandle {
  replacePlainText: (nextText: string) => void;
  getOutput: () => { html: string; text: string };
}

export interface RichTextEditorProps {
  initialHtml?: string;
  initialText?: string;
  placeholder?: string;
  locale: "zh-CN" | "en";
  inlineImages: InlineEditorImage[];
  onAddInlineImages: (files: File[]) => Promise<InlineEditorImage[]>;
  onChange: (payload: { html: string; text: string }) => void;
  onError?: (message: string) => void;
}

const LABELS = {
  "zh-CN": {
    bold: "加粗",
    italic: "斜体",
    heading2: "二级标题",
    bulletList: "无序列表",
    orderedList: "有序列表",
    blockquote: "引用",
    codeBlock: "代码块",
    insertLink: "插入链接",
    removeLink: "移除链接",
    insertImage: "插入行内图片",
    richMode: "富文本",
    markdownMode: "Markdown",
    linkPlaceholder: "输入 https://、http:// 或 mailto: 链接",
    linkApply: "应用",
    linkCancel: "取消",
    linkInvalid: "链接仅支持 https://、http:// 或 mailto: 协议。",
    markdownPlaceholder: "支持 Markdown 语法（# 标题、**加粗**、- 列表、> 引用、`代码`）或直接粘贴截图…",
    editorAria: "邮件正文编辑器",
    toolbarAria: "格式工具栏",
  },
  en: {
    bold: "Bold",
    italic: "Italic",
    heading2: "Heading 2",
    bulletList: "Bullet list",
    orderedList: "Ordered list",
    blockquote: "Quote",
    codeBlock: "Code block",
    insertLink: "Insert link",
    removeLink: "Remove link",
    insertImage: "Insert inline image",
    richMode: "Rich",
    markdownMode: "Markdown",
    linkPlaceholder: "Enter https://, http://, or mailto: URL",
    linkApply: "Apply",
    linkCancel: "Cancel",
    linkInvalid: "Links must start with https://, http://, or mailto:.",
    markdownPlaceholder: "Write in Markdown (# heading, **bold**, - list, > quote, `code`) or paste screenshots…",
    editorAria: "Email body editor",
    toolbarAria: "Formatting toolbar",
  },
} as const;

export function isSafeEditorHref(rawUrl: string): boolean {
  const cleaned = rawUrl.replace(/[\u0000-\u001f\u007f]+/g, "").trim();
  if (!cleaned) return false;
  if (/^mailto:/i.test(cleaned)) {
    const addr = cleaned.slice("mailto:".length).split("?")[0]?.trim() ?? "";
    return Boolean(addr && addr.includes("@") && !/[\r\n\0<>]/.test(cleaned));
  }
  try {
    const parsed = new URL(cleaned);
    return parsed.protocol === "https:" || parsed.protocol === "http:";
  } catch {
    return false;
  }
}

function escapeHtmlText(text: string): string {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function plainTextToEditorHtml(text: string): string {
  if (!text) return "<p></p>";
  const normalized = text.replace(/\r\n|\r/g, "\n");
  const paragraphs = normalized.split(/\n{2,}/);
  return paragraphs
    .map((para) => {
      const lines = para.split("\n").map((line) => escapeHtmlText(line));
      return `<p>${lines.join("<br>")}</p>`;
    })
    .join("");
}

/**
 * Lightweight client-side Markdown -> safe HTML converter for dual-mode editing.
 * Server always re-sanitizes with `sanitizeComposeHtml`.
 */
export function simpleMarkdownToHtml(
  markdown: string,
  cidToPreviewUrl?: ReadonlyMap<string, string>
): string {
  if (!markdown.trim()) return "<p></p>";
  const lines = markdown.replace(/\r\n|\r/g, "\n").split("\n");
  const out: string[] = [];
  let inCodeBlock = false;
  let codeLines: string[] = [];
  let listType: "ul" | "ol" | null = null;

  const closeList = () => {
    if (listType) {
      out.push(`</${listType}>`);
      listType = null;
    }
  };

  const renderInline = (raw: string): string => {
    let escaped = escapeHtmlText(raw);
    // Inline cid images: ![alt](cid:xxx)
    escaped = escaped.replace(
      /!\[([^\]]*)\]\(cid:([a-zA-Z0-9][a-zA-Z0-9._@+-]{0,127})\)/g,
      (_m, alt: string, cid: string) => {
        const preview = cidToPreviewUrl?.get(cid);
        const srcAttr = preview ? escapeHtmlText(preview) : `cid:${cid}`;
        return `<img src="${srcAttr}" data-cid="${cid}" alt="${alt}" />`;
      }
    );
    // Links: [label](url)
    escaped = escaped.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_m, label: string, url: string) => {
      const unescapedUrl = url.replace(/&amp;/g, "&");
      if (!isSafeEditorHref(unescapedUrl)) return label;
      return `<a href="${escapeHtmlText(unescapedUrl)}" target="_blank" rel="noopener noreferrer nofollow">${label}</a>`;
    });
    // Inline code
    escaped = escaped.replace(/`([^`]+)`/g, "<code>$1</code>");
    // Bold
    escaped = escaped.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>");
    // Italic
    escaped = escaped.replace(/(^|[^*])\*([^*]+)\*(?!\*)/g, "$1<em>$2</em>");
    return escaped;
  };

  for (const line of lines) {
    if (line.trim().startsWith("```")) {
      closeList();
      if (inCodeBlock) {
        out.push(`<pre><code>${escapeHtmlText(codeLines.join("\n"))}</code></pre>`);
        codeLines = [];
        inCodeBlock = false;
      } else {
        inCodeBlock = true;
      }
      continue;
    }

    if (inCodeBlock) {
      codeLines.push(line);
      continue;
    }

    if (/^---+$/.test(line.trim())) {
      closeList();
      out.push("<hr>");
      continue;
    }

    const headingMatch = /^(#{1,3})\s+(.+)$/.exec(line);
    if (headingMatch) {
      closeList();
      const level = headingMatch[1]!.length;
      out.push(`<h${level}>${renderInline(headingMatch[2]!)}</h${level}>`);
      continue;
    }

    const quoteMatch = /^>\s?(.*)$/.exec(line);
    if (quoteMatch) {
      closeList();
      out.push(`<blockquote><p>${renderInline(quoteMatch[1]!)}</p></blockquote>`);
      continue;
    }

    const ulMatch = /^[-*]\s+(.+)$/.exec(line);
    if (ulMatch) {
      if (listType !== "ul") {
        closeList();
        listType = "ul";
        out.push("<ul>");
      }
      out.push(`<li>${renderInline(ulMatch[1]!)}</li>`);
      continue;
    }

    const olMatch = /^\d+\.\s+(.+)$/.exec(line);
    if (olMatch) {
      if (listType !== "ol") {
        closeList();
        listType = "ol";
        out.push("<ol>");
      }
      out.push(`<li>${renderInline(olMatch[1]!)}</li>`);
      continue;
    }

    closeList();
    if (!line.trim()) {
      out.push("<p></p>");
    } else {
      out.push(`<p>${renderInline(line)}</p>`);
    }
  }

  if (inCodeBlock) {
    out.push(`<pre><code>${escapeHtmlText(codeLines.join("\n"))}</code></pre>`);
  }
  closeList();

  return out.join("");
}

/**
 * Rewrites editor HTML (which displays local `blob:` preview URLs with `data-cid`)
 * into clean outbound HTML containing only `src="cid:..."` references.
 */
export function exportComposeHtmlWithCids(
  editorHtml: string,
  inlineImages: InlineEditorImage[]
): string {
  if (!editorHtml) return "";

  const previewToCid = new Map<string, string>();
  for (const img of inlineImages) {
    previewToCid.set(img.previewUrl, img.cid);
  }

  return editorHtml.replace(/<img\b([^>]*)>/gi, (fullTag, rawAttrs: string) => {
    const dataCidMatch = /\bdata-cid\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(rawAttrs);
    const srcMatch = /\bsrc\s*=\s*(?:"([^"]+)"|'([^']+)')/i.exec(rawAttrs);
    const altMatch = /\balt\s*=\s*(?:"([^"]*)"|'([^']*)')/i.exec(rawAttrs);

    const srcVal = srcMatch?.[1] ?? srcMatch?.[2] ?? "";
    let cid = dataCidMatch?.[1] ?? dataCidMatch?.[2] ?? "";

    if (!cid && srcVal.startsWith("cid:")) {
      cid = srcVal.slice(4);
    }
    if (!cid && srcVal && previewToCid.has(srcVal)) {
      cid = previewToCid.get(srcVal) ?? "";
    }

    if (!cid || !/^[a-zA-Z0-9][a-zA-Z0-9._@+-]{0,127}$/.test(cid)) {
      // Strip non-CID images from outbound compose HTML
      return "";
    }

    const altVal = altMatch?.[1] ?? altMatch?.[2] ?? "";
    const altAttr = altVal ? ` alt="${escapeHtmlText(altVal)}"` : "";
    return `<img src="cid:${cid}"${altAttr} />`;
  });
}

function htmlToMarkdownPreview(html: string): string {
  if (!html) return "";
  return html
    .replace(/<pre[^>]*><code[^>]*>([\s\S]*?)<\/code><\/pre>/gi, (_m, code: string) => `\n\`\`\`\n${code}\n\`\`\`\n`)
    .replace(/<h1[^>]*>([\s\S]*?)<\/h1>/gi, "# $1\n")
    .replace(/<h2[^>]*>([\s\S]*?)<\/h2>/gi, "## $1\n")
    .replace(/<h3[^>]*>([\s\S]*?)<\/h3>/gi, "### $1\n")
    .replace(/<blockquote[^>]*>([\s\S]*?)<\/blockquote>/gi, (_m, inner: string) =>
      inner
        .replace(/<\/?p[^>]*>/gi, "\n")
        .trim()
        .split("\n")
        .map((line) => `> ${line}`)
        .join("\n") + "\n"
    )
    .replace(/<li[^>]*>([\s\S]*?)<\/li>/gi, "- $1\n")
    .replace(/<(?:strong|b)[^>]*>([\s\S]*?)<\/(?:strong|b)>/gi, "**$1**")
    .replace(/<(?:em|i)[^>]*>([\s\S]*?)<\/(?:em|i)>/gi, "*$1*")
    .replace(/<code[^>]*>([\s\S]*?)<\/code>/gi, "`$1`")
    .replace(/<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, "[$2]($1)")
    .replace(
      /<img\b[^>]*src="cid:([^"]+)"[^>]*alt="([^"]*)"[^>]*\/?>/gi,
      "![$2](cid:$1)"
    )
    .replace(/<img\b[^>]*src="cid:([^"]+)"[^>]*\/?>/gi, "![image](cid:$1)")
    .replace(/<hr\s*\/?>/gi, "\n---\n")
    .replace(/<br\s*\/?>/gi, "\n")
    .replace(/<\/p>/gi, "\n\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&quot;/g, '"')
    .replace(/&amp;/g, "&")
    .replace(/\n{3,}/g, "\n\n")
    .trim();
}

const InlineCidImage = Image.extend({
  addAttributes() {
    return {
      ...this.parent?.(),
      "data-cid": {
        default: null,
        parseHTML: (element) => element.getAttribute("data-cid"),
        renderHTML: (attributes) => {
          if (!attributes["data-cid"]) return {};
          return { "data-cid": String(attributes["data-cid"]) };
        },
      },
    };
  },
});

export const RichTextEditor = forwardRef<RichTextEditorHandle, RichTextEditorProps>(
  function RichTextEditor(
    {
      initialHtml,
      initialText,
      placeholder,
      locale,
      inlineImages,
      onAddInlineImages,
      onChange,
      onError,
    },
    ref
  ) {
    const t = LABELS[locale];
    const [mode, setMode] = useState<"rich" | "markdown">("rich");
    const [markdownValue, setMarkdownValue] = useState<string>(() => initialText ?? "");
    const [linkBarOpen, setLinkBarOpen] = useState(false);
    const [linkUrlInput, setLinkUrlInput] = useState("https://");
    const [linkError, setLinkError] = useState<string | null>(null);

    const imageInputRef = useRef<HTMLInputElement>(null);
    const linkInputRef = useRef<HTMLInputElement>(null);
    const editorInstanceRef = useRef<Editor | null>(null);
    const inlineImagesRef = useRef<InlineEditorImage[]>(inlineImages);
    const onAddInlineImagesRef = useRef(onAddInlineImages);
    const onChangeRef = useRef(onChange);

    useEffect(() => {
      inlineImagesRef.current = inlineImages;
    }, [inlineImages]);

    useEffect(() => {
      onAddInlineImagesRef.current = onAddInlineImages;
    }, [onAddInlineImages]);

    useEffect(() => {
      onChangeRef.current = onChange;
    }, [onChange]);

    const initialContent =
      initialHtml && initialHtml.trim().length > 0
        ? initialHtml
        : plainTextToEditorHtml(initialText ?? "");

    const extensions = useMemo(
      () => [
        StarterKit.configure({
          link: false,
          heading: { levels: [1, 2, 3] },
        }),
        Link.configure({
          openOnClick: false,
          autolink: true,
          linkOnPaste: true,
          HTMLAttributes: {
            target: "_blank",
            rel: "noopener noreferrer nofollow",
          },
          isAllowedUri: (url) => isSafeEditorHref(url),
        }),
        InlineCidImage.configure({
          inline: false,
          allowBase64: false,
        }),
      ],
      []
    );

    const editorProps = useMemo(
      () => ({
        attributes: {
          "aria-label": t.editorAria,
          class:
            "outline-none min-h-[200px] px-3 py-2.5 text-[0.875rem] leading-relaxed text-[var(--md-text)]",
        },
        handlePaste: (_view: unknown, event: globalThis.ClipboardEvent) => {
          const items = Array.from(event.clipboardData?.items ?? []);
          const pastedImages: File[] = [];
          for (const item of items) {
            if (item.kind === "file" && item.type.startsWith("image/")) {
              const file = item.getAsFile();
              if (file) pastedImages.push(file);
            }
          }
          if (pastedImages.length === 0) return false;
          event.preventDefault();
          void onAddInlineImagesRef.current(pastedImages).then((added) => {
            const activeEditor = editorInstanceRef.current;
            if (!activeEditor || added.length === 0) return;
            for (const img of added) {
              activeEditor
                .chain()
                .focus()
                .insertContent({
                  type: "image",
                  attrs: {
                    src: img.previewUrl,
                    alt: img.filename,
                    "data-cid": img.cid,
                  },
                })
                .run();
            }
          });
          return true;
        },
      }),
      [t.editorAria]
    );

    const editor = useEditor({
      immediatelyRender: false,
      extensions,
      content: initialContent,
      editorProps,
      onUpdate: ({ editor: currentEditor }) => {
        const html = exportComposeHtmlWithCids(
          currentEditor.getHTML(),
          inlineImagesRef.current
        );
        const text = currentEditor.getText({ blockSeparator: "\n" });
        onChangeRef.current({ html, text });
      },
    });

    useEffect(() => {
      editorInstanceRef.current = editor;
    }, [editor]);

    const insertInlineImageFiles = useCallback(
      async (fileList: File[]) => {
        if (fileList.length === 0) return;
        const added = await onAddInlineImages(fileList);
        if (added.length === 0) return;

        if (mode === "markdown") {
          const snippets = added.map((img) => `![${img.filename}](cid:${img.cid})`).join("\n");
          setMarkdownValue((prev) => {
            const nextMd = prev ? `${prev}\n${snippets}` : snippets;
            const cidMap = new Map<string, string>();
            for (const img of [...inlineImagesRef.current, ...added]) {
              cidMap.set(img.cid, img.previewUrl);
            }
            const nextHtml = exportComposeHtmlWithCids(
              simpleMarkdownToHtml(nextMd, cidMap),
              [...inlineImagesRef.current, ...added]
            );
            onChangeRef.current({ html: nextHtml, text: nextMd });
            return nextMd;
          });
          return;
        }

        if (!editor) return;
        for (const img of added) {
          editor
            .chain()
            .focus()
            .insertContent({
              type: "image",
              attrs: {
                src: img.previewUrl,
                alt: img.filename,
                "data-cid": img.cid,
              },
            })
            .run();
        }
      },
      [editor, mode, onAddInlineImages]
    );

    useImperativeHandle(
      ref,
      () => ({
        replacePlainText: (nextText: string) => {
          if (mode === "markdown") {
            setMarkdownValue(nextText);
            const cidMap = new Map(inlineImagesRef.current.map((i) => [i.cid, i.previewUrl]));
            const nextHtml = exportComposeHtmlWithCids(
              simpleMarkdownToHtml(nextText, cidMap),
              inlineImagesRef.current
            );
            onChangeRef.current({ html: nextHtml, text: nextText });
          } else if (editor) {
            const nextHtml = plainTextToEditorHtml(nextText);
            editor.commands.setContent(nextHtml, { emitUpdate: false });
            onChangeRef.current({ html: nextHtml, text: nextText });
          }
        },
        getOutput: () => {
          if (mode === "markdown") {
            const cidMap = new Map(inlineImagesRef.current.map((i) => [i.cid, i.previewUrl]));
            const html = exportComposeHtmlWithCids(
              simpleMarkdownToHtml(markdownValue, cidMap),
              inlineImagesRef.current
            );
            return { html, text: markdownValue };
          }
          if (!editor) {
            return {
              html: initialContent,
              text: initialText ?? "",
            };
          }
          return {
            html: exportComposeHtmlWithCids(editor.getHTML(), inlineImagesRef.current),
            text: editor.getText({ blockSeparator: "\n" }),
          };
        },
      }),
      [editor, initialContent, initialText, markdownValue, mode]
    );

    const handleSwitchMode = (nextMode: "rich" | "markdown") => {
      if (nextMode === mode) return;
      if (nextMode === "markdown") {
        const exportedHtml = editor
          ? exportComposeHtmlWithCids(editor.getHTML(), inlineImagesRef.current)
          : initialContent;
        const md = htmlToMarkdownPreview(exportedHtml);
        setMarkdownValue(md);
        setMode("markdown");
        setLinkBarOpen(false);
      } else {
        const cidMap = new Map(inlineImagesRef.current.map((i) => [i.cid, i.previewUrl]));
        const nextHtml = simpleMarkdownToHtml(markdownValue, cidMap);
        if (editor) {
          editor.commands.setContent(nextHtml, { emitUpdate: false });
          const exported = exportComposeHtmlWithCids(editor.getHTML(), inlineImagesRef.current);
          const text = editor.getText({ blockSeparator: "\n" });
          onChange({ html: exported, text });
        }
        setMode("rich");
      }
    };

    const handleOpenLinkBar = () => {
      if (!editor) return;
      const existingHref = (editor.getAttributes("link").href as string | undefined) ?? "https://";
      setLinkUrlInput(existingHref);
      setLinkError(null);
      setLinkBarOpen(true);
      setTimeout(() => linkInputRef.current?.focus(), 0);
    };

    const handleApplyLink = () => {
      if (!editor) return;
      const trimmed = linkUrlInput.trim();
      if (!trimmed) {
        editor.chain().focus().unsetLink().run();
        setLinkBarOpen(false);
        setLinkError(null);
        return;
      }
      if (!isSafeEditorHref(trimmed)) {
        setLinkError(t.linkInvalid);
        onError?.(t.linkInvalid);
        return;
      }
      editor.chain().focus().extendMarkRange("link").setLink({ href: trimmed }).run();
      setLinkBarOpen(false);
      setLinkError(null);
    };

    const handleMarkdownPaste = (e: ClipboardEvent<HTMLTextAreaElement>) => {
      const items = Array.from(e.clipboardData?.items ?? []);
      const pastedImages: File[] = [];
      for (const item of items) {
        if (item.kind === "file" && item.type.startsWith("image/")) {
          const f = item.getAsFile();
          if (f) pastedImages.push(f);
        }
      }
      if (pastedImages.length === 0) return;
      e.preventDefault();
      void insertInlineImageFiles(pastedImages);
    };

    const toolbarBtnClass = (active: boolean) =>
      `inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[8px] transition md:min-h-[30px] md:min-w-[30px] ${
        active
          ? "bg-[var(--md-selected)] text-[var(--md-accent)]"
          : "text-[var(--md-text-2)] hover:bg-[var(--md-hover)] hover:text-[var(--md-text)]"
      }`;

    return (
      <div className="overflow-hidden rounded-[12px] border border-[var(--md-border)] bg-[var(--md-bg)] transition focus-within:border-[var(--md-accent)]">
        {/* Clean Apple-style formatting toolbar (no shortcut badges, >= 44px mobile hit targets) */}
        <div
          role="toolbar"
          aria-label={t.toolbarAria}
          className="flex flex-wrap items-center justify-between gap-1.5 border-b border-[var(--md-border-soft)] bg-[var(--md-surface)] px-2 py-1.5"
        >
          <div className="flex flex-wrap items-center gap-0.5">
            {mode === "rich" && (
              <>
                <button
                  type="button"
                  aria-label={t.bold}
                  aria-pressed={editor?.isActive("bold") ?? false}
                  title={t.bold}
                  disabled={!editor}
                  onClick={() => editor?.chain().focus().toggleBold().run()}
                  className={toolbarBtnClass(editor?.isActive("bold") ?? false)}
                >
                  <Bold className="h-4 w-4" strokeWidth={1.9} />
                </button>
                <button
                  type="button"
                  aria-label={t.italic}
                  aria-pressed={editor?.isActive("italic") ?? false}
                  title={t.italic}
                  disabled={!editor}
                  onClick={() => editor?.chain().focus().toggleItalic().run()}
                  className={toolbarBtnClass(editor?.isActive("italic") ?? false)}
                >
                  <Italic className="h-4 w-4" strokeWidth={1.9} />
                </button>
                <button
                  type="button"
                  aria-label={t.heading2}
                  aria-pressed={editor?.isActive("heading", { level: 2 }) ?? false}
                  title={t.heading2}
                  disabled={!editor}
                  onClick={() => editor?.chain().focus().toggleHeading({ level: 2 }).run()}
                  className={toolbarBtnClass(editor?.isActive("heading", { level: 2 }) ?? false)}
                >
                  <Heading2 className="h-4 w-4" strokeWidth={1.85} />
                </button>

                <span className="mx-1 h-4 w-px bg-[var(--md-border-soft)]" aria-hidden="true" />

                <button
                  type="button"
                  aria-label={t.bulletList}
                  aria-pressed={editor?.isActive("bulletList") ?? false}
                  title={t.bulletList}
                  disabled={!editor}
                  onClick={() => editor?.chain().focus().toggleBulletList().run()}
                  className={toolbarBtnClass(editor?.isActive("bulletList") ?? false)}
                >
                  <List className="h-4 w-4" strokeWidth={1.85} />
                </button>
                <button
                  type="button"
                  aria-label={t.orderedList}
                  aria-pressed={editor?.isActive("orderedList") ?? false}
                  title={t.orderedList}
                  disabled={!editor}
                  onClick={() => editor?.chain().focus().toggleOrderedList().run()}
                  className={toolbarBtnClass(editor?.isActive("orderedList") ?? false)}
                >
                  <ListOrdered className="h-4 w-4" strokeWidth={1.85} />
                </button>
                <button
                  type="button"
                  aria-label={t.blockquote}
                  aria-pressed={editor?.isActive("blockquote") ?? false}
                  title={t.blockquote}
                  disabled={!editor}
                  onClick={() => editor?.chain().focus().toggleBlockquote().run()}
                  className={toolbarBtnClass(editor?.isActive("blockquote") ?? false)}
                >
                  <Quote className="h-4 w-4" strokeWidth={1.85} />
                </button>
                <button
                  type="button"
                  aria-label={t.codeBlock}
                  aria-pressed={editor?.isActive("codeBlock") ?? false}
                  title={t.codeBlock}
                  disabled={!editor}
                  onClick={() => editor?.chain().focus().toggleCodeBlock().run()}
                  className={toolbarBtnClass(editor?.isActive("codeBlock") ?? false)}
                >
                  <Code2 className="h-4 w-4" strokeWidth={1.85} />
                </button>

                <span className="mx-1 h-4 w-px bg-[var(--md-border-soft)]" aria-hidden="true" />

                <button
                  type="button"
                  aria-label={t.insertLink}
                  aria-pressed={(editor?.isActive("link") ?? false) || linkBarOpen}
                  title={t.insertLink}
                  disabled={!editor}
                  onClick={handleOpenLinkBar}
                  className={toolbarBtnClass((editor?.isActive("link") ?? false) || linkBarOpen)}
                >
                  <Link2 className="h-4 w-4" strokeWidth={1.85} />
                </button>
                {editor?.isActive("link") && (
                  <button
                    type="button"
                    aria-label={t.removeLink}
                    title={t.removeLink}
                    onClick={() => editor.chain().focus().unsetLink().run()}
                    className={toolbarBtnClass(false)}
                  >
                    <Unlink className="h-4 w-4" strokeWidth={1.85} />
                  </button>
                )}
              </>
            )}

            <input
              ref={imageInputRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,image/gif"
              multiple
              className="hidden"
              onChange={(e) => {
                const picked = Array.from(e.target.files ?? []);
                if (picked.length > 0) {
                  void insertInlineImageFiles(picked);
                }
                if (imageInputRef.current) imageInputRef.current.value = "";
              }}
            />
            <button
              type="button"
              aria-label={t.insertImage}
              title={t.insertImage}
              onClick={() => imageInputRef.current?.click()}
              className={toolbarBtnClass(false)}
            >
              <ImagePlus className="h-4 w-4" strokeWidth={1.85} />
            </button>
          </div>

          {/* Dual mode switch: Rich / Markdown */}
          <div className="inline-flex items-center rounded-[9px] border border-[var(--md-border)] bg-[var(--md-surface-2)] p-0.5">
            <button
              type="button"
              aria-pressed={mode === "rich"}
              onClick={() => handleSwitchMode("rich")}
              className={`min-h-[44px] min-w-[44px] rounded-[7px] px-2.5 text-[0.75rem] font-medium transition md:min-h-[26px] md:min-w-0 ${
                mode === "rich"
                  ? "bg-[var(--md-surface)] text-[var(--md-text)] shadow-xs"
                  : "text-[var(--md-text-3)] hover:text-[var(--md-text)]"
              }`}
            >
              {t.richMode}
            </button>
            <button
              type="button"
              aria-pressed={mode === "markdown"}
              onClick={() => handleSwitchMode("markdown")}
              className={`min-h-[44px] min-w-[44px] rounded-[7px] px-2.5 text-[0.75rem] font-medium transition md:min-h-[26px] md:min-w-0 ${
                mode === "markdown"
                  ? "bg-[var(--md-surface)] text-[var(--md-text)] shadow-xs"
                  : "text-[var(--md-text-3)] hover:text-[var(--md-text)]"
              }`}
            >
              {t.markdownMode}
            </button>
          </div>
        </div>

        {/* Inline URL bar for link insertion */}
        {linkBarOpen && mode === "rich" && (
          <div
            className="flex flex-wrap items-center gap-2 border-b border-[var(--md-border-soft)] bg-[var(--md-surface-2)]/70 px-3 py-2"
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if (e.key === "Escape") {
                e.preventDefault();
                e.stopPropagation();
                setLinkBarOpen(false);
                setLinkError(null);
              } else if (e.key === "Enter") {
                e.preventDefault();
                e.stopPropagation();
                handleApplyLink();
              }
            }}
          >
            <input
              ref={linkInputRef}
              type="url"
              value={linkUrlInput}
              onChange={(e) => {
                setLinkUrlInput(e.target.value);
                if (linkError) setLinkError(null);
              }}
              placeholder={t.linkPlaceholder}
              className="min-w-[200px] flex-1 rounded-[8px] border border-[var(--md-border)] bg-[var(--md-bg)] px-2.5 py-1.5 text-[0.8125rem] text-[var(--md-text)] outline-none focus:border-[var(--md-accent)]"
            />
            <button
              type="button"
              onClick={handleApplyLink}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1 rounded-[8px] bg-[var(--md-primary)] px-3 text-[0.75rem] font-medium text-[var(--md-primary-fg)] transition hover:bg-[var(--md-primary-hover)] md:min-h-[30px] md:min-w-0"
            >
              <Check className="h-3.5 w-3.5" />
              <span>{t.linkApply}</span>
            </button>
            <button
              type="button"
              onClick={() => {
                setLinkBarOpen(false);
                setLinkError(null);
              }}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center gap-1 rounded-[8px] border border-[var(--md-border)] bg-[var(--md-surface)] px-2.5 text-[0.75rem] text-[var(--md-text-2)] transition hover:bg-[var(--md-hover)] md:min-h-[30px] md:min-w-0"
            >
              <X className="h-3.5 w-3.5" />
              <span>{t.linkCancel}</span>
            </button>
            {linkError && (
              <div className="w-full text-[0.75rem] text-[var(--md-danger-text)]">{linkError}</div>
            )}
          </div>
        )}

        {/* Editor body (strictly opaque content surface per DESIGN.md) */}
        {mode === "rich" ? (
          <div className="relative max-h-[360px] overflow-y-auto bg-[var(--md-bg)]">
            {editor && editor.isEmpty && placeholder && (
              <div
                aria-hidden="true"
                className="pointer-events-none absolute top-2.5 left-3 text-[0.875rem] text-[var(--md-text-3)]"
              >
                {placeholder}
              </div>
            )}
            <EditorContent
              editor={editor}
              className="[&_.ProseMirror]:min-h-[200px] [&_.ProseMirror]:outline-none [&_.ProseMirror_p]:my-1.5 [&_.ProseMirror_h1]:my-2 [&_.ProseMirror_h1]:text-[1.125rem] [&_.ProseMirror_h1]:font-semibold [&_.ProseMirror_h2]:my-2 [&_.ProseMirror_h2]:text-[1rem] [&_.ProseMirror_h2]:font-semibold [&_.ProseMirror_h3]:my-1.5 [&_.ProseMirror_h3]:text-[0.9375rem] [&_.ProseMirror_h3]:font-semibold [&_.ProseMirror_ul]:my-1.5 [&_.ProseMirror_ul]:list-disc [&_.ProseMirror_ul]:pl-5 [&_.ProseMirror_ol]:my-1.5 [&_.ProseMirror_ol]:list-decimal [&_.ProseMirror_ol]:pl-5 [&_.ProseMirror_blockquote]:my-2 [&_.ProseMirror_blockquote]:border-l-[3px] [&_.ProseMirror_blockquote]:border-[var(--md-border)] [&_.ProseMirror_blockquote]:pl-3 [&_.ProseMirror_blockquote]:text-[var(--md-text-2)] [&_.ProseMirror_pre]:my-2 [&_.ProseMirror_pre]:overflow-x-auto [&_.ProseMirror_pre]:rounded-lg [&_.ProseMirror_pre]:bg-[var(--md-surface-2)] [&_.ProseMirror_pre]:p-2.5 [&_.ProseMirror_pre]:font-mono [&_.ProseMirror_pre]:text-[0.75rem] [&_.ProseMirror_code]:rounded [&_.ProseMirror_code]:bg-[var(--md-surface-2)] [&_.ProseMirror_code]:px-1 [&_.ProseMirror_code]:font-mono [&_.ProseMirror_code]:text-[0.75rem] [&_.ProseMirror_a]:text-[var(--md-accent)] [&_.ProseMirror_a]:underline [&_.ProseMirror_hr]:my-3 [&_.ProseMirror_hr]:border-[var(--md-border)] [&_.ProseMirror_img]:my-2 [&_.ProseMirror_img]:max-h-[240px] [&_.ProseMirror_img]:max-w-full [&_.ProseMirror_img]:rounded-lg [&_.ProseMirror_img]:border [&_.ProseMirror_img]:border-[var(--md-border-soft)]"
            />
          </div>
        ) : (
          <textarea
            value={markdownValue}
            onChange={(e) => {
              const nextMd = e.target.value;
              setMarkdownValue(nextMd);
              const cidMap = new Map(inlineImagesRef.current.map((i) => [i.cid, i.previewUrl]));
              const nextHtml = exportComposeHtmlWithCids(
                simpleMarkdownToHtml(nextMd, cidMap),
                inlineImagesRef.current
              );
              onChange({ html: nextHtml, text: nextMd });
            }}
            onPaste={handleMarkdownPaste}
            rows={10}
            aria-label={t.editorAria}
            placeholder={t.markdownPlaceholder}
            className="block w-full resize-none bg-[var(--md-bg)] px-3 py-2.5 font-mono text-[0.8125rem] leading-relaxed text-[var(--md-text)] outline-none"
          />
        )}
      </div>
    );
  }
);
