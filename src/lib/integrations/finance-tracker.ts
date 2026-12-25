import { logger, redactString } from "@/lib/logger";
import type { BillExportPayload } from "@/lib/mail/bill-parser";
import { assertSafeHostLiteral, SsrfBlockedError } from "@/lib/security/ssrf";

export type FinanceTrackerConfigResult =
  | { configured: false; reason: "unset" }
  | { configured: false; reason: "invalid"; error: string }
  | { configured: true; targetUrl: URL; normalizedUrl: string };

export type FinanceTrackerPushResult =
  | { ok: true; status: number }
  | { ok: false; status: number; code?: string; error: string };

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

/**
 * Safely pushes a single user-confirmed bill payload to the host-configured
 * finance-tracker endpoint and always cancels/drains the upstream response body
 * so HTTP keep-alive connections are never leaked.
 */
export async function pushBillToFinanceTracker(
  payload: BillExportPayload,
  options: { timeoutMs?: number } = {}
): Promise<FinanceTrackerPushResult> {
  const trackerCfg = resolveFinanceTrackerUrl();
  if (!trackerCfg.configured) {
    const message =
      trackerCfg.reason === "unset"
        ? "宿主机尚未配置 MAILDOCK_FINANCE_TRACKER_URL，无法直接推送；请使用「一键导出 JSON」或「导出 CSV」手动导入 finance-tracker。"
        : trackerCfg.error;
    return {
      ok: false,
      status: 503,
      code:
        trackerCfg.reason === "unset"
          ? "FINANCE_TRACKER_NOT_CONFIGURED"
          : "FINANCE_TRACKER_INVALID_CONFIG",
      error: message,
    };
  }

  const headers: Record<string, string> = {
    "Content-Type": "application/json",
    "User-Agent": "Maildock-BillSync/2.0",
  };
  const apiToken = process.env.MAILDOCK_FINANCE_TRACKER_TOKEN?.trim();
  if (apiToken) {
    headers.Authorization = `Bearer ${apiToken}`;
  }

  let res: Response;
  try {
    res = await fetch(trackerCfg.normalizedUrl, {
      method: "POST",
      headers,
      body: JSON.stringify(payload),
      redirect: "manual",
      signal: AbortSignal.timeout(options.timeoutMs ?? 8000),
    });
  } catch (err) {
    const safeMsg = err instanceof Error ? redactString(err.message) : "连接失败";
    logger.warn("finance-tracker push network error", {
      messageId: payload.messageId,
      reason: safeMsg,
    });
    return {
      ok: false,
      status: 502,
      error: "无法连接到宿主机配置的 finance-tracker 服务，请稍后重试或改用 JSON/CSV 导出。",
    };
  }

  try {
    if (res.status >= 300 && res.status < 400) {
      return {
        ok: false,
        status: 502,
        error: "finance-tracker 响应了重定向请求，安全策略已拒绝自动跟随重定向。",
      };
    }

    if (!res.ok) {
      logger.warn("finance-tracker push returned non-OK status", {
        messageId: payload.messageId,
        status: res.status,
      });
      return {
        ok: false,
        status: 502,
        error: `推送失败：finance-tracker 返回状态码 ${res.status}。`,
      };
    }

    return { ok: true, status: res.status };
  } finally {
    if (res.body && !res.body.locked) {
      await res.body.cancel().catch(() => undefined);
    }
  }
}
