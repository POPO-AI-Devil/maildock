"use client";

import { Keyboard, X } from "lucide-react";

const SHORTCUTS: Array<{ keys: string[]; label: string; group: string }> = [
  { group: "导航与视图", keys: ["j", "k"], label: "向下 / 向上切换邮件" },
  { group: "导航与视图", keys: ["/"], label: "聚焦全局跨账号搜索框" },
  { group: "导航与视图", keys: ["0"], label: "切换至「统一收件箱」" },
  { group: "导航与视图", keys: ["1", "2", "3"], label: "快速筛选第 1 / 2 / 3 个邮箱账号" },
  { group: "邮件处理", keys: ["e"], label: "归档当前邮件（Gmail 自动移除收件箱标签）" },
  { group: "邮件处理", keys: ["s"], label: "切换星标" },
  { group: "邮件处理", keys: ["u"], label: "切换已读 / 未读" },
  { group: "邮件处理", keys: ["#"], label: "移至回收站" },
  { group: "写信与回复", keys: ["c"], label: "打开写新邮件窗口" },
  { group: "写信与回复", keys: ["r"], label: "聚焦快捷回复栏" },
  { group: "写信与回复", keys: ["⌘ / Ctrl + Enter"], label: "立即发送邮件或快捷回复" },
  { group: "通用", keys: ["?"], label: "打开 / 关闭此快捷键说明" },
  { group: "通用", keys: ["Esc"], label: "关闭弹窗或退出当前聚焦" },
];

export function ShortcutsModal({
  open,
  onClose,
}: {
  open: boolean;
  onClose: () => void;
}) {
  if (!open) return null;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        className="w-full max-w-xl rounded-xl border border-[var(--md-border)] bg-[var(--md-surface)] shadow-2xl overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[var(--md-border)] px-5 py-3.5">
          <div className="flex items-center gap-2">
            <Keyboard className="h-4 w-4 text-[var(--md-selected-border)]" />
            <h2 className="text-[15px] font-semibold">键盘效率快捷键</h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="rounded-md p-1 text-[var(--md-text-muted)] hover:bg-[var(--md-surface-subtle)] hover:text-[var(--md-text)]"
            aria-label="关闭"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="grid grid-cols-1 gap-2 p-5 sm:grid-cols-2">
          {SHORTCUTS.map((item) => (
            <div
              key={item.label}
              className="flex items-center justify-between gap-3 rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] px-3 py-2"
            >
              <div className="min-w-0">
                <div className="text-[11px] text-[var(--md-text-muted)]">{item.group}</div>
                <div className="text-[13px] font-medium truncate">{item.label}</div>
              </div>
              <div className="flex items-center gap-1 shrink-0">
                {item.keys.map((k) => (
                  <kbd
                    key={k}
                    className="rounded border border-[var(--md-border)] bg-[var(--md-surface)] px-1.5 py-0.5 text-[11px] font-mono font-semibold text-[var(--md-text)]"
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
