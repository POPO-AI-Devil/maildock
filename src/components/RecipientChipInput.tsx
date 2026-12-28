"use client";

import {
  forwardRef,
  useEffect,
  useImperativeHandle,
  useRef,
  useState,
  type ClipboardEvent,
  type KeyboardEvent,
} from "react";
import { searchContactsApi } from "@/lib/client/api";
import { getTranslator } from "@/lib/client/i18n";
import { useMaildockPreferences } from "@/lib/client/preferences";
import type { ContactRecord } from "@/lib/v2-types";
import { CloseIcon } from "./Icons";

export interface RecipientChipInputHandle {
  commitPending: () => string[];
}

interface RecipientChipInputProps {
  values: string[];
  onChange: (next: string[]) => void;
  placeholder?: string;
  ariaLabel?: string;
  autoFocus?: boolean;
  disabled?: boolean;
}

const CHIP_EMAIL_RE = /^[^\s@<>()[\]\\,;:\r\n]+@[^\s@<>()[\]\\,;:\r\n]+\.[^\s@<>()[\]\\,;:\r\n]+$/;

function parseEmailToken(raw: string): { email: string; name?: string } | null {
  const trimmed = raw.trim();
  if (!trimmed || /[\r\n\0]/.test(trimmed)) return null;
  const angleMatch = trimmed.match(/^(.*?)<([^<>]+)>$/);
  const candidate = (angleMatch ? angleMatch[2] : trimmed)?.trim().toLowerCase() ?? "";
  if (!CHIP_EMAIL_RE.test(candidate)) return null;
  const name = angleMatch?.[1]?.replace(/["<>]/g, "").trim();
  return { email: candidate, ...(name ? { name } : {}) };
}

export const RecipientChipInput = forwardRef<RecipientChipInputHandle, RecipientChipInputProps>(
  function RecipientChipInput(
    { values, onChange, placeholder, ariaLabel, autoFocus, disabled },
    ref
  ) {
    const { locale } = useMaildockPreferences();
    const tr = getTranslator(locale);

    const [inputText, setInputText] = useState("");
    const [focused, setFocused] = useState(false);
    const [suggestions, setSuggestions] = useState<ContactRecord[]>([]);
    const [highlightIdx, setHighlightIdx] = useState(0);
    const [invalidHint, setInvalidHint] = useState<string | null>(null);
    const [knownNames, setKnownNames] = useState<Record<string, string>>({});

    const inputRef = useRef<HTMLInputElement>(null);

    const addEmails = (
      rawTokens: string[],
      extraNames: Record<string, string> = {}
    ): { next: string[]; allValid: boolean } => {
      const existingLower = new Set(values.map((v) => v.trim().toLowerCase()));
      const next = [...values];
      const nameUpdates: Record<string, string> = { ...extraNames };
      let allValid = true;

      for (const token of rawTokens) {
        const cleaned = token.trim();
        if (!cleaned) continue;
        const parsed = parseEmailToken(cleaned);
        if (!parsed) {
          allValid = false;
          continue;
        }
        if (parsed.name) {
          nameUpdates[parsed.email] = parsed.name;
        }
        if (!existingLower.has(parsed.email)) {
          existingLower.add(parsed.email);
          next.push(parsed.email);
        }
      }

      if (Object.keys(nameUpdates).length > 0) {
        setKnownNames((prev) => ({ ...prev, ...nameUpdates }));
      }
      if (next.length !== values.length) {
        onChange(next);
      }
      return { next, allValid };
    };

    useImperativeHandle(ref, () => ({
      commitPending: () => {
        const raw = inputText.trim();
        if (!raw) return values;
        const tokens = raw.split(/[,;，；\s]+/).filter(Boolean);
        const { next, allValid } = addEmails(tokens);
        if (allValid) {
          setInputText("");
          setInvalidHint(null);
          return next;
        }
        return values;
      },
    }));

    // Debounced contact fuzzy search while focused
    useEffect(() => {
      if (!focused || disabled) return;
      let active = true;
      const timer = setTimeout(() => {
        searchContactsApi(inputText, 12)
          .then((list) => {
            if (!active) return;
            const selectedSet = new Set(values.map((v) => v.toLowerCase()));
            const filtered = list.filter((c) => !selectedSet.has(c.email.toLowerCase()));
            setSuggestions(filtered);
            setHighlightIdx(0);
            if (list.length > 0) {
              const map: Record<string, string> = {};
              for (const c of list) {
                if (c.displayName) map[c.email.toLowerCase()] = c.displayName;
              }
              if (Object.keys(map).length > 0) {
                setKnownNames((prev) => ({ ...prev, ...map }));
              }
            }
          })
          .catch(() => {
            if (active) setSuggestions([]);
          });
      }, 130);

      return () => {
        active = false;
        clearTimeout(timer);
      };
    }, [disabled, focused, inputText, values]);

    const commitInputTokens = (raw: string): boolean => {
      const trimmed = raw.trim();
      if (!trimmed) {
        setInputText("");
        setInvalidHint(null);
        return true;
      }
      const tokens = trimmed.split(/[,;，；]+/).filter(Boolean);
      const { allValid } = addEmails(tokens);
      if (allValid) {
        setInputText("");
        setInvalidHint(null);
        return true;
      }
      setInvalidHint(tr("compose.chipInvalidEmail"));
      return false;
    };

    const selectSuggestion = (contact: ContactRecord) => {
      addEmails([contact.email], contact.displayName ? { [contact.email.toLowerCase()]: contact.displayName } : {});
      setInputText("");
      setInvalidHint(null);
      setSuggestions((prev) => prev.filter((item) => item.email !== contact.email));
      inputRef.current?.focus();
    };

    const handleKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
      if (e.key === "ArrowDown" && suggestions.length > 0) {
        e.preventDefault();
        setHighlightIdx((idx) => (idx + 1) % suggestions.length);
        return;
      }
      if (e.key === "ArrowUp" && suggestions.length > 0) {
        e.preventDefault();
        setHighlightIdx((idx) => (idx - 1 + suggestions.length) % suggestions.length);
        return;
      }
      if (e.key === "Escape") {
        if (e.nativeEvent.isComposing) return;
        if (suggestions.length > 0) {
          e.preventDefault();
          e.stopPropagation();
          setSuggestions([]);
        }
        return;
      }

      // Cmd/Ctrl+Enter should commit any valid pending email and let parent submit
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        if (inputText.trim()) {
          commitInputTokens(inputText);
        }
        return;
      }

      if (e.key === "Enter") {
        e.preventDefault();
        const highlighted = suggestions[highlightIdx];
        if (highlighted && inputText.trim() && !parseEmailToken(inputText)) {
          selectSuggestion(highlighted);
          return;
        }
        if (inputText.trim()) {
          commitInputTokens(inputText);
        } else if (highlighted) {
          selectSuggestion(highlighted);
        }
        return;
      }

      if (e.key === "," || e.key === "，" || e.key === ";" || e.key === "；") {
        e.preventDefault();
        if (inputText.trim()) {
          commitInputTokens(inputText);
        }
        return;
      }

      if (e.key === "Tab" && inputText.trim()) {
        if (commitInputTokens(inputText)) {
          e.preventDefault();
        }
        return;
      }

      if (e.key === "Backspace" && !inputText && values.length > 0) {
        e.preventDefault();
        onChange(values.slice(0, -1));
      }
    };

    const handlePaste = (e: ClipboardEvent<HTMLInputElement>) => {
      const pasted = e.clipboardData?.getData("text/plain");
      if (!pasted) return;
      if (/[,;，；\n\r]/.test(pasted)) {
        e.preventDefault();
        const tokens = pasted.split(/[,;，；\r\n]+/).filter(Boolean);
        const { allValid } = addEmails(tokens);
        if (!allValid) {
          setInvalidHint(tr("compose.chipInvalidEmail"));
        } else {
          setInvalidHint(null);
        }
      }
    };

    const showDropdown = focused && suggestions.length > 0 && !disabled;

    return (
      <div className="relative flex-1">
        <div
          onClick={() => inputRef.current?.focus()}
          className="flex min-h-[34px] flex-wrap items-center gap-1.5 rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] px-2 py-1 transition focus-within:border-[var(--md-accent)] focus-within:ring-2 focus-within:ring-[var(--md-accent)]/20"
        >
          {values.map((addr) => {
            const label = knownNames[addr.toLowerCase()];
            return (
              <span
                key={addr}
                title={addr}
                className="inline-flex max-w-[240px] items-center gap-1 rounded-full border border-[var(--md-border)] bg-[var(--md-selected)] px-2.5 py-0.5 text-[12px] font-medium text-[var(--md-text)]"
              >
                <span className="truncate">
                  {label ? `${label} <${addr}>` : addr}
                </span>
                {!disabled && (
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onChange(values.filter((v) => v !== addr));
                    }}
                    aria-label={`${tr("compose.chipRemove")} ${addr}`}
                    className="md-hit-target inline-flex h-5 w-5 items-center justify-center rounded-full text-[var(--md-text-3)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-danger-text)]"
                  >
                    <CloseIcon className="h-3 w-3" />
                  </button>
                )}
              </span>
            );
          })}

          <input
            ref={inputRef}
            type="text"
            value={inputText}
            disabled={disabled}
            autoFocus={autoFocus}
            aria-label={ariaLabel}
            placeholder={values.length === 0 ? placeholder : ""}
            onFocus={() => setFocused(true)}
            onBlur={() => {
              setFocused(false);
              if (inputText.trim()) {
                commitInputTokens(inputText);
              } else {
                setInvalidHint(null);
              }
            }}
            onChange={(e) => {
              setInputText(e.target.value);
              if (invalidHint) setInvalidHint(null);
            }}
            onKeyDown={handleKeyDown}
            onPaste={handlePaste}
            className="min-w-[140px] flex-1 bg-transparent py-0.5 text-[13px] text-[var(--md-text)] outline-none focus-visible:outline-none placeholder:text-[var(--md-text-3)]"
          />
        </div>

        {invalidHint && (
          <div className="mt-1 text-[11px] text-[var(--md-danger-text)]">{invalidHint}</div>
        )}

        {showDropdown && (
          <div
            role="listbox"
            style={{ boxShadow: "var(--md-shadow-popover)" }}
            className="absolute left-0 right-0 top-full z-40 mt-1 max-h-56 overflow-y-auto rounded-xl border border-[var(--md-border)] bg-[var(--md-surface)] p-1"
          >
            {suggestions.map((contact, idx) => {
              const active = idx === highlightIdx;
              const initial = (contact.displayName || contact.email).charAt(0).toUpperCase();
              return (
                <button
                  key={contact.id}
                  type="button"
                  role="option"
                  aria-selected={active}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    selectSuggestion(contact);
                  }}
                  onMouseEnter={() => setHighlightIdx(idx)}
                  className={`flex w-full items-center justify-between gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12px] transition ${
                    active
                      ? "bg-[var(--md-selected)] text-[var(--md-text)]"
                      : "text-[var(--md-text-2)] hover:bg-[var(--md-hover)]"
                  }`}
                >
                  <div className="flex min-w-0 items-center gap-2">
                    <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--md-surface-2)] text-[11px] font-semibold text-[var(--md-accent)]">
                      {initial}
                    </span>
                    <div className="min-w-0">
                      <div className="truncate font-medium text-[var(--md-text)]">
                        {contact.displayName || contact.email}
                      </div>
                      {contact.displayName && (
                        <div className="truncate text-[11px] text-[var(--md-text-3)]">
                          {contact.email}
                        </div>
                      )}
                    </div>
                  </div>
                  <span className="shrink-0 tabular-nums text-[0.6875rem] text-[var(--md-text-3)]">
                    {contact.hitCount} {tr("compose.chipHitsSuffix")}
                  </span>
                </button>
              );
            })}
          </div>
        )}
      </div>
    );
  }
);
