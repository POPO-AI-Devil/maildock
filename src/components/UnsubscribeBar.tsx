"use client";

import { getTranslator } from "@/lib/client/i18n";
import { useMaildockPreferences } from "@/lib/client/preferences";
import { parseSafeListUnsubscribe } from "@/lib/mail/unsubscribe";
import { BellOffIcon } from "./Icons";

export function UnsubscribeBar({
  listUnsubscribeUrl,
  onComposeMailto,
}: {
  listUnsubscribeUrl: string | null | undefined;
  onComposeMailto?: (email: string, subject: string) => void;
}) {
  const { locale } = useMaildockPreferences();
  const tr = getTranslator(locale);
  const options = parseSafeListUnsubscribe(listUnsubscribeUrl);

  if (options.length === 0) return null;

  const httpsOpt = options.find((o) => o.type === "https");
  const mailtoOpt = options.find((o) => o.type === "mailto");

  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--md-border)] bg-[var(--md-surface-2)]/70 px-3.5 py-2 text-[12px]">
      <div className="flex items-center gap-2 text-[var(--md-text-2)]">
        <BellOffIcon className="h-3.5 w-3.5 shrink-0 text-[var(--md-accent)]" />
        <span>{tr("unsubscribe.banner")}</span>
      </div>

      <div className="flex flex-wrap items-center gap-1.5">
        {httpsOpt && (
          <a
            href={httpsOpt.url}
            target="_blank"
            rel="noopener noreferrer nofollow"
            className="inline-flex min-h-[44px] items-center rounded-[10px] border border-[var(--md-border)] bg-[var(--md-surface)] px-2.5 py-1 text-[0.75rem] font-medium text-[var(--md-text)] transition hover:border-[var(--md-accent)] hover:bg-[var(--md-hover)] md:min-h-[28px]"
          >
            {tr("unsubscribe.httpsBtn")}
          </a>
        )}
        {mailtoOpt &&
          (onComposeMailto ? (
            <button
              type="button"
              onClick={() => onComposeMailto(mailtoOpt.email, mailtoOpt.subject)}
              className="inline-flex min-h-[44px] items-center rounded-[10px] border border-[var(--md-border)] bg-[var(--md-surface)] px-2.5 py-1 text-[0.75rem] font-medium text-[var(--md-text)] transition hover:border-[var(--md-accent)] hover:bg-[var(--md-hover)] md:min-h-[28px]"
            >
              {tr("unsubscribe.mailtoBtn")}
            </button>
          ) : (
            <a
              href={mailtoOpt.url}
              className="inline-flex min-h-[44px] items-center rounded-[10px] border border-[var(--md-border)] bg-[var(--md-surface)] px-2.5 py-1 text-[0.75rem] font-medium text-[var(--md-text)] transition hover:border-[var(--md-accent)] hover:bg-[var(--md-hover)] md:min-h-[28px]"
            >
              {tr("unsubscribe.mailtoBtn")}
            </a>
          ))}
      </div>
    </div>
  );
}
