"use client";

import { apiRequest } from "@/lib/client/api";
import type { ScheduledSendRecord } from "@/lib/v2-types";
import type {
  AmbientBackdropId,
  GlassStyle,
  ScheduledSendKind,
  UndoSendSeconds,
} from "@/lib/v22-types";

export interface UserPreferencesDto {
  undoSendSeconds: UndoSendSeconds;
  glassStyle?: GlassStyle;
  ambientBackdrop?: AmbientBackdropId;
  imapIdleEnabled: boolean;
  browserNotificationsEnabled: boolean;
  sseEnabled?: boolean;
  allowedUndoSendSeconds?: readonly UndoSendSeconds[];
}

export interface RestoredUndoAttachmentPayload {
  filename: string;
  mimeType: string;
  contentBase64: string;
}

export interface RestoredUndoInlineImagePayload {
  cid: string;
  filename: string;
  mimeType: string;
  contentBase64: string;
}

export interface RestoredUndoDraftPayload {
  accountId: string;
  to: string[];
  cc: string[];
  bcc: string[];
  subject: string;
  textBody: string;
  htmlBody?: string;
  inReplyTo?: string;
  references?: string;
  draftMessageId?: string;
  restoredAttachments?: RestoredUndoAttachmentPayload[];
  restoredInlineImages?: RestoredUndoInlineImagePayload[];
  droppedAttachments?: string[];
  droppedInlineImagesCount?: number;
  kind: ScheduledSendKind;
}

export interface QueuedUndoSendItem {
  id: string;
  accountId: string;
  subject: string;
  to: string[];
  sendAt: number;
  delaySeconds: number;
  kind: "undo_grace";
}

export async function fetchPreferencesApi(): Promise<UserPreferencesDto> {
  return apiRequest<UserPreferencesDto>("/api/settings/preferences");
}

export async function updatePreferencesApi(
  patch: Partial<
    Pick<
      UserPreferencesDto,
      | "undoSendSeconds"
      | "glassStyle"
      | "ambientBackdrop"
      | "imapIdleEnabled"
      | "browserNotificationsEnabled"
      | "sseEnabled"
    >
  >
): Promise<UserPreferencesDto> {
  return apiRequest<UserPreferencesDto>("/api/settings/preferences", {
    method: "PATCH",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify(patch),
  });
}

export async function fetchPendingUndoSendsApi(): Promise<QueuedUndoSendItem[]> {
  const data = await apiRequest<{ scheduledSends: ScheduledSendRecord[] }>(
    "/api/scheduled-sends?status=pending&kind=undo_grace"
  );
  const now = Date.now();
  return (Array.isArray(data.scheduledSends) ? data.scheduledSends : []).map((rec) => {
    const remainingSec = Math.max(1, Math.ceil((rec.sendAt - now) / 1000));
    const inferredDelay = Math.max(
      remainingSec,
      Math.round((rec.sendAt - rec.createdAt) / 1000) || 30
    );
    return {
      id: rec.id,
      accountId: rec.accountId,
      subject: rec.payload.subject,
      to: rec.payload.to,
      sendAt: rec.sendAt,
      delaySeconds: inferredDelay,
      kind: "undo_grace",
    };
  });
}

export async function queueUndoSendFormApi(
  formData: FormData,
  delaySeconds: number
): Promise<{
  item: QueuedUndoSendItem;
  scheduledSend: ScheduledSendRecord;
}> {
  const data = await apiRequest<{ ok: boolean; scheduledSend: ScheduledSendRecord }>(
    "/api/scheduled-sends",
    {
      method: "POST",
      body: formData,
    }
  );

  const rec = data.scheduledSend;
  return {
    scheduledSend: rec,
    item: {
      id: rec.id,
      accountId: rec.accountId,
      subject: rec.payload.subject,
      to: rec.payload.to,
      sendAt: rec.sendAt,
      delaySeconds,
      kind: "undo_grace",
    },
  };
}

export async function sendScheduledNowApi(id: string): Promise<{
  ok: true;
  messageId: string;
  smtpMessageId: string;
  scheduledSend: ScheduledSendRecord;
}> {
  return apiRequest(`/api/scheduled-sends/${encodeURIComponent(id)}/send-now`, {
    method: "POST",
  });
}

export async function undoScheduledSendApi(id: string): Promise<{
  ok: true;
  draft: RestoredUndoDraftPayload;
  scheduledSend: ScheduledSendRecord;
}> {
  return apiRequest(`/api/scheduled-sends/${encodeURIComponent(id)}`, {
    method: "DELETE",
  });
}
