import { NextRequest, NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { z, ZodError } from "zod";
import { getDbContext } from "@/db";
import { appSettings } from "@/db/schema";
import { guardDemoModeMutation } from "@/lib/demo-mode";
import {
  guardMutatingRequest,
  guardReadRequest,
  readBoundedJsonBody,
} from "@/lib/security/http-guard";
import {
  AMBIENT_BACKDROPS,
  DEFAULT_AMBIENT_BACKDROP,
  DEFAULT_GLASS_STYLE,
  DEFAULT_UNDO_SEND_SECONDS,
  GLASS_STYLES,
  UNDO_SEND_OPTIONS,
  parseAmbientBackdrop,
  parseGlassStyle,
  parseUndoSendSeconds,
  type AmbientBackdropId,
  type GlassStyle,
  type UndoSendSeconds,
} from "@/lib/v22-types";

const PREF_KEY_UNDO_SEND_SECONDS = "undo_send_seconds";
const PREF_KEY_IMAP_IDLE_ENABLED = "imap_idle_enabled";
const PREF_KEY_BROWSER_NOTIFICATIONS_ENABLED = "browser_notifications_enabled";
const PREF_KEY_GLASS_STYLE = "glass_style";
const PREF_KEY_AMBIENT_BACKDROP = "ambient_backdrop";
const PREF_KEY_SSE_ENABLED = "sse_enabled";

const DEFAULT_IMAP_IDLE_ENABLED = true;
const DEFAULT_BROWSER_NOTIFICATIONS_ENABLED = false;
const DEFAULT_SSE_ENABLED = true;

const UNDO_SEND_SET = new Set<number>(UNDO_SEND_OPTIONS);
const GLASS_STYLE_SET = new Set<string>(GLASS_STYLES);
const AMBIENT_BACKDROP_SET = new Set<string>(AMBIENT_BACKDROPS);

const patchPreferencesSchema = z
  .object({
    undoSendSeconds: z
      .number()
      .int("邮件撤回延迟必须为整数秒")
      .refine(
        (val): val is UndoSendSeconds =>
          Number.isSafeInteger(val) &&
          UNDO_SEND_SET.has(val) &&
          parseUndoSendSeconds(val) === val,
        {
          message: "邮件撤回延迟仅支持 0（关闭）、30、60 或 120 秒",
        }
      )
      .optional(),
    glassStyle: z
      .string()
      .refine((val): val is GlassStyle => GLASS_STYLE_SET.has(val), {
        message: "玻璃材质风格仅支持 solid、liquid、mica 或 crystal",
      })
      .optional(),
    ambientBackdrop: z
      .string()
      .refine((val): val is AmbientBackdropId => AMBIENT_BACKDROP_SET.has(val), {
        message: "底布光景仅支持 aurora、sky、prism 或 nebula",
      })
      .optional(),
    imapIdleEnabled: z.boolean().optional(),
    browserNotificationsEnabled: z.boolean().optional(),
    sseEnabled: z.boolean().optional(),
  })
  .strict();

function readSettingJson(key: string): unknown {
  const ctx = getDbContext();
  const row = ctx.db.select().from(appSettings).where(eq(appSettings.key, key)).get();
  if (!row) return undefined;
  try {
    return JSON.parse(row.valueJson) as unknown;
  } catch {
    return undefined;
  }
}

function writeSettingJson(key: string, value: unknown, nowMs: number): void {
  const ctx = getDbContext();
  ctx.sqlite
    .prepare(
      `INSERT INTO app_settings (key, value_json, updated_at)
       VALUES (?, ?, ?)
       ON CONFLICT(key) DO UPDATE SET value_json = excluded.value_json, updated_at = excluded.updated_at`
    )
    .run(key, JSON.stringify(value), nowMs);
}

function readAllPreferences(): {
  undoSendSeconds: UndoSendSeconds;
  glassStyle: GlassStyle;
  ambientBackdrop: AmbientBackdropId;
  imapIdleEnabled: boolean;
  browserNotificationsEnabled: boolean;
  sseEnabled: boolean;
} {
  const rawUndo = readSettingJson(PREF_KEY_UNDO_SEND_SECONDS);
  const undoSendSeconds =
    rawUndo === undefined ? DEFAULT_UNDO_SEND_SECONDS : parseUndoSendSeconds(rawUndo);

  const rawGlass = readSettingJson(PREF_KEY_GLASS_STYLE);
  const glassStyle = rawGlass === undefined ? DEFAULT_GLASS_STYLE : parseGlassStyle(rawGlass);

  const rawBackdrop = readSettingJson(PREF_KEY_AMBIENT_BACKDROP);
  const ambientBackdrop =
    rawBackdrop === undefined ? DEFAULT_AMBIENT_BACKDROP : parseAmbientBackdrop(rawBackdrop);

  const rawIdle = readSettingJson(PREF_KEY_IMAP_IDLE_ENABLED);
  const imapIdleEnabled = typeof rawIdle === "boolean" ? rawIdle : DEFAULT_IMAP_IDLE_ENABLED;

  const rawBrowserNotif = readSettingJson(PREF_KEY_BROWSER_NOTIFICATIONS_ENABLED);
  const browserNotificationsEnabled =
    typeof rawBrowserNotif === "boolean"
      ? rawBrowserNotif
      : DEFAULT_BROWSER_NOTIFICATIONS_ENABLED;

  const rawSse = readSettingJson(PREF_KEY_SSE_ENABLED);
  const sseEnabled = typeof rawSse === "boolean" ? rawSse : DEFAULT_SSE_ENABLED;

  return {
    undoSendSeconds,
    glassStyle,
    ambientBackdrop,
    imapIdleEnabled,
    browserNotificationsEnabled,
    sseEnabled,
  };
}

export async function GET(req: NextRequest): Promise<NextResponse> {
  const denied = guardReadRequest(req);
  if (denied) return denied;

  const prefs = readAllPreferences();
  return NextResponse.json({
    ok: true,
    ...prefs,
    allowedUndoSendSeconds: UNDO_SEND_OPTIONS,
  });
}

export async function PATCH(req: NextRequest): Promise<NextResponse> {
  const denied = guardMutatingRequest(req);
  if (denied) return denied;

  const demoBlocked = guardDemoModeMutation("修改偏好设置");
  if (demoBlocked) return demoBlocked;

  const bodyResult = await readBoundedJsonBody(req, 8 * 1024);
  if (!bodyResult.ok) {
    return NextResponse.json({ error: bodyResult.error }, { status: bodyResult.status });
  }

  try {
    const parsed = patchPreferencesSchema.parse(bodyResult.data);
    const now = Date.now();

    if (parsed.undoSendSeconds !== undefined) {
      writeSettingJson(PREF_KEY_UNDO_SEND_SECONDS, parsed.undoSendSeconds, now);
    }
    if (parsed.glassStyle !== undefined) {
      writeSettingJson(PREF_KEY_GLASS_STYLE, parsed.glassStyle, now);
    }
    if (parsed.ambientBackdrop !== undefined) {
      writeSettingJson(PREF_KEY_AMBIENT_BACKDROP, parsed.ambientBackdrop, now);
    }
    if (parsed.imapIdleEnabled !== undefined) {
      writeSettingJson(PREF_KEY_IMAP_IDLE_ENABLED, parsed.imapIdleEnabled, now);
    }
    if (parsed.browserNotificationsEnabled !== undefined) {
      writeSettingJson(
        PREF_KEY_BROWSER_NOTIFICATIONS_ENABLED,
        parsed.browserNotificationsEnabled,
        now
      );
    }
    if (parsed.sseEnabled !== undefined) {
      writeSettingJson(PREF_KEY_SSE_ENABLED, parsed.sseEnabled, now);
    }

    const updated = readAllPreferences();
    return NextResponse.json({
      ok: true,
      ...updated,
      allowedUndoSendSeconds: UNDO_SEND_OPTIONS,
    });
  } catch (err) {
    if (err instanceof ZodError) {
      return NextResponse.json(
        { error: err.issues[0]?.message || "偏好设置参数无效" },
        { status: 400 }
      );
    }
    const msg = err instanceof Error ? err.message : "更新偏好设置失败";
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
