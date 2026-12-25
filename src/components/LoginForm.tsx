"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Eye, EyeOff, Loader2, Lock, Mail, Moon, ShieldCheck, Sun } from "lucide-react";
import { ApiRequestError, loginApi } from "@/lib/client/api";
import { useMaildockTheme } from "@/lib/client/theme";

export function LoginForm() {
  const router = useRouter();
  const { isDark, toggleTheme } = useMaildockTheme();
  const [username, setUsername] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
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

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (submitting) return;
    setError(null);
    setSubmitting(true);

    try {
      await loginApi(username.trim(), password);
      router.replace("/");
      router.refresh();
    } catch (err) {
      if (err instanceof ApiRequestError) {
        setError(err.message);
        if (err.status === 429 && err.retryAfterSeconds) {
          setRetrySeconds(err.retryAfterSeconds);
        }
      } else {
        setError(err instanceof Error ? err.message : "登录失败，请检查账号密码后重试。");
      }
      setSubmitting(false);
    }
  };

  return (
    <div className="flex min-h-screen flex-col justify-between bg-[var(--md-bg)] px-4 py-6 text-[var(--md-text)]">
      {/* Top Bar */}
      <div className="mx-auto flex w-full max-w-md items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-[var(--md-primary-bg)] text-[var(--md-primary-text)]">
            <Mail className="h-4 w-4" />
          </div>
          <span className="text-[16px] font-semibold tracking-tight">Maildock</span>
          <span className="rounded-md border border-[var(--md-border)] px-1.5 py-0.5 text-[10px] font-medium text-[var(--md-text-muted)]">
            ONLINE
          </span>
        </div>

        <button
          type="button"
          onClick={toggleTheme}
          title={isDark ? "切换极简纸感浅色" : "切换护眼石墨深色"}
          className="rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] p-2 text-[var(--md-text-secondary)] hover:bg-[var(--md-surface-subtle)]"
          aria-label="切换深浅色主题"
        >
          {isDark ? <Sun className="h-4 w-4" /> : <Moon className="h-4 w-4" />}
        </button>
      </div>

      {/* Centered Login Card */}
      <main className="mx-auto my-8 w-full max-w-md">
        <div className="rounded-2xl border border-[var(--md-border)] bg-[var(--md-surface)] p-7 shadow-sm">
          <div className="mb-6 space-y-1.5">
            <h1 className="text-[19px] font-semibold tracking-tight">登录您的邮箱工作台</h1>
            <p className="text-[12.5px] text-[var(--md-text-muted)]">
              当前处于在线安全模式，请输入管理员账号与密码以解锁多邮箱工作台。
            </p>
          </div>

          {error && (
            <div
              role="alert"
              className={`mb-5 flex items-start gap-2.5 rounded-xl border px-3.5 py-2.5 text-[12.5px] ${
                retrySeconds
                  ? "border-amber-500/35 bg-amber-500/10 text-amber-800 dark:text-amber-300"
                  : "border-rose-500/35 bg-rose-500/10 text-rose-700 dark:text-rose-300"
              }`}
            >
              <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
              <div className="space-y-0.5">
                <div>{error}</div>
                {retrySeconds !== null && retrySeconds > 0 && (
                  <div className="text-[11.5px] opacity-85">
                    安全限流冷却中：请等待 {retrySeconds} 秒后再试。
                  </div>
                )}
              </div>
            </div>
          )}

          <form onSubmit={(e) => void handleSubmit(e)} className="space-y-4">
            <div className="space-y-1.5">
              <label
                htmlFor="login-username"
                className="block text-[12.5px] font-medium text-[var(--md-text-secondary)]"
              >
                用户名
              </label>
              <input
                id="login-username"
                name="username"
                type="text"
                autoComplete="username"
                required
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                placeholder="请输入登录用户名"
                className="w-full rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] px-3 py-2 text-[13px] outline-none transition focus:border-[var(--md-selected-border)]"
              />
            </div>

            <div className="space-y-1.5">
              <label
                htmlFor="login-password"
                className="block text-[12.5px] font-medium text-[var(--md-text-secondary)]"
              >
                登录密码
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
                  placeholder="请输入登录密码"
                  className="w-full rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] py-2 pl-3 pr-10 text-[13px] outline-none transition focus:border-[var(--md-selected-border)]"
                />
                <button
                  type="button"
                  onClick={() => setShowPassword((v) => !v)}
                  aria-label={showPassword ? "隐藏密码" : "显示密码"}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 rounded p-1 text-[var(--md-text-muted)] hover:text-[var(--md-text)]"
                >
                  {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                </button>
              </div>
            </div>

            <button
              type="submit"
              disabled={submitting || !username.trim() || !password || (retrySeconds ?? 0) > 0}
              className="mt-2 flex w-full items-center justify-center gap-2 rounded-lg bg-[var(--md-primary-bg)] px-4 py-2.5 text-[13px] font-medium text-[var(--md-primary-text)] transition hover:bg-[var(--md-primary-hover)] disabled:cursor-not-allowed disabled:opacity-55"
            >
              {submitting ? (
                <>
                  <Loader2 className="h-4 w-4 animate-spin" />
                  <span>正在验证身份...</span>
                </>
              ) : (
                <>
                  <Lock className="h-4 w-4" />
                  <span>安全登录</span>
                </>
              )}
            </button>
          </form>

          <div className="mt-6 flex items-center gap-2 rounded-lg border border-[var(--md-border)] bg-[var(--md-bg)] px-3 py-2 text-[11.5px] text-[var(--md-text-muted)]">
            <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-600" />
            <span>全程 HTTPS + HttpOnly 会话隔离 + 防爆破限流 + 邮件 XSS 沙箱保护</span>
          </div>
        </div>
      </main>

      <footer className="mx-auto w-full max-w-md text-center text-[11.5px] text-[var(--md-text-muted)]">
        Maildock · 单用户多邮箱安全工作台
      </footer>
    </div>
  );
}
