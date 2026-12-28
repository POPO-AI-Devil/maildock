"use client";

import { getTranslator, type I18nKey } from "@/lib/client/i18n";
import { useMaildockPreferences } from "@/lib/client/preferences";
import { CloseIcon, KeyboardIcon } from "./Icons";

const SHORTCUTS: Array<{ keys: string[]; labelKey: I18nKey; groupKey: I18nKey }> = [
  { groupKey: "shortcuts.group.nav", keys: ["j", "k"], labelKey: "shortcuts.item.jk" },
  { groupKey: "shortcuts.group.nav", keys: ["/"], labelKey: "shortcuts.item.slash" },
  { groupKey: "shortcuts.group.nav", keys: ["0"], labelKey: "shortcuts.item.zero" },
  { groupKey: "shortcuts.group.nav", keys: ["1", "2", "3"], labelKey: "shortcuts.item.nums" },
  { groupKey: "shortcuts.group.mail", keys: ["e"], labelKey: "shortcuts.item.e" },
  { groupKey: "shortcuts.group.mail", keys: ["s"], labelKey: "shortcuts.item.s" },
  { groupKey: "shortcuts.group.mail", keys: ["u"], labelKey: "shortcuts.item.u" },
  { groupKey: "shortcuts.group.mail", keys: ["#"], labelKey: "shortcuts.item.hash" },
  { groupKey: "shortcuts.group.compose", keys: ["c"], labelKey: "shortcuts.item.c" },
  { groupKey: "shortcuts.group.compose", keys: ["r"], labelKey: "shortcuts.item.r" },
  {
    groupKey: "shortcuts.group.compose",
    keys: ["⌘ / Ctrl + Enter"],
    labelKey: "shortcuts.item.send",
  },
  { groupKey: "shortcuts.group.general", keys: [","], labelKey: "shortcuts.item.comma" },
  { groupKey: "shortcuts.group.general", keys: ["?"], labelKey: "shortcuts.item.question" },
  { groupKey: "shortcuts.group.general", keys: ["Esc"], labelKey: "shortcuts.item.esc" },
];

export function ShortcutsModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  const { locale } = useMaildockPreferences();
  const tr = getTranslator(locale);

  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="shortcuts-modal-title"
        style={{ boxShadow: "var(--md-shadow-modal)" }}
        className="w-full max-w-xl overflow-hidden rounded-[22px] border border-[var(--md-border)] bg-[var(--md-surface)]"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[var(--md-border)] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <KeyboardIcon className="h-4 w-4 text-[var(--md-accent)]" />
            <h2 id="shortcuts-modal-title" className="text-[0.9375rem] font-semibold tracking-apple">
              {tr("shortcuts.title")}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] text-[var(--md-text-3)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-text)] md:min-h-[32px] md:min-w-[32px]"
            aria-label={tr("common.close")}
          >
            <CloseIcon className="h-4 w-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 gap-2.5 bg-[var(--md-grouped)] p-5 sm:grid-cols-2">
          {SHORTCUTS.map((item) => (
            <div
              key={item.labelKey}
              className="flex items-center justify-between gap-3 rounded-[14px] border border-[var(--md-border)] bg-[var(--md-surface)] px-3.5 py-2.5"
            >
              <div className="min-w-0">
                <div className="text-[0.6875rem] text-[var(--md-text-3)]">{tr(item.groupKey)}</div>
                <div className="truncate text-[0.8125rem] font-medium text-[var(--md-text)]">
                  {tr(item.labelKey)}
                </div>
              </div>
              <div className="flex shrink-0 items-center gap-1">
                {item.keys.map((k) => (
                  <kbd
                    key={k}
                    className="rounded-[6px] border border-[var(--md-border)] bg-[var(--md-bg)] px-1.5 py-0.5 text-[0.6875rem] font-mono font-semibold text-[var(--md-text)]"
                  >
                    {k}
                  </kbd>
                ))}
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
