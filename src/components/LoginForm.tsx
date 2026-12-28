"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { ApiRequestError, loginApi, verifyLoginTotpApi } from "@/lib/client/api";
import { getTranslator } from "@/lib/client/i18n";
import { useMaildockPreferences } from "@/lib/client/preferences";
import { BrandLogo } from "./BrandLogo";
import {
  AlertTriangleIcon,
  EyeIcon,
  EyeOffIcon,
  GlobeIcon,
  LoaderIcon,
  LockIcon,
  ShieldCheckIcon,
} from "./Icons";
import { ThemePicker } from "./ThemePicker";

export function LoginForm() {
  const router = useRouter();
  const { locale, toggleLocale } = useMaildockPreferences();
  const tr = getTranslator(locale);

  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);

  const [challengeToken, setChallengeToken] = useState<string | null>(null);
  const [totpCode, setTotpCode] = useState("");
  const [useRecoveryMode, setUseRecoveryMode] = useState(false);

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [retrySeconds, setRetrySeconds] = useState<number | null>(null);

  useEffect(() => {
    if (retrySeconds === null || retrySeconds <= 0) return;
    const timer = setTimeout(() => {
      setRetrySeconds((prev) => (prev && prev > 1 ? prev - 1 : null));
    }, 1000);
    return () => clearTimeout(timer);
  }, [retrySeconds]);

  const handleError = (err: unknown) => {
    if (err instanceof ApiRequestError) {
      setError(err.message);
      if (err.status === 429 && err.retryAfterSeconds) {
        setRetrySeconds(err.retryAfterSeconds);
      }
    } else {
      setError(err instanceof Error ? err.message : tr("login.errFallback"));
    }
    setSubmitting(false);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);

    try {
      if (challengeToken) {
        const normalizedCode = useRecoveryMode
          ? totpCode.trim()
          : totpCode.replace(/\s+/g, "");
        const res = await verifyLoginTotpApi(challengeToken, normalizedCode);
        if (res.requiresTotp) {
          setChallengeToken(res.challengeToken);
          setSubmitting(false);
          return;
        }
        router.replace("/");
        router.refresh();
        return;
      }

      const res = await loginApi(username.trim(), password);
      if (res.requiresTotp) {
        setChallengeToken(res.challengeToken);
        setTotpCode("");
        setUseRecoveryMode(false);
        setSubmitting(false);
        return;
      }

      router.replace("/");
      router.refresh();
    } catch (err) {
      handleError(err);
    }
  };

  const handleBackToPassword = () => {
    setChallengeToken(null);
    setTotpCode("");
    setUseRecoveryMode(false);
    setError(null);
  };

  const isTotpStep = Boolean(challengeToken);

  return (
    <div className="flex min-h-screen flex-col justify-between bg-[var(--md-bg)] px-4 py-6 text-[var(--md-text)]">
      {/* Top Bar */}
      <div className="mx-auto flex w-full max-w-md items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <BrandLogo size="md" />
          <span className="text-[1rem] font-semibold tracking-apple">Maildock</span>
          <span className="rounded-full border border-[var(--md-border)] px-2 py-0.5 text-[0.6875rem] font-medium text-[var(--md-text-3)]">
            ONLINE
          </span>
        </div>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={toggleLocale}
            title={tr("login.langToggleTitle")}
            aria-label={tr("login.langToggleTitle")}
            className="inline-flex min-h-[44px] items-center gap-1 rounded-[10px] border border-[var(--md-border)] bg-[var(--md-surface)] px-2.5 text-[0.75rem] font-medium text-[var(--md-text-2)] transition hover:bg-[var(--md-hover)] hover:text-[var(--md-text)] md:h-8 md:min-h-0"
          >
            <GlobeIcon className="h-3.5 w-3.5 text-[var(--md-accent)]" />
            <span>{tr("login.langToggle")}</span>
          </button>

          <ThemePicker compact />
        </div>
      </div>

      {/* Centered Login Card (Opaque content surface, no Liquid Glass) */}
      <main className="mx-auto my-8 w-full max-w-md">
        <div
          style={{ boxShadow: "var(--md-shadow-modal)" }}
          className="rounded-[22px] border border-[var(--md-border)] bg-[var(--md-surface)] p-7"
        >
          <div className="mb-6 space-y-1.5">
            <h1 className="text-[19px] font-semibold tracking-apple">
              {isTotpStep ? tr("login.totpTitle") : tr("login.title")}
            </h1>
            <p className="text-[12.5px] leading-relaxed text-[var(--md-text-3)]">
              {isTotpStep ? tr("login.totpSubtitle") : tr("login.subtitle")}
            </p>
          </div>

          {error && (
            <div
              role="alert"
              style={
                retrySeconds
                  ? {
                      borderColor: "var(--md-warn-border)",
                      backgroundColor: "var(--md-warn-bg)",
                      color: "var(--md-warn-text)",
                    }
                  : {
                      borderColor: "var(--md-danger-border)",
                      backgroundColor: "var(--md-danger-bg)",
                      color: "var(--md-danger-text)",
                    }
              }
              className="mb-5 flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-[12.5px]"
            >
              <AlertTriangleIcon className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="space-y-0.5">
                <div>{error}</div>
                {retrySeconds !== null && retrySeconds > 0 && (
                  <div className="text-[11.5px] tabular-nums opacity-85">
                    {tr("login.retryPrefix")} {retrySeconds} {tr("login.retrySuffix")}
                  </div>
                )}
              </div>
            </div>
          )}

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            {!isTotpStep ? (
              <>
                <div className="space-y-1.5">
                  <label
                    htmlFor="login-username"
                    className="block text-[12.5px] font-medium text-[var(--md-text-2)]"
                  >
                    {tr("login.usernameLabel")}
                  </label>
                  <input
                    id="login-username"
                    name="username"
                    type="text"
                    autoComplete="username"
                    required
                    value={username}
                    onChange={(e) => setUsername(e.target.value)}
                    placeholder={tr("login.usernamePlaceholder")}
                    className="w-full rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] px-3 py-2 text-[13px] text-[var(--md-text)] outline-none transition focus:border-[var(--md-accent)]"
                  />
                </div>

                <div className="space-y-1.5">
                  <label
                    htmlFor="login-password"
                    className="block text-[12.5px] font-medium text-[var(--md-text-2)]"
                  >
                    {tr("login.passwordLabel")}
                  </label>
                  <div className="relative">
                    <input
                      id="login-password"
                      name="password"
                      type={showPassword ? "text" : "password"}
                      autoComplete="current-password"
                      required
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder={tr("login.passwordPlaceholder")}
                      className="w-full rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] py-2 pl-3 pr-10 text-[13px] text-[var(--md-text)] outline-none transition focus:border-[var(--md-accent)]"
                    />
                    <button
                      type="button"
                      onClick={() => setShowPassword((v) => !v)}
                      aria-label={showPassword ? tr("login.hidePassword") : tr("login.showPassword")}
                      className="absolute right-1 top-1/2 inline-flex min-h-[44px] min-w-[44px] -translate-y-1/2 items-center justify-center rounded-[10px] text-[var(--md-text-3)] transition hover:text-[var(--md-text)] md:right-1.5 md:min-h-[30px] md:min-w-[30px]"
                    >
                      {showPassword ? (
                        <EyeOffIcon className="h-4 w-4" />
                      ) : (
                        <EyeIcon className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                </div>
              </>
            ) : (
              <>
                <div className="space-y-1.5">
                  <label
                    htmlFor="login-totp-code"
                    className="block text-[12.5px] font-medium text-[var(--md-text-2)]"
                  >
                    {useRecoveryMode
                      ? tr("login.recoveryCodeLabel")
                      : tr("login.totpCodeLabel")}
                  </label>
                  <input
                    id="login-totp-code"
                    name="totpCode"
                    type="text"
                    inputMode={useRecoveryMode ? "text" : "numeric"}
                    autoComplete="one-time-code"
                    maxLength={32}
                    autoFocus
                    required
                    value={totpCode}
                    onChange={(e) => setTotpCode(e.target.value)}
                    placeholder={
                      useRecoveryMode
                        ? tr("login.recoveryCodePlaceholder")
                        : tr("login.totpCodePlaceholder")
                    }
                    className="w-full rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] px-3 py-2.5 text-center font-mono text-[15px] tracking-widest tabular-nums text-[var(--md-text)] outline-none transition focus:border-[var(--md-accent)]"
                  />
                </div>

                <div className="flex items-center justify-between gap-2 text-[12px]">
                  <button
                    type="button"
                    onClick={() => {
                      setUseRecoveryMode((v) => !v);
                      setTotpCode("");
                      setError(null);
                    }}
                    className="text-[var(--md-accent)] hover:underline"
                  >
                    {useRecoveryMode ? tr("login.useTotpCode") : tr("login.useRecoveryCode")}
                  </button>
                  <button
                    type="button"
                    onClick={handleBackToPassword}
                    className="text-[var(--md-text-3)] transition hover:text-[var(--md-text)]"
                  >
                    {tr("login.backToPassword")}
                  </button>
                </div>
              </>
            )}

            <button
              type="submit"
              disabled={
                submitting ||
                (retrySeconds ?? 0) > 0 ||
                (isTotpStep ? !totpCode.trim() : !username.trim() || !password)
              }
              className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg bg-[var(--md-primary)] px-4 py-2.5 text-[13px] font-medium text-[var(--md-primary-fg)] transition hover:bg-[var(--md-primary-hover)] disabled:cursor-not-allowed disabled:opacity-55"
            >
              {submitting ? (
                <>
                  <LoaderIcon className="h-4 w-4" />
                  <span>{tr("login.submitting")}</span>
                </>
              ) : (
                <>
                  <LockIcon className="h-4 w-4" />
                  <span>{isTotpStep ? tr("login.totpSubmit") : tr("login.submit")}</span>
                </>
              )}
            </button>
          </form>

          <div className="mt-6 flex items-center gap-2 rounded-xl border border-[var(--md-border)] bg-[var(--md-bg)] px-3 py-2 text-[11.5px] text-[var(--md-text-3)]">
            <ShieldCheckIcon
              className="h-4 w-4 shrink-0"
              style={{ color: "var(--md-ok-icon)" }}
            />
            <span>{tr("login.securityBanner")}</span>
          </div>
        </div>
      </main>

      <footer className="mx-auto w-full max-w-md text-center text-[11.5px] text-[var(--md-text-3)]">
        {tr("login.footer")}
      </footer>
    </div>
  );
}
