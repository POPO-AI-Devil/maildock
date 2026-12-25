import { assertSafeHostLiteral, SsrfBlockedError } from "@/lib/security/ssrf";

export type FinanceTrackerConfigResult =
  | { configured: false; reason: "unset" }
  | { configured: false; reason: "invalid"; error: string }
  | { configured: true; targetUrl: URL; normalizedUrl: string };

/**
 * Validates host-configured MAILDOCK_FINANCE_TRACKER_URL strictly.
 * Only allows:
 *   - http://127.0.0.1:<port>/... (host-local loopback finance-tracker)
 *   - https://<public-safe-host>/... (public HTTPS endpoint passing SSRF checks)
 * Rejects any userinfo, private RFC1918, cloud metadata, or arbitrary non-HTTPS URLs.
 */
export function resolveFinanceTrackerUrl(
  rawUrl = process.env.MAILDOCK_FINANCE_TRACKER_URL
): FinanceTrackerConfigResult {
  const trimmed = rawUrl?.trim() ?? "";
  if (!trimmed) {
    return { configured: false, reason: "unset" };
  }

  if (/[\s\0\\@]/.test(trimmed)) {
    return {
      configured: false,
      reason: "invalid",
      error: "MAILDOCK_FINANCE_TRACKER_URL 包含非法字符或用户信息段。",
    };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return {
      configured: false,
      reason: "invalid",
      error: "MAILDOCK_FINANCE_TRACKER_URL 不是合法的 URL。",
    };
  }

  if (parsed.username || parsed.password) {
    return {
      configured: false,
      reason: "invalid",
      error: "MAILDOCK_FINANCE_TRACKER_URL 不允许携带用户名或密码。",
    };
  }

  if (parsed.port) {
    const portNum = Number(parsed.port);
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) {
      return {
        configured: false,
        reason: "invalid",
        error: "MAILDOCK_FINANCE_TRACKER_URL 端口号无效。",
      };
    }
  }

  if (parsed.protocol === "http:") {
    if (parsed.hostname !== "127.0.0.1") {
      return {
        configured: false,
        reason: "invalid",
        error:
          "安全策略仅允许 http://127.0.0.1:... 或公网 https://... 作为 MAILDOCK_FINANCE_TRACKER_URL。",
      };
    }
    return {
      configured: true,
      targetUrl: parsed,
      normalizedUrl: parsed.toString(),
    };
  }

  if (parsed.protocol === "https:") {
    try {
      assertSafeHostLiteral(parsed.hostname, {
        allowLoopbackMock: false,
        purpose: "remote-resource",
      });
    } catch (err) {
      const msg =
        err instanceof SsrfBlockedError
          ? err.message
          : "MAILDOCK_FINANCE_TRACKER_URL 主机未通过 SSRF 安全白名单校验。";
      return {
        configured: false,
        reason: "invalid",
        error: msg,
      };
    }
    return {
      configured: true,
      targetUrl: parsed,
      normalizedUrl: parsed.toString(),
    };
  }

  return {
    configured: false,
    reason: "invalid",
    error: "MAILDOCK_FINANCE_TRACKER_URL 仅支持 http://127.0.0.1:... 或 https://... 协议。",
  };
}
