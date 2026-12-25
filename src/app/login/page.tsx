import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { LoginForm } from "@/components/LoginForm";
import { SESSION_COOKIE_NAME, verifyAuthSessionToken } from "@/lib/security/auth";
import { SecurityConfigError } from "@/lib/security/config-isolation";
import { getRuntimeSecurityConfig } from "@/lib/security/runtime-config";

export const dynamic = "force-dynamic";

export default async function LoginPage() {
  let config;
  try {
    config = getRuntimeSecurityConfig();
  } catch (err) {
    const message =
      err instanceof SecurityConfigError
        ? err.message
        : "在线模式安全配置异常，服务已拒绝访问。";
    return (
      <div className="flex min-h-screen items-center justify-center bg-[var(--md-bg)] p-6 text-[var(--md-text)]">
        <div className="max-w-md rounded-xl border border-rose-500/40 bg-[var(--md-surface)] p-6 text-sm">
          <h1 className="font-semibold text-rose-600 dark:text-rose-400">安全配置校验未通过</h1>
          <p className="mt-2 text-[var(--md-text-secondary)]">{message}</p>
        </div>
      </div>
    );
  }

  if (config.mode === "local") {
    redirect("/");
  }

  const cookieStore = await cookies();
  const rawToken = cookieStore.get(SESSION_COOKIE_NAME)?.value;
  const sessionCheck = verifyAuthSessionToken(rawToken, config.sessionSecret, {
    touchLastSeen: false,
  });
  if (sessionCheck.valid) {
    redirect("/");
  }

  return <LoginForm />;
}
