import { eq, sql } from "drizzle-orm";
import { NextRequest, NextResponse } from "next/server";
import { getDbContext } from "@/db";
import { accounts } from "@/db/schema";
import {
  getFailedLoginCount24h,
  getLastSuccessfulLoginAt,
  listRecentAuthAuditLogs,
} from "@/lib/security/audit";
import { listActiveAuthSessions } from "@/lib/security/auth";
import { readAuthOverride } from "@/lib/security/auth-override";
import { SecurityConfigError } from "@/lib/security/config-isolation";
import {
  authenticateRequestSession,
  guardReadRequest,
  loadRuntimeConfigSafe,
} from "@/lib/security/http-guard";
import type { SecurityCenterStatus } from "@/lib/v2-types";

export interface ExtendedSecurityCenterStatus extends SecurityCenterStatus {
  totpEnabled: boolean;
  recoveryCodesRemaining: number;
  hasPasswordOverride: boolean;
}

function getOAuthAccountsCount(): number {
  const ctx = getDbContext();
  const row = ctx.db
    .select({ cnt: sql<number>`COUNT(*)` })
    .from(accounts)
    .where(eq(accounts.authType, "oauth2"))
    .get();
  return Number(row?.cnt ?? 0);
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const denied = guardReadRequest(req);
  if (denied) return denied;

  const cfg = loadRuntimeConfigSafe();
  if (!cfg.ok) return cfg.response;

  const oauthAccountsCount = getOAuthAccountsCount();

  if (cfg.config.mode === "local") {
    const body: ExtendedSecurityCenterStatus = {
      mode: "local",
      authUsername: null,
      publicOrigin: null,
      trustProxy: false,
      activeSessionsCount: 0,
      sessions: [],
      recentAuditLogs: [],
      oauthAccountsCount,
      lastLoginAt: null,
      failedLoginCount24h: 0,
      totpEnabled: false,
      recoveryCodesRemaining: 0,
      hasPasswordOverride: false,
    };
    return NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });
  }

  const auth = authenticateRequestSession(req, cfg.config, { touchLastSeen: false });
  if (!auth.ok || !auth.session) {
    return auth.ok ? NextResponse.json({ error: "未登录" }, { status: 401 }) : auth.response;
  }

  try {
    const override = readAuthOverride();
    const sessions = listActiveAuthSessions(auth.session.id);
    const recentAuditLogs = listRecentAuthAuditLogs(50);
    const lastLoginAt = getLastSuccessfulLoginAt();
    const failedLoginCount24h = getFailedLoginCount24h();

    const body: ExtendedSecurityCenterStatus = {
      mode: "online",
      authUsername: cfg.config.authUsername,
      publicOrigin: cfg.config.publicOrigin.origin,
      trustProxy: cfg.config.trustProxy,
      activeSessionsCount: sessions.length,
      sessions,
      recentAuditLogs,
      oauthAccountsCount,
      lastLoginAt,
      failedLoginCount24h,
      totpEnabled: Boolean(override?.totpEnabled && override.totpSecret),
      recoveryCodesRemaining: override?.recoveryCodeHashes.length ?? 0,
      hasPasswordOverride: Boolean(override?.passwordHash),
    };

    return NextResponse.json(body, { headers: { "Cache-Control": "no-store" } });
  } catch (err) {
    if (err instanceof SecurityConfigError) {
      return NextResponse.json({ error: err.message }, { status: 503 });
    }
    throw err;
  }
}
