import { NextRequest, NextResponse } from "next/server";
import { guardReadRequest, loadRuntimeConfigSafe } from "@/lib/security/http-guard";
import {
  listAllOAuthProviderStatuses,
  listConnectedOAuthAccounts,
  resolveOAuthBaseOrigin,
} from "@/lib/security/oauth";

export async function GET(req: NextRequest): Promise<NextResponse> {
  const denied = guardReadRequest(req);
  if (denied) return denied;

  const cfg = loadRuntimeConfigSafe();
  if (!cfg.ok) return cfg.response;

  const baseOrigin = resolveOAuthBaseOrigin(req, cfg.config);
  const providers = listAllOAuthProviderStatuses(baseOrigin);
  const connectedAccounts = listConnectedOAuthAccounts();

  return NextResponse.json(
    {
      providers,
      connectedAccounts,
    },
    { status: 200, headers: { "Cache-Control": "no-store" } }
  );
}
