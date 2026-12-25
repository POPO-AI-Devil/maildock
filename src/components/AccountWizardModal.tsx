"use client";

import { useState } from "react";
import {
  CheckCircle2,
  Eye,
  EyeOff,
  Loader2,
  RefreshCw,
  ShieldCheck,
  Trash2,
  X,
} from "lucide-react";
import {
  ACCOUNT_BADGE_PALETTE,
  type AccountBadgeColorKey,
  type MailProviderId,
  type MailProviderPreset,
  type SecurityMode,
} from "@/lib/presets";
import {
  createAccountApi,
  deleteAccountApi,
  testAccountApi,
  updateAccountApi,
  type ClientAccount,
} from "@/lib/client/api";
import { AccountBadge, AccountDot } from "./AccountBadge";

interface AccountWizardModalProps {
  open: boolean;
  onClose: () => void;
  presets: MailProviderPreset[];
  accounts: ClientAccount[];
  initialEditAccount?: ClientAccount | null;
  isDark: boolean;
  onSaved: () => Promise<void>;
}

export function AccountWizardModal(props: AccountWizardModalProps) {
  if (!props.open) return null;
  const formKey = props.initialEditAccount?.id ?? "new-account";
  return <AccountWizardContent key={formKey} {...props} />;
}

function AccountWizardContent({
  onClose,
  presets,
  accounts,
  initialEditAccount,
  isDark,
  onSaved,
}: AccountWizardModalProps) {
  const initialPreset = presets.find((p) => p.id === (initialEditAccount?.provider ?? "163")) ?? presets[0];

  const [editingId, setEditingId] = useState<string | null>(initialEditAccount?.id ?? null);
  const [provider, setProvider] = useState<MailProviderId>(initialEditAccount?.provider ?? "163");
  const [email, setEmail] = useState(initialEditAccount?.email ?? "");
  const [displayName, setDisplayName] = useState(initialEditAccount?.displayName ?? "");
  const [username, setUsername] = useState(initialEditAccount?.username ?? "");
  const [secret, setSecret] = useState("");
  const [showSecret, setShowSecret] = useState(false);
  const [badgeColor, setBadgeColor] = useState<AccountBadgeColorKey>(
    initialEditAccount?.badgeColor ?? initialPreset?.defaultColorKey ?? "emerald"
  );
  const [imapHost, setImapHost] = useState(
    initialEditAccount?.imapHost ?? initialPreset?.imapHost ?? "imap.163.com"
  );
  const [imapPort, setImapPort] = useState(
    initialEditAccount?.imapPort ?? initialPreset?.imapPort ?? 993
  );
  const [imapSecurity, setImapSecurity] = useState<SecurityMode>(
    initialEditAccount?.imapSecurity ?? initialPreset?.imapSecurity ?? "tls"
  );
  const [smtpHost, setSmtpHost] = useState(
    initialEditAccount?.smtpHost ?? initialPreset?.smtpHost ?? "smtp.163.com"
  );
  const [smtpPort, setSmtpPort] = useState(
    initialEditAccount?.smtpPort ?? initialPreset?.smtpPort ?? 465
  );
  const [smtpSecurity, setSmtpSecurity] = useState<SecurityMode>(
    initialEditAccount?.smtpSecurity ?? initialPreset?.smtpSecurity ?? "tls"
  );
  const [showAdvanced, setShowAdvanced] = useState(initialEditAccount?.provider === "custom");

  const [busy, setBusy] = useState<"save" | "verify" | "test" | "delete" | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const activePreset = presets.find((p) => p.id === provider) ?? presets[0];

  const applyPreset = (id: MailProviderId) => {
    const p = presets.find((item) => item.id === id);
    setProvider(id);
    if (!p) return;
    setBadgeColor(p.defaultColorKey);
    setImapHost(p.imapHost);
    setImapPort(p.imapPort);
    setImapSecurity(p.imapSecurity);
    setSmtpHost(p.smtpHost);
    setSmtpPort(p.smtpPort);
    setSmtpSecurity(p.smtpSecurity);
    if (id === "custom") setShowAdvanced(true);
  };

  const resetForCreate = () => {
    setEditingId(null);
    setEmail("");
    setDisplayName("");
    setUsername("");
    setSecret("");
    setShowSecret(false);
    setShowAdvanced(false);
    setError(null);
    setNotice(null);
    applyPreset("163");
  };

  const loadAccountForEdit = (acc: ClientAccount) => {
    setEditingId(acc.id);
    setProvider(acc.provider);
    setEmail(acc.email);
    setDisplayName(acc.displayName);
    setUsername(acc.username);
    setSecret("");
    setBadgeColor(acc.badgeColor);
    setImapHost(acc.imapHost);
    setImapPort(acc.imapPort);
    setImapSecurity(acc.imapSecurity);
    setSmtpHost(acc.smtpHost);
    setSmtpPort(acc.smtpPort);
    setSmtpSecurity(acc.smtpSecurity);
    setShowAdvanced(acc.provider === "custom");
    setError(null);
    setNotice(null);
  };

  const handleSubmit = async (verifyBeforeSave: boolean) => {
    setError(null);
    setNotice(null);
    setBusy(verifyBeforeSave ? "verify" : "save");

    try {
      if (editingId) {
        const candidatePayload = {
          displayName: displayName.trim() || email.split("@")[0],
          username: username.trim() || email.trim(),
          ...(secret.trim() ? { secret: secret.trim() } : {}),
          badgeColor,
          imapHost: imapHost.trim(),
          imapPort: Number(imapPort),
          imapSecurity,
          smtpHost: smtpHost.trim(),
          smtpPort: Number(smtpPort),
          smtpSecurity,
        };
        if (verifyBeforeSave) {
          // Test candidate credentials/settings BEFORE overwriting saved account
          await testAccountApi(editingId, candidatePayload);
          await updateAccountApi(editingId, candidatePayload);
          setNotice("连接测试通过，账号设置已更新。");
        } else {
          await updateAccountApi(editingId, candidatePayload);
          setNotice("账号设置已保存。");
        }
        await onSaved();
      } else {
        await createAccountApi({
          provider,
          email: email.trim(),
          displayName: displayName.trim() || undefined,
          username: username.trim() || undefined,
          secret: secret.trim(),
          badgeColor,
          imapHost: imapHost.trim(),
          imapPort: Number(imapPort),
          imapSecurity,
          smtpHost: smtpHost.trim(),
          smtpPort: Number(smtpPort),
          smtpSecurity,
          verifyConnection: verifyBeforeSave,
        });
        await onSaved();
        onClose();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : "操作失败");
    } finally {
      setBusy(null);
    }
  };

  const handleTestExisting = async (id: string) => {
    setError(null);
    setNotice(null);
    setBusy("test");
    try {
      const res = await testAccountApi(id);
      setNotice(`连接成功！IMAP 发现 ${res.imap?.foldersCount ?? 0} 个文件夹，SMTP 验证通过。`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "连接测试失败");
    } finally {
      setBusy(null);
    }
  };

  const handleDeleteExisting = async (id: string, targetEmail: string) => {
    if (!window.confirm(`确定移除邮箱 ${targetEmail}？这会清理本地缓存邮件与 FTS5 索引。`)) {
      return;
    }
    setError(null);
    setBusy("delete");
    try {
      await deleteAccountApi(id);
      await onSaved();
      if (editingId === id) {
        resetForCreate();
      }
      setNotice(`已移除账号 ${targetEmail}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : "删除账号失败");
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4 backdrop-blur-[1px]"
      onClick={onClose}
    >
      <div
        className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-xl border border-[var(--md-border)] bg-[var(--md-surface)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--md-border)] px-5 py-3.5">
          <div className="flex items-center gap-3">
            <h2 className="text-[15px] font-semibold">
              {editingId ? "编辑邮箱账号" : "添加邮箱向导"}
            </h2>
            {editingId && (
              <button
                type="button"
                onClick={resetForCreate}
                className="rounded-md border border-[var(--md-border)] px-2 py-0.5 text-[12px] text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-subtle)]"
              >
                + 切换到添加新邮箱
              </button>
            )}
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

        <div className="flex-1 overflow-y-auto p-5 space-y-5">
          {/* Existing accounts quick management bar */}
          {accounts.length > 0 && (
            <div className="rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] p-3">
              <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-[var(--md-text-muted)]">
                已配置账号（点击切换编辑或测试连接）
              </div>
              <div className="flex flex-wrap gap-2">
                {accounts.map((acc) => {
                  const isEditing = editingId === acc.id;
                  return (
                    <div
                      key={acc.id}
                      className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[12px] ${
                        isEditing
                          ? "border-[var(--md-selected-border)] bg-[var(--md-selected-bg)]"
                          : "border-[var(--md-border)] bg-[var(--md-surface)]"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => loadAccountForEdit(acc)}
                        className="flex items-center gap-1.5 font-medium"
                      >
                        <AccountDot colorKey={acc.badgeColor} isDark={isDark} size={8} />
                        <span>{acc.email}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleTestExisting(acc.id)}
                        disabled={busy !== null}
                        title="测试连接"
                        className="rounded p-0.5 text-[var(--md-text-muted)] hover:text-[var(--md-selected-border)]"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteExisting(acc.id, acc.email)}
                        disabled={busy !== null}
                        title="删除账号"
                        className="rounded p-0.5 text-[var(--md-text-muted)] hover:text-rose-500"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Top provider cards */}
          {!editingId && (
            <div>
              <div className="mb-2 text-[12px] font-medium text-[var(--md-text-secondary)]">
                1. 选择邮箱服务商（自动匹配加密服务器与防撞色徽章）
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                {presets.map((p) => {
                  const active = provider === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => applyPreset(p.id)}
                      className={`flex flex-col items-start gap-1 rounded-lg border px-3 py-2.5 text-left transition ${
                        active
                          ? "border-[var(--md-selected-border)] bg-[var(--md-selected-bg)]"
                          : "border-[var(--md-border)] bg-[var(--md-bg)] hover:bg-[var(--md-surface-subtle)]"
                      }`}
                    >
                      <div className="flex w-full items-center justify-between">
                        <span className="text-[13px] font-semibold">{p.label}</span>
                        <AccountDot colorKey={p.defaultColorKey} isDark={isDark} size={8} />
                      </div>
                      <span className="line-clamp-1 text-[11px] text-[var(--md-text-muted)]">
                        {p.imapHost || "手动填写服务器"}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Main 2-column Wizard Body */}
          <div className="grid grid-cols-1 gap-5 lg:grid-cols-12">
            {/* Left Form */}
            <div className="space-y-3.5 lg:col-span-7">
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span className="text-[12px] font-medium text-[var(--md-text-secondary)]">
                    邮箱地址 *
                  </span>
                  <input
                    type="email"
                    value={email}
                    disabled={Boolean(editingId)}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@163.com"
                    className="w-full rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] px-3 py-2 text-[13px] outline-none focus:border-[var(--md-selected-border)] disabled:opacity-60"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-[12px] font-medium text-[var(--md-text-secondary)]">
                    显示名称
                  </span>
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="例如：网易工作邮箱"
                    className="w-full rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] px-3 py-2 text-[13px] outline-none focus:border-[var(--md-selected-border)]"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-[12px] font-medium text-[var(--md-text-secondary)]">
                  {editingId ? "授权码 / 应用专用密码（留空则保持原密码不变）" : "授权码 / 应用专用密码 *"}
                </span>
                <div className="relative">
                  <input
                    type={showSecret ? "text" : "password"}
                    autoComplete="new-password"
                    value={secret}
                    onChange={(e) => setSecret(e.target.value)}
                    placeholder={editingId ? "留空保持不变" : "填入 16 位授权码或应用专用密码"}
                    className="w-full rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] px-3 py-2 pr-9 text-[13px] outline-none focus:border-[var(--md-selected-border)]"
                  />
                  <button
                    type="button"
                    onClick={() => setShowSecret((v) => !v)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[var(--md-text-muted)] hover:text-[var(--md-text)]"
                    aria-label={showSecret ? "隐藏授权码" : "显示授权码"}
                  >
                    {showSecret ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </label>

              {/* Anti-collision color customization */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-medium text-[var(--md-text-secondary)]">
                    账号徽章颜色（防撞色标识）
                  </span>
                  <AccountBadge
                    label={displayName.trim() || email.trim() || activePreset?.shortLabel || "预览"}
                    colorKey={badgeColor}
                    isDark={isDark}
                  />
                </div>
                <div className="flex flex-wrap gap-2">
                  {ACCOUNT_BADGE_PALETTE.map((item) => {
                    const selected = badgeColor === item.key;
                    return (
                      <button
                        key={item.key}
                        type="button"
                        onClick={() => setBadgeColor(item.key)}
                        className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] font-medium transition ${
                          selected
                            ? "border-[var(--md-selected-border)] bg-[var(--md-selected-bg)]"
                            : "border-[var(--md-border)] bg-[var(--md-bg)] hover:bg-[var(--md-surface-subtle)]"
                        }`}
                      >
                        <AccountDot colorKey={item.key} isDark={isDark} size={8} />
                        <span>{item.label}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Server host/port settings */}
              <div>
                <button
                  type="button"
                  onClick={() => setShowAdvanced((v) => !v)}
                  className="text-[12px] font-medium text-[var(--md-selected-border)] hover:underline"
                >
                  {showAdvanced ? "收起服务器与端口配置 ▲" : "展开/微调 IMAP & SMTP 服务器配置 ▼"}
                </button>

                {showAdvanced && (
                  <div className="mt-2.5 grid grid-cols-1 gap-2.5 rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] p-3 sm:grid-cols-3">
                    <label className="block space-y-1 sm:col-span-1">
                      <span className="text-[11px] text-[var(--md-text-muted)]">登录用户名</span>
                      <input
                        type="text"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder="默认同邮箱"
                        className="w-full rounded border border-[var(--md-border)] bg-[var(--md-surface)] px-2 py-1.5 text-[12px]"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[11px] text-[var(--md-text-muted)]">IMAP 主机</span>
                      <input
                        type="text"
                        value={imapHost}
                        onChange={(e) => setImapHost(e.target.value)}
                        className="w-full rounded border border-[var(--md-border)] bg-[var(--md-surface)] px-2 py-1.5 text-[12px]"
                      />
                    </label>
                    <div className="grid grid-cols-2 gap-1.5">
                      <label className="block space-y-1">
                        <span className="text-[11px] text-[var(--md-text-muted)]">IMAP 端口</span>
                        <input
                          type="number"
                          value={imapPort}
                          onChange={(e) => setImapPort(Number(e.target.value))}
                          className="w-full rounded border border-[var(--md-border)] bg-[var(--md-surface)] px-2 py-1.5 text-[12px]"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-[11px] text-[var(--md-text-muted)]">加密</span>
                        <select
                          value={imapSecurity}
                          onChange={(e) => setImapSecurity(e.target.value as SecurityMode)}
                          className="w-full rounded border border-[var(--md-border)] bg-[var(--md-surface)] px-1.5 py-1.5 text-[12px]"
                        >
                          <option value="tls">TLS</option>
                          <option value="starttls">STARTTLS</option>
                        </select>
                      </label>
                    </div>

                    <div className="hidden sm:block" />
                    <label className="block space-y-1">
                      <span className="text-[11px] text-[var(--md-text-muted)]">SMTP 主机</span>
                      <input
                        type="text"
                        value={smtpHost}
                        onChange={(e) => setSmtpHost(e.target.value)}
                        className="w-full rounded border border-[var(--md-border)] bg-[var(--md-surface)] px-2 py-1.5 text-[12px]"
                      />
                    </label>
                    <div className="grid grid-cols-2 gap-1.5">
                      <label className="block space-y-1">
                        <span className="text-[11px] text-[var(--md-text-muted)]">SMTP 端口</span>
                        <input
                          type="number"
                          value={smtpPort}
                          onChange={(e) => setSmtpPort(Number(e.target.value))}
                          className="w-full rounded border border-[var(--md-border)] bg-[var(--md-surface)] px-2 py-1.5 text-[12px]"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-[11px] text-[var(--md-text-muted)]">加密</span>
                        <select
                          value={smtpSecurity}
                          onChange={(e) => setSmtpSecurity(e.target.value as SecurityMode)}
                          className="w-full rounded border border-[var(--md-border)] bg-[var(--md-surface)] px-1.5 py-1.5 text-[12px]"
                        >
                          <option value="tls">TLS</option>
                          <option value="starttls">STARTTLS</option>
                        </select>
                      </label>
                    </div>
                  </div>
                )}
              </div>
            </div>

            {/* Right 3-Step Auth Code Guide */}
            <div className="flex flex-col justify-between rounded-xl border border-[var(--md-border)] bg-[var(--md-sidebar)] p-4 lg:col-span-5">
              <div className="space-y-3">
                <div className="flex items-center justify-between">
                  <span className="text-[13px] font-semibold">
                    {activePreset?.label} 授权码获取指引
                  </span>
                  <AccountDot
                    colorKey={activePreset?.defaultColorKey ?? "slate"}
                    isDark={isDark}
                    size={8}
                  />
                </div>
                <p className="text-[12px] text-[var(--md-text-secondary)]">
                  {activePreset?.description}
                </p>
                <ol className="space-y-2.5 text-[12px] leading-relaxed">
                  {(activePreset?.authSteps ?? []).map((step, index) => (
                    <li key={step} className="flex items-start gap-2">
                      <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[var(--md-selected-border)] text-[10px] font-bold text-white">
                        {index + 1}
                      </span>
                      <span className="text-[var(--md-text)]">{step}</span>
                    </li>
                  ))}
                </ol>
              </div>

              <div className="mt-4 flex items-start gap-2 rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] p-2.5 text-[11px] text-[var(--md-text-secondary)]">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600" />
                <span>
                  所有凭据在本地使用 AES-256-GCM + AAD 加密保存，主密钥文件独立于数据库目录存储，并强制开启防 SSRF 地址校验。
                </span>
              </div>
            </div>
          </div>

          {error && (
            <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-3.5 py-2.5 text-[12px] text-rose-600 dark:text-rose-400">
              {error}
            </div>
          )}
          {notice && (
            <div className="flex items-center gap-2 rounded-lg border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-[12px] text-emerald-700 dark:text-emerald-400">
              <CheckCircle2 className="h-4 w-4 shrink-0" />
              <span>{notice}</span>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-end gap-2.5 border-t border-[var(--md-border)] px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[var(--md-border)] px-3.5 py-1.5 text-[13px] font-medium hover:bg-[var(--md-surface-subtle)]"
          >
            取消
          </button>
          <button
            type="button"
            disabled={busy !== null || !email.trim() || (!editingId && !secret.trim())}
            onClick={() => handleSubmit(false)}
            className="rounded-lg border border-[var(--md-border)] px-3.5 py-1.5 text-[13px] font-medium hover:bg-[var(--md-surface-subtle)] disabled:opacity-50"
          >
            {busy === "save" ? "保存中..." : "直接保存"}
          </button>
          <button
            type="button"
            disabled={busy !== null || !email.trim() || (!editingId && !secret.trim())}
            onClick={() => handleSubmit(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--md-primary-bg)] px-4 py-1.5 text-[13px] font-medium text-[var(--md-primary-text)] hover:bg-[var(--md-primary-hover)] disabled:opacity-50"
          >
            {busy === "verify" && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
            <span>{editingId ? "保存并测试连接" : "测试连接并保存"}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
