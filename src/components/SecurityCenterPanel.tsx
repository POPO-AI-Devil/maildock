"use client";

import { useCallback, useEffect, useState } from "react";
import {
  changePasswordApi,
  disableTotpApi,
  fetchOAuthStatusApi,
  fetchSecurityCenterStatusApi,
  revokeSessionApi,
  setupTotpApi,
  verifyTotpSetupApi,
  type ClientOAuthStatusResponse,
  type ClientSecurityCenterStatus,
} from "@/lib/client/api";
import { getTranslator } from "@/lib/client/i18n";
import { useMaildockPreferences } from "@/lib/client/preferences";
import type { AuthAuditEntry } from "@/lib/v2-types";
import {
  AlertTriangleIcon,
  CheckCircleIcon,
  CheckIcon,
  EyeIcon,
  EyeOffIcon,
  LoaderIcon,
  LockIcon,
  MailIcon,
  RefreshIcon,
  ShieldAlertIcon,
  ShieldCheckIcon,
  TrashIcon,
} from "./Icons";

function formatTimestamp(ms: number | null | undefined, locale: string): string {
  if (!ms) return "-";
  try {
    return new Intl.DateTimeFormat(locale === "en" ? "en-US" : "zh-CN", {
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(ms));
  } catch {
    return new Date(ms).toLocaleString();
  }
}

function formatAuditEventLabel(entry: AuthAuditEntry, locale: string): {
  label: string;
  tone: "ok" | "warn" | "danger" | "neutral";
} {
  const isEn = locale === "en";
  switch (entry.eventType) {
    case "login_success":
      return { label: isEn ? "Sign in" : "登录成功", tone: "ok" };
    case "login_failure":
      return { label: isEn ? "Auth failed" : "登录失败", tone: "danger" };
    case "login_rate_limited":
      return { label: isEn ? "Rate limited" : "触发防爆破限流", tone: "warn" };
    case "logout":
      return { label: isEn ? "Signed out" : "退出登录", tone: "neutral" };
    case "password_changed":
      return { label: isEn ? "Password updated" : "修改登录密码", tone: "ok" };
    case "password_change_failure":
      return { label: isEn ? "Password mismatch" : "改密校验失败", tone: "warn" };
    case "totp_setup_initiated":
      return { label: isEn ? "2FA setup started" : "发起 2FA 绑定", tone: "neutral" };
    case "totp_enabled":
      return { label: isEn ? "2FA enabled" : "开启两步验证", tone: "ok" };
    case "totp_disabled":
      return { label: isEn ? "2FA disabled" : "关闭两步验证", tone: "warn" };
    case "totp_enable_failure":
    case "totp_disable_failure":
      return { label: isEn ? "2FA check failed" : "2FA 校验失败", tone: "danger" };
    case "session_revoked":
      return { label: isEn ? "Session revoked" : "下线指定设备", tone: "warn" };
    case "sessions_revoked_all":
      return { label: isEn ? "Revoked other devices" : "下线全部其他设备", tone: "warn" };
    case "oauth_connected":
      return { label: isEn ? "OAuth2 connected" : "OAuth2 授权成功", tone: "ok" };
    case "oauth_csrf_blocked":
      return { label: isEn ? "OAuth2 CSRF blocked" : "拦截 OAuth2 CSRF", tone: "danger" };
    case "oauth_connect_failed":
      return { label: isEn ? "OAuth2 failed" : "OAuth2 授权失败", tone: "warn" };
    default:
      return { label: entry.eventType, tone: "neutral" };
  }
}

export function SecurityCenterPanel({
  authMode,
  username,
  onOpenAccounts,
}: {
  authMode: "local" | "online";
  username: string | null;
  onOpenAccounts?: () => void;
}) {
  const { locale } = useMaildockPreferences();
  const tr = getTranslator(locale);

  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [securityStatus, setSecurityStatus] = useState<ClientSecurityCenterStatus | null>(null);
  const [oauthStatus, setOauthStatus] = useState<ClientOAuthStatusResponse | null>(null);

  // Password change form state
  const [currentPassword, setCurrentPassword] = useState("");
  const [newPassword, setNewPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPasswords, setShowPasswords] = useState(false);
  const [pwdBusy, setPwdBusy] = useState(false);
  const [pwdNotice, setPwdNotice] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // TOTP setup / verify / disable state
  const [totpSetupData, setTotpSetupData] = useState<{
    secret: string;
    otpauthUri: string;
    qrSvg: string;
  } | null>(null);
  const [totpVerifyCode, setTotpVerifyCode] = useState("");
  const [recoveryCodesModal, setRecoveryCodesModal] = useState<string[] | null>(null);
  const [copiedRecovery, setCopiedRecovery] = useState(false);
  const [showDisableTotp, setShowDisableTotp] = useState(false);
  const [disablePassword, setDisablePassword] = useState("");
  const [disableCode, setDisableCode] = useState("");
  const [totpBusy, setTotpBusy] = useState(false);
  const [totpNotice, setTotpNotice] = useState<{ type: "ok" | "err"; text: string } | null>(null);

  // Sessions revocation state
  const [sessionBusyId, setSessionBusyId] = useState<string | null>(null);
  const [sessionNotice, setSessionNotice] = useState<{ type: "ok" | "err"; text: string } | null>(
    null
  );

  // OAuth guide expand state
  const [expandedGuide, setExpandedGuide] = useState<Record<string, boolean>>({});
  const [copiedCallback, setCopiedCallback] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const [sec, oauth] = await Promise.all([
        fetchSecurityCenterStatusApi(),
        fetchOAuthStatusApi(),
      ]);
      setSecurityStatus(sec);
      setOauthStatus(oauth);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : tr("security.loadError"));
    } finally {
      setLoading(false);
    }
  }, [tr]);

  useEffect(() => {
    let active = true;
    Promise.all([fetchSecurityCenterStatusApi(), fetchOAuthStatusApi()])
      .then(([sec, oauth]) => {
        if (!active) return;
        setSecurityStatus(sec);
        setOauthStatus(oauth);
        setLoadError(null);
      })
      .catch((err) => {
        if (!active) return;
        setLoadError(err instanceof Error ? err.message : tr("security.loadError"));
      })
      .finally(() => {
        if (!active) return;
        setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [tr]);

  const handleChangePassword = async (e: React.FormEvent) => {
    e.preventDefault();
    if (pwdBusy) return;
    setPwdNotice(null);

    if (newPassword.length < 12) {
      setPwdNotice({ type: "err", text: tr("security.passwordTooShort") });
      return;
    }
    if (newPassword !== confirmPassword) {
      setPwdNotice({ type: "err", text: tr("security.passwordMismatch") });
      return;
    }

    setPwdBusy(true);
    try {
      const res = await changePasswordApi(currentPassword, newPassword);
      setCurrentPassword("");
      setNewPassword("");
      setConfirmPassword("");
      setPwdNotice({
        type: "ok",
        text: `${tr("security.passwordUpdatedPrefix")} ${res.revokedOtherSessions} ${tr("security.passwordUpdatedSuffix")}`,
      });
      await loadAll();
    } catch (err) {
      setPwdNotice({
        type: "err",
        text: err instanceof Error ? err.message : tr("security.loadError"),
      });
    } finally {
      setPwdBusy(false);
    }
  };

  const handleStartTotpSetup = async () => {
    if (totpBusy) return;
    setTotpNotice(null);
    setTotpBusy(true);
    try {
      const res = await setupTotpApi();
      setTotpSetupData({
        secret: res.secret,
        otpauthUri: res.otpauthUri,
        qrSvg: res.qrSvg,
      });
      setTotpVerifyCode("");
    } catch (err) {
      setTotpNotice({
        type: "err",
        text: err instanceof Error ? err.message : tr("security.loadError"),
      });
    } finally {
      setTotpBusy(false);
    }
  };

  const handleVerifyTotpSetup = async (e: React.FormEvent) => {
    e.preventDefault();
    if (totpBusy) return;
    setTotpNotice(null);
    setTotpBusy(true);
    try {
      const normalizedCode = totpVerifyCode.replace(/\s+/g, "");
      const res = await verifyTotpSetupApi(normalizedCode);
      setTotpSetupData(null);
      setTotpVerifyCode("");
      setRecoveryCodesModal(res.recoveryCodes);
      setCopiedRecovery(false);
      await loadAll();
    } catch (err) {
      setTotpNotice({
        type: "err",
        text: err instanceof Error ? err.message : tr("security.loadError"),
      });
    } finally {
      setTotpBusy(false);
    }
  };

  const handleDisableTotp = async (e: React.FormEvent) => {
    e.preventDefault();
    if (totpBusy) return;
    setTotpNotice(null);
    setTotpBusy(true);
    try {
      await disableTotpApi(disablePassword, disableCode.trim());
      setDisablePassword("");
      setDisableCode("");
      setShowDisableTotp(false);
      setTotpNotice({ type: "ok", text: tr("security.totpDisabledNotice") });
      await loadAll();
    } catch (err) {
      setTotpNotice({
        type: "err",
        text: err instanceof Error ? err.message : tr("security.loadError"),
      });
    } finally {
      setTotpBusy(false);
    }
  };

  const handleRevokeSession = async (sessionId: string) => {
    if (sessionBusyId) return;
    setSessionNotice(null);
    setSessionBusyId(sessionId);
    try {
      const res = await revokeSessionApi(sessionId);
      setSessionNotice({
        type: "ok",
        text:
          sessionId === "others"
            ? `${tr("security.sessionsRevokedOthersPrefix")} ${res.revokedCount} ${tr("security.sessionsRevokedOthersSuffix")}`
            : tr("security.sessionsRevokedNotice"),
      });
      await loadAll();
    } catch (err) {
      setSessionNotice({
        type: "err",
        text: err instanceof Error ? err.message : tr("security.loadError"),
      });
    } finally {
      setSessionBusyId(null);
    }
  };

  const copyText = async (text: string, onDone: () => void) => {
    try {
      await navigator.clipboard.writeText(text);
      onDone();
    } catch {
      // Clipboard API unavailable in non-secure context
    }
  };

  if (loading && !securityStatus && !oauthStatus) {
    return (
      <div className="flex items-center gap-2 py-8 text-[12.5px] text-[var(--md-text-3)]">
        <LoaderIcon className="h-4 w-4" />
        <span>{tr("security.loading")}</span>
      </div>
    );
  }

  const isOnline = (securityStatus?.mode ?? authMode) === "online";

  return (
    <div className="space-y-5">
      {loadError && (
        <div
          style={{
            borderColor: "var(--md-danger-border)",
            backgroundColor: "var(--md-danger-bg)",
            color: "var(--md-danger-text)",
          }}
          className="flex items-center justify-between gap-2 rounded-xl border px-3.5 py-2.5 text-[12px]"
        >
          <span>{loadError}</span>
          <button
            type="button"
            onClick={() => void loadAll()}
            className="underline"
          >
            {tr("security.refreshBtn")}
          </button>
        </div>
      )}

      {/* 1. Security Status Overview */}
      <section className="md-inset-group p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheckIcon
              className="h-4 w-4 shrink-0"
              style={{ color: "var(--md-ok-icon)" }}
            />
            <h3 className="text-[0.84375rem] font-semibold text-[var(--md-text)]">
              {isOnline ? tr("security.statusOnlineHeading") : tr("security.statusLocalHeading")}
            </h3>
          </div>
          <div className="flex items-center gap-2">
            <span
              style={
                isOnline
                  ? {
                      borderColor: "var(--md-ok-border)",
                      backgroundColor: "var(--md-ok-bg)",
                      color: "var(--md-ok-text)",
                    }
                  : undefined
              }
              className="rounded-full border border-[var(--md-border)] px-2.5 py-0.5 text-[0.6875rem] font-semibold text-[var(--md-text-2)]"
            >
              {isOnline ? tr("security.badgeOnline") : tr("security.badgeLocal")}
            </span>
            <button
              type="button"
              onClick={() => void loadAll()}
              aria-label={tr("security.refreshBtn")}
              title={tr("security.refreshBtn")}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] text-[var(--md-text-3)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-text)] md:min-h-[28px] md:min-w-[28px]"
            >
              <RefreshIcon className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>

        {!isOnline ? (
          <p className="text-[12px] leading-relaxed text-[var(--md-text-2)]">
            {tr("security.statusLocalDesc")}
          </p>
        ) : (
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            <div className="rounded-lg border border-[var(--md-border-soft)] bg-[var(--md-surface)] px-3 py-2">
              <div className="text-[11px] text-[var(--md-text-3)]">{tr("security.metricUser")}</div>
              <div className="mt-0.5 truncate text-[12.5px] font-semibold text-[var(--md-text)]">
                {securityStatus?.authUsername ?? username ?? "-"}
              </div>
            </div>
            <div className="rounded-lg border border-[var(--md-border-soft)] bg-[var(--md-surface)] px-3 py-2">
              <div className="text-[11px] text-[var(--md-text-3)]">{tr("security.metricTotp")}</div>
              <div
                style={{
                  color: securityStatus?.totpEnabled ? "var(--md-ok-text)" : "var(--md-warn-text)",
                }}
                className="mt-0.5 text-[12.5px] font-semibold"
              >
                {securityStatus?.totpEnabled ? tr("common.enabled") : tr("common.disabled")}
              </div>
            </div>
            <div className="rounded-lg border border-[var(--md-border-soft)] bg-[var(--md-surface)] px-3 py-2">
              <div className="text-[11px] text-[var(--md-text-3)]">
                {tr("security.metricSessions")}
              </div>
              <div className="mt-0.5 text-[12.5px] font-semibold tabular-nums text-[var(--md-text)]">
                {securityStatus?.activeSessionsCount ?? 0}
              </div>
            </div>
            <div className="rounded-lg border border-[var(--md-border-soft)] bg-[var(--md-surface)] px-3 py-2">
              <div className="text-[11px] text-[var(--md-text-3)]">
                {tr("security.metricFailed24h")}
              </div>
              <div className="mt-0.5 text-[12.5px] font-semibold tabular-nums text-[var(--md-text)]">
                {securityStatus?.failedLoginCount24h ?? 0}
              </div>
            </div>
          </div>
        )}
      </section>

      {/* Online-Only Management Sections */}
      {isOnline && (
        <>
          {/* 2. Web Password Change */}
          <section className="md-inset-group p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <LockIcon className="h-4 w-4 text-[var(--md-accent)]" />
                <h3 className="text-[0.84375rem] font-semibold text-[var(--md-text)]">
                  {tr("security.passwordHeading")}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowPasswords((v) => !v)}
                aria-label={showPasswords ? tr("login.hidePassword") : tr("login.showPassword")}
                className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] text-[var(--md-text-3)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-text)] md:min-h-[28px] md:min-w-[28px]"
              >
                {showPasswords ? (
                  <EyeOffIcon className="h-3.5 w-3.5" />
                ) : (
                  <EyeIcon className="h-3.5 w-3.5" />
                )}
              </button>
            </div>
            <p className="text-[11.5px] leading-relaxed text-[var(--md-text-2)]">
              {tr("security.passwordDesc")}
            </p>

            {pwdNotice && (
              <div
                style={
                  pwdNotice.type === "ok"
                    ? {
                        borderColor: "var(--md-ok-border)",
                        backgroundColor: "var(--md-ok-bg)",
                        color: "var(--md-ok-text)",
                      }
                    : {
                        borderColor: "var(--md-danger-border)",
                        backgroundColor: "var(--md-danger-bg)",
                        color: "var(--md-danger-text)",
                      }
                }
                className="flex items-center gap-2 rounded-lg border px-3 py-2 text-[12px]"
              >
                {pwdNotice.type === "ok" ? (
                  <CheckCircleIcon className="h-4 w-4 shrink-0" />
                ) : (
                  <AlertTriangleIcon className="h-4 w-4 shrink-0" />
                )}
                <span>{pwdNotice.text}</span>
              </div>
            )}

            <form onSubmit={(e) => void handleChangePassword(e)} className="space-y-2.5">
              <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
                <label className="block space-y-1">
                  <span className="text-[11px] font-medium text-[var(--md-text-2)]">
                    {tr("security.currentPasswordLabel")}
                  </span>
                  <input
                    type={showPasswords ? "text" : "password"}
                    autoComplete="current-password"
                    required
                    value={currentPassword}
                    onChange={(e) => setCurrentPassword(e.target.value)}
                    className="w-full rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] px-2.5 py-1.5 text-[12.5px] text-[var(--md-text)] outline-none focus:border-[var(--md-accent)]"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] font-medium text-[var(--md-text-2)]">
                    {tr("security.newPasswordLabel")}
                  </span>
                  <input
                    type={showPasswords ? "text" : "password"}
                    autoComplete="new-password"
                    required
                    minLength={12}
                    value={newPassword}
                    onChange={(e) => setNewPassword(e.target.value)}
                    className="w-full rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] px-2.5 py-1.5 text-[12.5px] text-[var(--md-text)] outline-none focus:border-[var(--md-accent)]"
                  />
                </label>
                <label className="block space-y-1">
                  <span className="text-[11px] font-medium text-[var(--md-text-2)]">
                    {tr("security.confirmPasswordLabel")}
                  </span>
                  <input
                    type={showPasswords ? "text" : "password"}
                    autoComplete="new-password"
                    required
                    minLength={12}
                    value={confirmPassword}
                    onChange={(e) => setConfirmPassword(e.target.value)}
                    className="w-full rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] px-2.5 py-1.5 text-[12.5px] text-[var(--md-text)] outline-none focus:border-[var(--md-accent)]"
                  />
                </label>
              </div>
              <div className="flex justify-end">
                <button
                  type="submit"
                  disabled={pwdBusy || !currentPassword || !newPassword || !confirmPassword}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--md-primary)] px-3.5 py-1.5 text-[12px] font-medium text-[var(--md-primary-fg)] transition hover:bg-[var(--md-primary-hover)] disabled:opacity-50"
                >
                  {pwdBusy && <LoaderIcon className="h-3.5 w-3.5" />}
                  <span>
                    {pwdBusy ? tr("security.passwordSubmitting") : tr("security.passwordSubmit")}
                  </span>
                </button>
              </div>
            </form>
          </section>

          {/* 3. Two-Factor Authentication (TOTP) */}
          <section className="md-inset-group p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                {securityStatus?.totpEnabled ? (
                  <ShieldCheckIcon
                    className="h-4 w-4 shrink-0"
                    style={{ color: "var(--md-ok-icon)" }}
                  />
                ) : (
                  <ShieldAlertIcon
                    className="h-4 w-4 shrink-0"
                    style={{ color: "var(--md-warn-text)" }}
                  />
                )}
                <h3 className="text-[13.5px] font-semibold text-[var(--md-text)]">
                  {tr("security.totpHeading")}
                </h3>
              </div>
              <span
                style={
                  securityStatus?.totpEnabled
                    ? {
                        borderColor: "var(--md-ok-border)",
                        backgroundColor: "var(--md-ok-bg)",
                        color: "var(--md-ok-text)",
                      }
                    : {
                        borderColor: "var(--md-warn-border)",
                        backgroundColor: "var(--md-warn-bg)",
                        color: "var(--md-warn-text)",
                      }
                }
                className="rounded-full border px-2.5 py-0.5 text-[0.6875rem] font-semibold"
              >
                {securityStatus?.totpEnabled ? tr("common.enabled") : tr("common.disabled")}
              </span>
            </div>

            <p className="text-[11.5px] leading-relaxed text-[var(--md-text-2)]">
              {securityStatus?.totpEnabled
                ? tr("security.totpEnabledDesc")
                : tr("security.totpDisabledDesc")}
            </p>

            {totpNotice && (
              <div
                style={
                  totpNotice.type === "ok"
                    ? {
                        borderColor: "var(--md-ok-border)",
                        backgroundColor: "var(--md-ok-bg)",
                        color: "var(--md-ok-text)",
                      }
                    : {
                        borderColor: "var(--md-danger-border)",
                        backgroundColor: "var(--md-danger-bg)",
                        color: "var(--md-danger-text)",
                      }
                }
                className="flex items-center gap-2 rounded-lg border px-3 py-2 text-[12px]"
              >
                {totpNotice.type === "ok" ? (
                  <CheckCircleIcon className="h-4 w-4 shrink-0" />
                ) : (
                  <AlertTriangleIcon className="h-4 w-4 shrink-0" />
                )}
                <span>{totpNotice.text}</span>
              </div>
            )}

            {/* One-Time Recovery Codes Banner */}
            {recoveryCodesModal && (
              <div
                style={{
                  borderColor: "var(--md-warn-border)",
                  backgroundColor: "var(--md-warn-bg)",
                }}
                className="rounded-xl border p-4 space-y-3"
              >
                <div className="space-y-1">
                  <div
                    style={{ color: "var(--md-warn-text)" }}
                    className="text-[13px] font-semibold"
                  >
                    {tr("security.recoveryTitle")}
                  </div>
                  <p className="text-[11.5px] text-[var(--md-text-2)]">
                    {tr("security.recoveryDesc")}
                  </p>
                </div>
                <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {recoveryCodesModal.map((code) => (
                    <code
                      key={code}
                      className="rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] px-2.5 py-1.5 text-center font-mono text-[12px] font-semibold tabular-nums text-[var(--md-text)]"
                    >
                      {code}
                    </code>
                  ))}
                </div>
                <div className="flex flex-wrap items-center justify-end gap-2">
                  <button
                    type="button"
                    onClick={() =>
                      void copyText(recoveryCodesModal.join("\n"), () => setCopiedRecovery(true))
                    }
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] px-3 py-1.5 text-[12px] font-medium text-[var(--md-text)] hover:bg-[var(--md-hover)]"
                  >
                    {copiedRecovery && <CheckIcon className="h-3.5 w-3.5 text-[var(--md-ok-icon)]" />}
                    <span>
                      {copiedRecovery ? tr("security.recoveryCopied") : tr("security.recoveryCopyAll")}
                    </span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setRecoveryCodesModal(null)}
                    className="rounded-lg bg-[var(--md-primary)] px-3 py-1.5 text-[12px] font-medium text-[var(--md-primary-fg)] hover:bg-[var(--md-primary-hover)]"
                  >
                    {tr("security.recoveryDismiss")}
                  </button>
                </div>
              </div>
            )}

            {/* TOTP Disabled -> Setup & Verify Flow */}
            {!securityStatus?.totpEnabled && (
              <>
                {!totpSetupData ? (
                  <button
                    type="button"
                    disabled={totpBusy}
                    onClick={() => void handleStartTotpSetup()}
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] px-3.5 py-1.5 text-[12.5px] font-medium text-[var(--md-text)] transition hover:bg-[var(--md-hover)] disabled:opacity-50"
                  >
                    {totpBusy ? (
                      <LoaderIcon className="h-3.5 w-3.5" />
                    ) : (
                      <ShieldCheckIcon className="h-3.5 w-3.5 text-[var(--md-accent)]" />
                    )}
                    <span>
                      {totpBusy ? tr("security.totpSettingUp") : tr("security.totpEnableBtn")}
                    </span>
                  </button>
                ) : (
                  <div className="rounded-xl border border-[var(--md-border-soft)] bg-[var(--md-surface)] p-3.5 space-y-3">
                    <div className="flex flex-col gap-4 sm:flex-row sm:items-start">
                      <div className="shrink-0 self-center rounded-xl border border-[var(--md-border)] bg-white p-2 sm:self-start">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        <img
                          src={`data:image/svg+xml;charset=utf-8,${encodeURIComponent(totpSetupData.qrSvg)}`}
                          alt="TOTP QR Code"
                          width={148}
                          height={148}
                          className="block h-[148px] w-[148px]"
                        />
                      </div>
                      <div className="min-w-0 flex-1 space-y-2.5">
                        <div className="text-[12.5px] font-semibold text-[var(--md-text)]">
                          {tr("security.totpScanTitle")}
                        </div>
                        <p className="text-[11px] text-[var(--md-text-3)]">
                          {tr("security.totpLocalQrHint")}
                        </p>
                        <div className="space-y-1">
                          <div className="text-[11px] text-[var(--md-text-2)]">
                            {tr("security.totpManualKeyLabel")}
                          </div>
                          <code className="block break-all rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] px-2.5 py-1.5 font-mono text-[11.5px] text-[var(--md-text)]">
                            {totpSetupData.secret}
                          </code>
                        </div>
                        <form
                          onSubmit={(e) => void handleVerifyTotpSetup(e)}
                          className="space-y-2 pt-1"
                        >
                          <label className="block space-y-1">
                            <span className="text-[11.5px] font-medium text-[var(--md-text-2)]">
                              {tr("security.totpVerifyCodeLabel")}
                            </span>
                            <div className="flex gap-2">
                              <input
                                type="text"
                                inputMode="numeric"
                                maxLength={16}
                                required
                                value={totpVerifyCode}
                                onChange={(e) => setTotpVerifyCode(e.target.value)}
                                placeholder="123 456"
                                className="w-36 rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] px-3 py-1.5 text-center font-mono text-[14px] tracking-widest tabular-nums text-[var(--md-text)] outline-none focus:border-[var(--md-accent)]"
                              />
                              <button
                                type="submit"
                                disabled={
                                  totpBusy || totpVerifyCode.replace(/\s+/g, "").length < 6
                                }
                                className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--md-primary)] px-3.5 py-1.5 text-[12px] font-medium text-[var(--md-primary-fg)] hover:bg-[var(--md-primary-hover)] disabled:opacity-50"
                              >
                                {totpBusy && <LoaderIcon className="h-3.5 w-3.5" />}
                                <span>
                                  {totpBusy
                                    ? tr("security.totpVerifying")
                                    : tr("security.totpVerifyBtn")}
                                </span>
                              </button>
                              <button
                                type="button"
                                onClick={() => setTotpSetupData(null)}
                                className="rounded-lg border border-[var(--md-border)] px-2.5 py-1.5 text-[12px] text-[var(--md-text-2)] hover:bg-[var(--md-hover)]"
                              >
                                {tr("common.cancel")}
                              </button>
                            </div>
                          </label>
                        </form>
                      </div>
                    </div>
                  </div>
                )}
              </>
            )}

            {/* TOTP Enabled -> Remaining recovery count & Disable toggle */}
            {securityStatus?.totpEnabled && (
              <div className="space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                  <span className="text-[var(--md-text-2)]">
                    {tr("security.recoveryRemainingLabel")}{" "}
                    <strong className="tabular-nums text-[var(--md-text)]">
                      {securityStatus.recoveryCodesRemaining}
                    </strong>
                  </span>
                  <button
                    type="button"
                    onClick={() => {
                      setShowDisableTotp((v) => !v);
                      setTotpNotice(null);
                    }}
                    className="rounded-lg border border-[var(--md-border)] px-3 py-1 text-[11.5px] font-medium text-[var(--md-danger-text)] transition hover:bg-[var(--md-danger-bg)]"
                  >
                    {showDisableTotp ? tr("common.cancel") : tr("security.totpDisableToggle")}
                  </button>
                </div>

                {showDisableTotp && (
                  <form
                    onSubmit={(e) => void handleDisableTotp(e)}
                    className="rounded-xl border border-[var(--md-danger-border)] bg-[var(--md-surface)] p-3 space-y-2.5"
                  >
                    <p className="text-[11.5px] text-[var(--md-text-2)]">
                      {tr("security.totpDisableDesc")}
                    </p>
                    <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
                      <label className="block space-y-1">
                        <span className="text-[11px] font-medium text-[var(--md-text-2)]">
                          {tr("security.currentPasswordLabel")}
                        </span>
                        <input
                          type="password"
                          required
                          value={disablePassword}
                          onChange={(e) => setDisablePassword(e.target.value)}
                          className="w-full rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] px-2.5 py-1.5 text-[12.5px] text-[var(--md-text)]"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-[11px] font-medium text-[var(--md-text-2)]">
                          {tr("security.totpDisableCodeLabel")}
                        </span>
                        <input
                          type="text"
                          required
                          value={disableCode}
                          onChange={(e) => setDisableCode(e.target.value)}
                          placeholder="123456"
                          className="w-full rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] px-2.5 py-1.5 font-mono text-[12.5px] text-[var(--md-text)]"
                        />
                      </label>
                    </div>
                    <div className="flex justify-end">
                      <button
                        type="submit"
                        disabled={totpBusy || !disablePassword || !disableCode.trim()}
                        style={{
                          backgroundColor: "var(--md-danger-fill)",
                          color: "#ffffff",
                        }}
                        className="inline-flex min-h-[44px] items-center gap-1.5 rounded-[10px] px-3.5 py-1.5 text-[0.75rem] font-medium disabled:opacity-50 md:min-h-[32px]"
                      >
                        {totpBusy && <LoaderIcon className="h-3.5 w-3.5" />}
                        <span>
                          {totpBusy
                            ? tr("security.totpDisabling")
                            : tr("security.totpDisableConfirm")}
                        </span>
                      </button>
                    </div>
                  </form>
                )}
              </div>
            )}
          </section>

          {/* 4. Active Sessions & Devices */}
          <section className="md-inset-group p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[13.5px] font-semibold text-[var(--md-text)]">
                {tr("security.sessionsHeading")}
              </h3>
              {(securityStatus?.sessions.filter((s) => !s.isCurrent).length ?? 0) > 0 && (
                <button
                  type="button"
                  disabled={sessionBusyId !== null}
                  onClick={() => void handleRevokeSession("others")}
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--md-danger-text)] transition hover:bg-[var(--md-danger-bg)] disabled:opacity-50"
                >
                  <TrashIcon className="h-3.5 w-3.5" />
                  <span>
                    {sessionBusyId === "others"
                      ? tr("security.sessionsRevoking")
                      : tr("security.sessionsRevokeOthers")}
                  </span>
                </button>
              )}
            </div>

            {sessionNotice && (
              <div
                style={
                  sessionNotice.type === "ok"
                    ? {
                        borderColor: "var(--md-ok-border)",
                        backgroundColor: "var(--md-ok-bg)",
                        color: "var(--md-ok-text)",
                      }
                    : {
                        borderColor: "var(--md-danger-border)",
                        backgroundColor: "var(--md-danger-bg)",
                        color: "var(--md-danger-text)",
                      }
                }
                className="rounded-lg border px-3 py-2 text-[12px]"
              >
                {sessionNotice.text}
              </div>
            )}

            <div className="divide-y divide-[var(--md-border-soft)] rounded-xl border border-[var(--md-border-soft)] bg-[var(--md-surface)]">
              {!securityStatus?.sessions.length ? (
                <div className="px-3.5 py-4 text-center text-[12px] text-[var(--md-text-3)]">
                  {tr("security.sessionsEmpty")}
                </div>
              ) : (
                securityStatus.sessions.map((sess) => (
                  <div
                    key={sess.id}
                    className="flex items-center justify-between gap-3 px-3.5 py-2.5"
                  >
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2">
                        <span className="truncate text-[12.5px] font-medium text-[var(--md-text)]">
                          {sess.deviceLabel || sess.userAgent || sess.username}
                        </span>
                        {sess.isCurrent && (
                          <span
                            style={{
                              borderColor: "var(--md-ok-border)",
                              backgroundColor: "var(--md-ok-bg)",
                              color: "var(--md-ok-text)",
                            }}
                            className="shrink-0 rounded-full border px-2 py-0.5 text-[0.6875rem] font-semibold"
                          >
                            {tr("security.sessionsCurrentBadge")}
                          </span>
                        )}
                      </div>
                      <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-[var(--md-text-3)]">
                        <span>
                          {tr("security.sessionsIpPrefix")} {sess.ip || "direct"}
                        </span>
                        <span className="tabular-nums">
                          {tr("security.sessionsLastSeen")}{" "}
                          {formatTimestamp(sess.lastSeenAt, locale)}
                        </span>
                      </div>
                    </div>

                    {!sess.isCurrent && (
                      <button
                        type="button"
                        disabled={sessionBusyId !== null}
                        onClick={() => void handleRevokeSession(sess.id)}
                        className="shrink-0 rounded-lg border border-[var(--md-border)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--md-danger-text)] transition hover:bg-[var(--md-danger-bg)] disabled:opacity-50"
                      >
                        {sessionBusyId === sess.id
                          ? tr("security.sessionsRevoking")
                          : tr("security.sessionsRevokeOne")}
                      </button>
                    )}
                  </div>
                ))
              )}
            </div>
          </section>

          {/* 5. Recent Login & Security Audit Logs */}
          <section className="md-inset-group p-4 space-y-3">
            <h3 className="text-[13.5px] font-semibold text-[var(--md-text)]">
              {tr("security.auditHeading")}
            </h3>
            <div className="max-h-48 overflow-y-auto divide-y divide-[var(--md-border-soft)] rounded-xl border border-[var(--md-border-soft)] bg-[var(--md-surface)]">
              {!securityStatus?.recentAuditLogs.length ? (
                <div className="px-3.5 py-4 text-center text-[12px] text-[var(--md-text-3)]">
                  {tr("security.auditEmpty")}
                </div>
              ) : (
                securityStatus.recentAuditLogs.map((entry) => {
                  const badge = formatAuditEventLabel(entry, locale);
                  return (
                    <div
                      key={entry.id}
                      className="flex items-center justify-between gap-3 px-3 py-2 text-[11.5px]"
                    >
                      <div className="flex min-w-0 items-center gap-2">
                        <span
                          style={
                            badge.tone === "ok"
                              ? { color: "var(--md-ok-text)" }
                              : badge.tone === "warn"
                                ? { color: "var(--md-warn-text)" }
                                : badge.tone === "danger"
                                  ? { color: "var(--md-danger-text)" }
                                  : undefined
                          }
                          className="shrink-0 font-semibold text-[var(--md-text)]"
                        >
                          {badge.label}
                        </span>
                        {entry.detail && (
                          <span className="truncate text-[var(--md-text-3)]">{entry.detail}</span>
                        )}
                      </div>
                      <div className="flex shrink-0 items-center gap-2.5 text-[11px] text-[var(--md-text-3)] tabular-nums">
                        {entry.ip && <span>{entry.ip}</span>}
                        <span>{formatTimestamp(entry.createdAt, locale)}</span>
                      </div>
                    </div>
                  );
                })
              )}
            </div>
          </section>
        </>
      )}

      {/* 6. Optional Gmail / Outlook OAuth2 Integration (Shown in both online and local modes) */}
      <section className="md-inset-group p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <MailIcon className="h-4 w-4 text-[var(--md-accent)]" />
            <h3 className="text-[13.5px] font-semibold text-[var(--md-text)]">
              {tr("security.oauthHeading")}
            </h3>
          </div>
          {onOpenAccounts && (
            <button
              type="button"
              onClick={onOpenAccounts}
              className="text-[11.5px] font-medium text-[var(--md-accent)] hover:underline"
            >
              {tr("settings.system.manageAccounts")}
            </button>
          )}
        </div>
        <p className="text-[11.5px] leading-relaxed text-[var(--md-text-2)]">
          {tr("security.oauthDesc")}（{tr("security.oauthTokensEncryptedReady")}）
        </p>

        <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
          {(oauthStatus?.providers ?? []).map((p) => {
            const showGuide = Boolean(expandedGuide[p.provider]);
            return (
              <div
                key={p.provider}
                className="flex flex-col justify-between gap-2.5 rounded-xl border border-[var(--md-border-soft)] bg-[var(--md-surface)] p-3"
              >
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[13px] font-semibold text-[var(--md-text)]">{p.label}</span>
                  <span
                    style={
                      p.configured
                        ? {
                            borderColor: "var(--md-ok-border)",
                            backgroundColor: "var(--md-ok-bg)",
                            color: "var(--md-ok-text)",
                          }
                        : undefined
                    }
                    className="rounded-full border border-[var(--md-border)] px-2 py-0.5 text-[0.6875rem] font-semibold text-[var(--md-text-3)]"
                  >
                    {p.configured
                      ? tr("security.oauthConfiguredBadge")
                      : tr("security.oauthUnconfiguredBadge")}
                  </span>
                </div>

                <div className="flex flex-wrap items-center gap-2">
                  {p.configured ? (
                    <a
                      href={`/api/oauth/${p.provider}/start`}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--md-primary)] px-3 py-1.5 text-[12px] font-medium text-[var(--md-primary-fg)] transition hover:bg-[var(--md-primary-hover)]"
                    >
                      <span>{tr("security.oauthConnectBtn")}</span>
                    </a>
                  ) : (
                    <button
                      type="button"
                      onClick={() =>
                        setExpandedGuide((prev) => ({ ...prev, [p.provider]: !prev[p.provider] }))
                      }
                      className="rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--md-text-2)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-text)]"
                    >
                      {tr("security.oauthGuideToggle")}
                    </button>
                  )}
                </div>

                {(!p.configured && showGuide) && (
                  <div className="space-y-1.5 border-t border-[var(--md-border-soft)] pt-2 text-[11px] text-[var(--md-text-2)]">
                    <div className="font-medium text-[var(--md-text)]">
                      {tr("security.oauthEnvVarsLabel")}
                    </div>
                    <code className="block whitespace-pre-line rounded-[8px] bg-[var(--md-bg)] px-2 py-1 font-mono text-[0.6875rem]">
                      {`${p.envVars.clientId}\n${p.envVars.clientSecret}`}
                    </code>
                    <div className="flex items-center justify-between gap-1 pt-0.5">
                      <span className="font-medium text-[var(--md-text)]">
                        {tr("security.oauthCallbackLabel")}
                      </span>
                      <button
                        type="button"
                        onClick={() =>
                          void copyText(p.callbackUrl, () => setCopiedCallback(p.provider))
                        }
                        className="text-[0.6875rem] text-[var(--md-accent)] hover:underline"
                      >
                        {copiedCallback === p.provider
                          ? tr("security.recoveryCopied")
                          : tr("security.oauthCopyCallback")}
                      </button>
                    </div>
                    <code className="block break-all rounded-[8px] bg-[var(--md-bg)] px-2 py-1 font-mono text-[0.6875rem]">
                      {p.callbackUrl}
                    </code>
                    <ol className="list-decimal space-y-1 pl-4 text-[0.6875rem] text-[var(--md-text-3)]">
                      {p.guideSteps.map((step) => (
                        <li key={step}>{step}</li>
                      ))}
                    </ol>
                  </div>
                )}
              </div>
            );
          })}
        </div>

        {(oauthStatus?.connectedAccounts.length ?? 0) > 0 && (
          <div className="space-y-1.5 pt-1">
            <div className="text-[11.5px] font-medium text-[var(--md-text-2)]">
              {tr("security.oauthConnectedAccounts")}
            </div>
            <div className="flex flex-wrap gap-2">
              {oauthStatus!.connectedAccounts.map((acc) => (
                <span
                  key={acc.id}
                  style={{
                    borderColor: "var(--md-ok-border)",
                    backgroundColor: "var(--md-ok-bg)",
                    color: "var(--md-ok-text)",
                  }}
                  className="inline-flex items-center gap-1.5 rounded-full border px-2.5 py-0.5 text-[11px] font-medium"
                >
                  <CheckCircleIcon className="h-3 w-3 shrink-0" />
                  <span>
                    {acc.email} ({acc.oauthProvider ?? acc.provider})
                    {acc.hasOauthTokens ? ` · ${tr("security.oauthTokensEncryptedReady")}` : ""}
                  </span>
                </span>
              ))}
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
