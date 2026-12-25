import { NextResponse, type NextRequest } from "next/server";
import { validateLocalHostAndOrigin } from "@/lib/security/local-request";

export function proxy(request: NextRequest): NextResponse {
  const check = validateLocalHostAndOrigin(request);
  if (!check.ok) {
    return NextResponse.json({ error: check.error }, { status: check.status });
  }
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico).*)"],
};
