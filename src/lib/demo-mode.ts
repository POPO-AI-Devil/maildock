import { NextResponse } from "next/server";

export const DEMO_MODE_CODE = "DEMO_MODE_READONLY";

export const DEMO_MODE_DEFAULT_MESSAGE =
  "当前处于演示沙箱模式（MAILDOCK_DEMO=1），已拦截真实外部网络请求与发信/同步/建号操作，仅支持本地模拟浏览与体验。";

/**
 * Returns true only when MAILDOCK_DEMO is explicitly set to "1" or "true".
 * Defaults to false so production and local deployments have zero behavior change.
 */
export function isDemoMode(): boolean {
  const raw = process.env.MAILDOCK_DEMO?.trim().toLowerCase();
  return raw === "1" || raw === "true";
}

/**
 * Blocks outbound IMAP/SMTP/OAuth/account-creation actions when running in demo sandbox mode.
 * Returns a standardized 403 JSON response with `demoMode: true`, or `null` when demo mode is off.
 */
export function guardDemoModeMutation(actionLabel?: string): NextResponse | null {
  if (!isDemoMode()) {
    return null;
  }

  const error = actionLabel
    ? `演示沙箱模式已禁用「${actionLabel}」操作（仅本地模拟数据，严禁发起外部网络连接）。`
    : DEMO_MODE_DEFAULT_MESSAGE;

  return NextResponse.json(
    {
      error,
      code: DEMO_MODE_CODE,
      demoMode: true,
    },
    {
      status: 403,
      headers: {
        "Cache-Control": "no-store",
      },
    }
  );
}
