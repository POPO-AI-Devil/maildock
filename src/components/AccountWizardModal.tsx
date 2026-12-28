"use client";

import { useEffect, useState } from "react";
import {
  ACCOUNT_BADGE_PALETTE,
  MAIL_PROVIDER_LIST,
  type AccountBadgeColorKey,
  type MailProviderId,
  type MailProviderPreset,
  type SecurityMode,
} from "@/lib/presets";
import {
  createAccountApi,
  deleteAccountApi,
  fetchOAuthStatusApi,
  testAccountApi,
  updateAccountApi,
  type ClientAccount,
  type ClientOAuthProviderStatus,
} from "@/lib/client/api";
import { getTranslator, type I18nKey } from "@/lib/client/i18n";
import { useMaildockPreferences } from "@/lib/client/preferences";
import { AccountBadge, AccountDot } from "./AccountBadge";
import {
  CheckCircleIcon,
  ChevronDownIcon,
  ChevronUpIcon,
  CloseIcon,
  EyeIcon,
  EyeOffIcon,
  InfoCircleIcon,
  LoaderIcon,
  PlusIcon,
  RefreshIcon,
  ShieldCheckIcon,
  TrashIcon,
} from "./Icons";

interface AccountWizardModalProps {
  open: boolean;
  onClose: () => void;
  presets: MailProviderPreset[];
  accounts: ClientAccount[];
  initialEditAccount?: ClientAccount | null;
  isDark: boolean;
  demoMode?: boolean;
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
  demoMode = false,
  onSaved,
}: AccountWizardModalProps) {
  const { locale } = useMaildockPreferences();
  const tr = getTranslator(locale);

  const effectivePresets = presets.length > 0 ? presets : MAIL_PROVIDER_LIST;
  const initialPreset =
    effectivePresets.find((p) => p.id === (initialEditAccount?.provider ?? "163")) ??
    effectivePresets[0];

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
  const [signatureText, setSignatureText] = useState(
    initialEditAccount?.signatureText ?? ""
  );
  const [syncWindowDays, setSyncWindowDays] = useState<number>(
    initialEditAccount?.syncWindowDays ?? 90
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
  const [oauthProviders, setOauthProviders] = useState<ClientOAuthProviderStatus[] | null>(null);

  useEffect(() => {
    let active = true;
    fetchOAuthStatusApi()
      .then((res) => {
        if (active) setOauthProviders(res.providers);
      })
      .catch(() => {
        if (active) setOauthProviders([]);
      });
    return () => {
      active = false;
    };
  }, []);

  const activePreset = effectivePresets.find((p) => p.id === provider) ?? effectivePresets[0];
  const isOAuthProvider = provider === "gmail" || provider === "outlook";
  const activeOAuthStatus = isOAuthProvider
    ? oauthProviders?.find((p) => p.provider === provider) ?? null
    : null;
  const oauthStartUrl = isOAuthProvider
    ? `/api/oauth/${provider}/start${editingId ? `?accountId=${encodeURIComponent(editingId)}` : ""}`
    : null;

  const applyPreset = (id: MailProviderId) => {
    const p = effectivePresets.find((item) => item.id === id);
    setProvider(id);
    if (!p) return;
    setBadgeColor(p.defaultColorKey);
    setImapHost(p.imapHost);
    setImapPort(p.imapPort);
    setImapSecurity(p.imapSecurity);
    setSmtpHost(p.smtpHost);
    setSmtpPort(p.smtpPort);
    setSmtpSecurity(p.smtpSecurity);
    if (id === "custom" || id === "proton_bridge") setShowAdvanced(true);
  };

  const resetForCreate = () => {
    setEditingId(null);
    setEmail("");
    setDisplayName("");
    setUsername("");
    setSecret("");
    setSignatureText("");
    setShowSecret(false);
    setSyncWindowDays(90);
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
    setSignatureText(acc.signatureText ?? "");
    setSyncWindowDays(acc.syncWindowDays ?? 90);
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
          signatureText,
          syncWindowDays,
          imapHost: imapHost.trim(),
          imapPort: Number(imapPort),
          imapSecurity,
          smtpHost: smtpHost.trim(),
          smtpPort: Number(smtpPort),
          smtpSecurity,
        };
        if (verifyBeforeSave) {
          await testAccountApi(editingId, candidatePayload);
          await updateAccountApi(editingId, candidatePayload);
          setNotice(tr("wizard.noticeUpdatedVerified"));
        } else {
          await updateAccountApi(editingId, candidatePayload);
          setNotice(tr("wizard.noticeSaved"));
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
          signatureText,
          syncWindowDays,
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
      setError(err instanceof Error ? err.message : tr("wizard.errOpFail"));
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
      setNotice(
        `${tr("wizard.noticeTestOkBefore")} ${res.imap?.foldersCount ?? 0} ${tr("wizard.noticeTestOkAfter")}`
      );
    } catch (err) {
      setError(err instanceof Error ? err.message : tr("wizard.errTestFail"));
    } finally {
      setBusy(null);
    }
  };

  const handleDeleteExisting = async (id: string, targetEmail: string) => {
    if (
      !window.confirm(
        `${tr("wizard.confirmDeletePrefix")} ${targetEmail}${tr("wizard.confirmDeleteSuffix")}`
      )
    ) {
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
      setNotice(`${tr("wizard.noticeRemovedPrefix")} ${targetEmail}`);
    } catch (err) {
      setError(err instanceof Error ? err.message : tr("wizard.errDeleteFail"));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
      onClick={onClose}
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="wizard-modal-title"
        style={{ boxShadow: "var(--md-shadow-modal)" }}
        className="flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-[22px] border border-[var(--md-border)] bg-[var(--md-surface)]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between border-b border-[var(--md-border)] px-5 py-3.5">
          <div className="flex items-center gap-3">
            <h2 id="wizard-modal-title" className="text-[0.9375rem] font-semibold tracking-apple">
              {editingId ? tr("wizard.titleEdit") : tr("wizard.titleNew")}
            </h2>
            {editingId && (
              <button
                type="button"
                onClick={resetForCreate}
                className="inline-flex min-h-[44px] items-center gap-1 rounded-[10px] border border-[var(--md-border)] bg-[var(--md-bg)] px-2.5 py-0.5 text-[0.75rem] text-[var(--md-text-2)] transition hover:bg-[var(--md-hover)] md:min-h-[28px]"
              >
                <PlusIcon className="h-3 w-3" />
                <span>{tr("wizard.switchToCreate")}</span>
              </button>
            )}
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

        <div className="flex-1 space-y-5 overflow-y-auto p-5">
          {/* Existing accounts quick management bar */}
          {accounts.length > 0 && (
            <div className="rounded-xl border border-[var(--md-border)] bg-[var(--md-bg)] p-3">
              <div className="mb-2 text-[11px] font-semibold uppercase tracking-wide text-[var(--md-text-3)]">
                {tr("wizard.existingAccounts")}
              </div>
              <div className="flex flex-wrap gap-2">
                {accounts.map((acc) => {
                  const isEditing = editingId === acc.id;
                  return (
                    <div
                      key={acc.id}
                      className={`flex items-center gap-2 rounded-lg border px-2.5 py-1.5 text-[12px] transition ${
                        isEditing
                          ? "border-[var(--md-selected-bar)] bg-[var(--md-selected)]"
                          : "border-[var(--md-border)] bg-[var(--md-surface)]"
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => loadAccountForEdit(acc)}
                        className="flex items-center gap-1.5 font-medium text-[var(--md-text)]"
                      >
                        <AccountDot colorKey={acc.badgeColor} isDark={isDark} size={8} />
                        <span>{acc.email}</span>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleTestExisting(acc.id)}
                        disabled={busy !== null}
                        title={tr("wizard.testConn")}
                        aria-label={tr("wizard.testConn")}
                        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] text-[var(--md-text-3)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-accent)] md:min-h-[28px] md:min-w-[28px]"
                      >
                        <RefreshIcon className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteExisting(acc.id, acc.email)}
                        disabled={busy !== null}
                        title={tr("wizard.deleteAccount")}
                        aria-label={tr("wizard.deleteAccount")}
                        className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-[10px] text-[var(--md-text-3)] transition hover:bg-[var(--md-danger-bg)] hover:text-[var(--md-danger-text)] md:min-h-[28px] md:min-w-[28px]"
                      >
                        <TrashIcon className="h-3.5 w-3.5" />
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
              <div className="mb-2 text-[12px] font-medium text-[var(--md-text-2)]">
                {tr("wizard.step1Title")}
              </div>
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-5">
                {effectivePresets.map((p) => {
                  const active = provider === p.id;
                  return (
                    <button
                      key={p.id}
                      type="button"
                      onClick={() => applyPreset(p.id)}
                      className={`flex min-h-[44px] flex-col items-start gap-1 rounded-xl border px-3 py-2 text-left transition ${
                        active
                          ? "border-[var(--md-selected-bar)] bg-[var(--md-selected)]"
                          : "border-[var(--md-border)] bg-[var(--md-bg)] hover:bg-[var(--md-hover)]"
                      }`}
                    >
                      <div className="flex w-full items-center justify-between gap-1">
                        <span className="truncate text-[0.78125rem] font-semibold text-[var(--md-text)]">
                          {p.label}
                        </span>
                        <AccountDot colorKey={p.defaultColorKey} isDark={isDark} size={8} />
                      </div>
                      <span className="line-clamp-1 text-[0.6875rem] text-[var(--md-text-3)]">
                        {p.imapHost || tr("wizard.manualHost")}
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
              {/* Direct OAuth2 One-Click Card for Gmail & Outlook */}
              {isOAuthProvider && (
                <div className="rounded-[14px] border border-[var(--md-border)] bg-[var(--md-surface)] p-3.5">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex items-center gap-2">
                      {oauthProviders === null ? (
                        <LoaderIcon className="h-4 w-4 shrink-0 text-[var(--md-text-3)]" />
                      ) : activeOAuthStatus?.configured ? (
                        <ShieldCheckIcon
                          className="h-4 w-4 shrink-0"
                          style={{ color: "var(--md-ok-icon)" }}
                        />
                      ) : (
                        <InfoCircleIcon
                          className="h-4 w-4 shrink-0"
                          style={{ color: "var(--md-warn-text)" }}
                        />
                      )}
                      <span className="text-[0.8125rem] font-semibold text-[var(--md-text)]">
                        {provider === "gmail"
                          ? tr("wizard.oauthTitleGoogle")
                          : tr("wizard.oauthTitleMicrosoft")}
                      </span>
                    </div>
                    <span
                      style={
                        oauthProviders === null
                          ? undefined
                          : activeOAuthStatus?.configured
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
                      className={`rounded-full border px-2 py-0.5 text-[0.6875rem] font-medium ${
                        oauthProviders === null
                          ? "border-[var(--md-border)] bg-[var(--md-surface-2)] text-[var(--md-text-3)]"
                          : ""
                      }`}
                    >
                      {oauthProviders === null
                        ? tr("wizard.oauthCheckingBadge")
                        : activeOAuthStatus?.configured
                          ? tr("wizard.oauthConfiguredBadge")
                          : tr("wizard.oauthUnconfiguredBadge")}
                    </span>
                  </div>

                  {oauthProviders === null ? (
                    <p className="mt-2 text-[0.75rem] leading-relaxed text-[var(--md-text-3)]">
                      {tr("wizard.oauthCheckingDesc")}
                    </p>
                  ) : activeOAuthStatus?.configured ? (
                    <div className="mt-2.5 flex flex-col gap-2.5 sm:flex-row sm:items-center sm:justify-between">
                      <p className="text-[0.75rem] leading-relaxed text-[var(--md-text-2)]">
                        {tr("wizard.oauthDescConfigured")}
                      </p>
                      <button
                        type="button"
                        onClick={() => {
                          if (demoMode) {
                            setError(tr("wizard.oauthDemoBlocked"));
                            return;
                          }
                          if (oauthStartUrl) {
                            window.location.assign(oauthStartUrl);
                          }
                        }}
                        className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 rounded-[10px] bg-[var(--md-primary)] px-3.5 py-1.5 text-[0.75rem] font-medium text-[var(--md-primary-fg)] transition hover:bg-[var(--md-primary-hover)] md:min-h-[34px]"
                      >
                        <span>
                          {provider === "gmail"
                            ? tr("wizard.oauthBtnGoogle")
                            : tr("wizard.oauthBtnMicrosoft")}
                        </span>
                      </button>
                    </div>
                  ) : (
                    <div className="mt-2 space-y-1.5 text-[0.75rem] leading-relaxed text-[var(--md-text-2)]">
                      <p>{tr("wizard.oauthUnconfiguredDesc")}</p>
                      {provider === "outlook" && (
                        <p
                          style={{ color: "var(--md-warn-text)" }}
                          className="text-[0.75rem] font-medium"
                        >
                          {tr("wizard.oauthOutlookNotice")}
                        </p>
                      )}
                      {activeOAuthStatus && (
                        <div className="font-mono text-[0.6875rem] text-[var(--md-text-3)]">
                          {tr("wizard.oauthEnvVarsHint")}
                          {activeOAuthStatus.envVars.clientId} / {activeOAuthStatus.envVars.clientSecret}
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <label className="block space-y-1">
                  <span className="text-[12px] font-medium text-[var(--md-text-2)]">
                    {tr("wizard.emailLabel")}
                  </span>
                  <input
                    type="email"
                    value={email}
                    disabled={Boolean(editingId)}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="name@163.com"
                    className="w-full rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] px-3 py-2 text-[13px] text-[var(--md-text)] outline-none transition focus:border-[var(--md-accent)] disabled:opacity-60"
                  />
                </label>

                <label className="block space-y-1">
                  <span className="text-[12px] font-medium text-[var(--md-text-2)]">
                    {tr("wizard.displayNameLabel")}
                  </span>
                  <input
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder={tr("wizard.displayNamePlaceholder")}
                    className="w-full rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] px-3 py-2 text-[13px] text-[var(--md-text)] outline-none transition focus:border-[var(--md-accent)]"
                  />
                </label>
              </div>

              <label className="block space-y-1">
                <span className="text-[12px] font-medium text-[var(--md-text-2)]">
                  {editingId ? tr("wizard.secretLabelEdit") : tr("wizard.secretLabelNew")}
                </span>
                <div className="relative">
                  <input
                    type={showSecret ? "text" : "password"}
                    autoComplete="new-password"
                    value={secret}
                    onChange={(e) => setSecret(e.target.value)}
                    placeholder={
                      editingId
                        ? tr("wizard.secretPlaceholderEdit")
                        : tr("wizard.secretPlaceholderNew")
                    }
                    className="w-full rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] px-3 py-2 pr-11 text-[13px] text-[var(--md-text)] outline-none transition focus:border-[var(--md-accent)] md:pr-10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowSecret((v) => !v)}
                    className="absolute right-1 top-1/2 inline-flex min-h-[44px] min-w-[44px] -translate-y-1/2 items-center justify-center rounded-[10px] text-[var(--md-text-3)] transition hover:text-[var(--md-text)] md:right-1.5 md:min-h-[30px] md:min-w-[30px]"
                    aria-label={showSecret ? tr("wizard.hideSecret") : tr("wizard.showSecret")}
                  >
                    {showSecret ? (
                      <EyeOffIcon className="h-4 w-4" />
                    ) : (
                      <EyeIcon className="h-4 w-4" />
                    )}
                  </button>
                </div>
              </label>

              {/* Anti-collision color customization */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="text-[12px] font-medium text-[var(--md-text-2)]">
                    {tr("wizard.badgeColorLabel")}
                  </span>
                  <AccountBadge
                    label={
                      displayName.trim() ||
                      email.trim() ||
                      activePreset?.shortLabel ||
                      tr("wizard.badgePreviewFallback")
                    }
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
                            ? "border-[var(--md-selected-bar)] bg-[var(--md-selected)] text-[var(--md-text)]"
                            : "border-[var(--md-border)] bg-[var(--md-bg)] text-[var(--md-text-2)] hover:bg-[var(--md-hover)]"
                        }`}
                      >
                        <AccountDot colorKey={item.key} isDark={isDark} size={8} />
                        <span>{tr(`badge.${item.key}` as I18nKey)}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Per-account email signature */}
              <label className="block space-y-1">
                <span className="text-[12px] font-medium text-[var(--md-text-2)]">
                  {tr("wizard.signatureLabel")}
                </span>
                <textarea
                  value={signatureText}
                  onChange={(e) => setSignatureText(e.target.value)}
                  rows={3}
                  placeholder={tr("wizard.signaturePlaceholder")}
                  className="w-full resize-none rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] px-3 py-2 text-[12.5px] text-[var(--md-text)] outline-none transition focus:border-[var(--md-accent)]"
                />
              </label>

              {/* Initial Sync Window Days */}
              <label className="block space-y-1">
                <span className="text-[12px] font-medium text-[var(--md-text-2)]">
                  {tr("wizard.syncWindowLabel")}
                </span>
                <select
                  value={syncWindowDays}
                  onChange={(e) => setSyncWindowDays(Number(e.target.value))}
                  className="w-full rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] px-3 py-2 text-[12.5px] text-[var(--md-text)] outline-none transition focus:border-[var(--md-accent)]"
                >
                  <option value={30}>{tr("wizard.syncWindow30")}</option>
                  <option value={90}>{tr("wizard.syncWindow90")}</option>
                  <option value={365}>{tr("wizard.syncWindow365")}</option>
                  <option value={0}>{tr("wizard.syncWindow0")}</option>
                </select>
              </label>

              {/* Server host/port settings */}
              <div>
                <button
                  type="button"
                  onClick={() => setShowAdvanced((v) => !v)}
                  className="inline-flex items-center gap-1 text-[12px] font-medium text-[var(--md-accent)] hover:underline"
                >
                  <span>
                    {showAdvanced ? tr("wizard.toggleServerHide") : tr("wizard.toggleServerShow")}
                  </span>
                  {showAdvanced ? (
                    <ChevronUpIcon className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronDownIcon className="h-3.5 w-3.5" />
                  )}
                </button>

                {showAdvanced && (
                  <div className="mt-2.5 grid grid-cols-1 gap-2.5 rounded-xl border border-[var(--md-border)] bg-[var(--md-bg)] p-3 sm:grid-cols-3">
                    <label className="block space-y-1 sm:col-span-1">
                      <span className="text-[11px] text-[var(--md-text-3)]">
                        {tr("wizard.usernameLabel")}
                      </span>
                      <input
                        type="text"
                        value={username}
                        onChange={(e) => setUsername(e.target.value)}
                        placeholder={tr("wizard.usernamePlaceholder")}
                        className="w-full rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] px-2 py-1.5 text-[12px] text-[var(--md-text)]"
                      />
                    </label>
                    <label className="block space-y-1">
                      <span className="text-[11px] text-[var(--md-text-3)]">
                        {tr("wizard.imapHost")}
                      </span>
                      <input
                        type="text"
                        value={imapHost}
                        onChange={(e) => setImapHost(e.target.value)}
                        className="w-full rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] px-2 py-1.5 text-[12px] text-[var(--md-text)]"
                      />
                    </label>
                    <div className="grid grid-cols-2 gap-1.5">
                      <label className="block space-y-1">
                        <span className="text-[11px] text-[var(--md-text-3)]">
                          {tr("wizard.imapPort")}
                        </span>
                        <input
                          type="number"
                          value={imapPort}
                          onChange={(e) => setImapPort(Number(e.target.value))}
                          className="w-full rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] px-2 py-1.5 tabular-nums text-[12px] text-[var(--md-text)]"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-[11px] text-[var(--md-text-3)]">
                          {tr("wizard.securityLabel")}
                        </span>
                        <select
                          value={imapSecurity}
                          onChange={(e) => setImapSecurity(e.target.value as SecurityMode)}
                          className="w-full rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] px-1.5 py-1.5 text-[12px] text-[var(--md-text)]"
                        >
                          <option value="tls">TLS</option>
                          <option value="starttls">STARTTLS</option>
                        </select>
                      </label>
                    </div>

                    <div className="hidden sm:block" />
                    <label className="block space-y-1">
                      <span className="text-[11px] text-[var(--md-text-3)]">
                        {tr("wizard.smtpHost")}
                      </span>
                      <input
                        type="text"
                        value={smtpHost}
                        onChange={(e) => setSmtpHost(e.target.value)}
                        className="w-full rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] px-2 py-1.5 text-[12px] text-[var(--md-text)]"
                      />
                    </label>
                    <div className="grid grid-cols-2 gap-1.5">
                      <label className="block space-y-1">
                        <span className="text-[11px] text-[var(--md-text-3)]">
                          {tr("wizard.smtpPort")}
                        </span>
                        <input
                          type="number"
                          value={smtpPort}
                          onChange={(e) => setSmtpPort(Number(e.target.value))}
                          className="w-full rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] px-2 py-1.5 tabular-nums text-[12px] text-[var(--md-text)]"
                        />
                      </label>
                      <label className="block space-y-1">
                        <span className="text-[11px] text-[var(--md-text-3)]">
                          {tr("wizard.securityLabel")}
                        </span>
                        <select
                          value={smtpSecurity}
                          onChange={(e) => setSmtpSecurity(e.target.value as SecurityMode)}
                          className="w-full rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] px-1.5 py-1.5 text-[12px] text-[var(--md-text)]"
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
                  <span className="text-[13px] font-semibold text-[var(--md-text)]">
                    {activePreset?.label} {tr("wizard.guideSuffix")}
                  </span>
                  <AccountDot
                    colorKey={activePreset?.defaultColorKey ?? "slate"}
                    isDark={isDark}
                    size={8}
                  />
                </div>
                <p className="text-[12px] text-[var(--md-text-2)]">{activePreset?.description}</p>
                <ol className="space-y-2.5 text-[12px] leading-relaxed">
                  {(activePreset?.authSteps ?? []).map((step, index) => (
                    <li key={step} className="flex items-start gap-2">
                      <span className="mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-[var(--md-primary)] text-[0.6875rem] font-bold tabular-nums text-[var(--md-primary-fg)]">
                        {index + 1}
                      </span>
                      <span className="text-[var(--md-text)]">{step}</span>
                    </li>
                  ))}
                </ol>
              </div>

              <div className="mt-4 flex items-start gap-2 rounded-xl border border-[var(--md-border)] bg-[var(--md-surface)] p-2.5 text-[11px] text-[var(--md-text-2)]">
                <ShieldCheckIcon
                  className="mt-0.5 h-4 w-4 shrink-0"
                  style={{ color: "var(--md-ok-icon)" }}
                />
                <span>{tr("wizard.securityNote")}</span>
              </div>
            </div>
          </div>

          {error && (
            <div
              style={{
                borderColor: "var(--md-danger-border)",
                backgroundColor: "var(--md-danger-bg)",
                color: "var(--md-danger-text)",
              }}
              className="rounded-xl border px-3.5 py-2.5 text-[12px]"
            >
              {error}
            </div>
          )}
          {notice && (
            <div
              style={{
                borderColor: "var(--md-ok-border)",
                backgroundColor: "var(--md-ok-bg)",
                color: "var(--md-ok-text)",
              }}
              className="flex items-center gap-2 rounded-xl border px-3.5 py-2.5 text-[12px]"
            >
              <CheckCircleIcon className="h-4 w-4 shrink-0" />
              <span>{notice}</span>
            </div>
          )}
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-end gap-2.5 border-t border-[var(--md-border)] px-5 py-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[var(--md-border)] px-3.5 py-1.5 text-[13px] font-medium text-[var(--md-text)] transition hover:bg-[var(--md-hover)]"
          >
            {tr("common.cancel")}
          </button>
          <button
            type="button"
            disabled={busy !== null || !email.trim() || (!editingId && !secret.trim())}
            onClick={() => handleSubmit(false)}
            className="rounded-lg border border-[var(--md-border)] px-3.5 py-1.5 text-[13px] font-medium text-[var(--md-text)] transition hover:bg-[var(--md-hover)] disabled:opacity-50"
          >
            {busy === "save" ? tr("wizard.saving") : tr("wizard.saveDirect")}
          </button>
          <button
            type="button"
            disabled={busy !== null || !email.trim() || (!editingId && !secret.trim())}
            onClick={() => handleSubmit(true)}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[var(--md-primary)] px-4 py-1.5 text-[13px] font-medium text-[var(--md-primary-fg)] transition hover:bg-[var(--md-primary-hover)] disabled:opacity-50"
          >
            {busy === "verify" && <LoaderIcon className="h-3.5 w-3.5" />}
            <span>{editingId ? tr("wizard.saveAndTest") : tr("wizard.testAndSave")}</span>
          </button>
        </div>
      </div>
    </div>
  );
}
