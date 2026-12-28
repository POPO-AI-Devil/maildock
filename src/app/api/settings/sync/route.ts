import { NextRequest, NextResponse } from "next/server";
import { z, ZodError } from "zod";
import { guardDemoModeMutation } from "@/lib/demo-mode";
import {
  ALLOWED_SYNC_INTERVAL_MINUTES,
  getSyncSchedulerStatus,
  isValidSyncIntervalMinutes,
  setSyncIntervalMinutes,
} from "@/lib/mail/sync-scheduler";
import { guardMutatingRequest, guardReadRequest } from "@/lib/security/http-guard";

const updateSyncSettingSchema = z.object({
  syncIntervalMinutes: z
    .number()
    .int()
    .refine(isValidSyncIntervalMinutes, {
      message: "自动同步频率仅支持 0（关闭）、1、3、5 或 10 分钟",
    }),
});

export async function GET(req: NextRequest): Promise<NextResponse> {
  const denied = guardReadRequest(req);
  if (denied) return denied;

  return NextResponse.json({
    ok: true,
    ...getSyncSchedulerStatus(),
    allowedIntervals: ALLOWED_SYNC_INTERVAL_MINUTES,
  });
}

export async function PATCH(req: NextRequest): Promise<NextResponse> {
  const denied = guardMutatingRequest(req);
  if (denied) return denied;

  const demoBlocked = guardDemoModeMutation("修改自动同步计划");
  if (demoBlocked) return demoBlocked;

  try {
    const parsed = updateSyncSettingSchema.parse(await req.json());
    const status = setSyncIntervalMinutes(parsed.syncIntervalMinutes);
    return NextResponse.json({
      ok: true,
      ...status,
      allowedIntervals: ALLOWED_SYNC_INTERVAL_MINUTES,
    });
  } catch (err) {
    if (err instanceof ZodError || err instanceof SyntaxError) {
      const msg =
        err instanceof ZodError
          ? err.issues[0]?.message || "自动同步参数格式错误"
          : "请求体 JSON 格式错误";
      return NextResponse.json({ error: msg }, { status: 400 });
    }
    const msg = err instanceof Error ? err.message : "更新自动同步设置失败";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
