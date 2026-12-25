"use client";

import { useEffect, useState } from "react";
import {
  applyRulesApi,
  createRuleApi,
  deleteRuleApi,
  fetchAccounts,
  fetchRulesApi,
  updateRuleApi,
  type ClientAccount,
} from "@/lib/client/api";
import { getTranslator, type I18nKey } from "@/lib/client/i18n";
import { useMaildockPreferences } from "@/lib/client/preferences";
import type {
  MailRuleActionType,
  MailRuleConditionField,
  MailRuleConditionOperator,
  MailRuleRecord,
} from "@/lib/v2-types";
import {
  CheckCircleIcon,
  FilterIcon,
  LoaderIcon,
  PlusIcon,
  TrashIcon,
} from "./Icons";

export function RulesSettingsPanel({
  accounts: propAccounts,
  onRulesApplied,
}: {
  accounts?: ClientAccount[];
  onRulesApplied?: () => void;
}) {
  const { locale } = useMaildockPreferences();
  const tr = getTranslator(locale);

  const [rules, setRules] = useState<MailRuleRecord[]>([]);
  const [accounts, setAccounts] = useState<ClientAccount[]>(propAccounts ?? []);
  const [loading, setLoading] = useState(true);
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  // Form state
  const [name, setName] = useState("");
  const [accountId, setAccountId] = useState<string>("");
  const [matchMode, setMatchMode] = useState<"all" | "any">("all");
  const [field, setField] = useState<MailRuleConditionField>("subject");
  const [operator, setOperator] = useState<MailRuleConditionOperator>("contains");
  const [value, setValue] = useState("");
  const [actionType, setActionType] = useState<MailRuleActionType>("archive");
  const [customFolderName, setCustomFolderName] = useState("");

  useEffect(() => {
    let active = true;
    Promise.all([fetchRulesApi(), propAccounts ? Promise.resolve(propAccounts) : fetchAccounts()])
      .then(([rulesList, accList]) => {
        if (!active) return;
        setRules(rulesList);
        setAccounts(accList);
      })
      .catch((err) => {
        if (active) setError(err instanceof Error ? err.message : tr("rules.errLoadFail"));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [propAccounts, tr]);

  const handleCreateRule = async () => {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const created = await createRuleApi({
        name: name.trim(),
        accountId: accountId || null,
        matchMode,
        conditions: [
          {
            field,
            operator,
            value:
              operator === "is_true" || operator === "is_false" ? "true" : value.trim(),
          },
        ],
        actions: [
          {
            type: actionType,
            ...(actionType === "move_custom_folder" ? { value: customFolderName.trim() } : {}),
          },
        ],
      });
      setRules((prev) => [...prev, created]);
      setName("");
      setValue("");
      setCustomFolderName("");
      setCreating(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : tr("rules.errSaveFail"));
    } finally {
      setBusy(false);
    }
  };

  const handleToggleRule = async (rule: MailRuleRecord) => {
    setError(null);
    try {
      const updated = await updateRuleApi({ id: rule.id, enabled: !rule.enabled });
      setRules((prev) => prev.map((r) => (r.id === rule.id ? updated : r)));
    } catch (err) {
      setError(err instanceof Error ? err.message : tr("rules.errUpdateFail"));
    }
  };

  const handleDeleteRule = async (id: string) => {
    setError(null);
    try {
      await deleteRuleApi(id);
      setRules((prev) => prev.filter((r) => r.id !== id));
    } catch (err) {
      setError(err instanceof Error ? err.message : tr("rules.errDeleteFail"));
    }
  };

  const handleRunNow = async () => {
    setError(null);
    setNotice(null);
    setBusy(true);
    try {
      const res = await applyRulesApi();
      setNotice(
        `${tr("rules.appliedPrefix")} ${res.evaluated} ${tr("rules.appliedMid")} ${
          res.matched
        } ${tr("rules.appliedSuffix")} (${res.updated})`
      );
      onRulesApplied?.();
    } catch (err) {
      setError(err instanceof Error ? err.message : tr("rules.errApplyFail"));
    } finally {
      setBusy(false);
    }
  };

  const fieldLabel = (f: string) => {
    const key = `rules.field.${f}` as I18nKey;
    return tr(key);
  };

  const opLabel = (op: string) => {
    const key = `rules.op.${op}` as I18nKey;
    return tr(key);
  };

  const actionLabel = (type: string) => {
    const key = `rules.action.${type}` as I18nKey;
    return tr(key);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h3 className="text-[14px] font-semibold text-[var(--md-text)]">{tr("rules.heading")}</h3>
          <p className="mt-0.5 text-[12px] text-[var(--md-text-2)]">{tr("rules.desc")}</p>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={busy || rules.length === 0}
            onClick={() => void handleRunNow()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] px-3 py-1.5 text-[12px] font-medium text-[var(--md-text)] transition hover:bg-[var(--md-hover)] disabled:opacity-50"
          >
            {busy ? (
              <LoaderIcon className="h-3.5 w-3.5" />
            ) : (
              <FilterIcon className="h-3.5 w-3.5 text-[var(--md-accent)]" />
            )}
            <span>{busy ? tr("rules.running") : tr("rules.runNow")}</span>
          </button>

          <button
            type="button"
            onClick={() => setCreating((v) => !v)}
            className="inline-flex items-center gap-1 rounded-lg bg-[var(--md-primary)] px-3 py-1.5 text-[12px] font-medium text-[var(--md-primary-fg)] transition hover:bg-[var(--md-primary-hover)]"
          >
            <PlusIcon className="h-3.5 w-3.5" />
            <span>{tr("rules.addRule")}</span>
          </button>
        </div>
      </div>

      {error && (
        <div
          style={{
            borderColor: "var(--md-danger-border)",
            backgroundColor: "var(--md-danger-bg)",
            color: "var(--md-danger-text)",
          }}
          className="rounded-xl border px-3.5 py-2 text-[12px]"
        >
          {error}
        </div>
      )}

      {notice && (
        <div
          style={{
            borderColor: "var(--md-ok-border)",
            backgroundColor: "var(--md-ok-bg)",
            color: "var(--md-ok-text)",
          }}
          className="flex items-center gap-2 rounded-xl border px-3.5 py-2 text-[12px]"
        >
          <CheckCircleIcon className="h-4 w-4 shrink-0" />
          <span>{notice}</span>
        </div>
      )}

      {creating && (
        <div className="space-y-3 rounded-xl border border-[var(--md-border)] bg-[var(--md-bg)] p-4">
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <label className="block space-y-1 sm:col-span-2">
              <span className="text-[11.5px] font-medium text-[var(--md-text-2)]">
                {tr("rules.nameLabel")}
              </span>
              <input
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder={tr("rules.namePlaceholder")}
                className="w-full rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] px-2.5 py-1.5 text-[12.5px] text-[var(--md-text)] outline-none focus:border-[var(--md-accent)]"
              />
            </label>

            <label className="block space-y-1">
              <span className="text-[11.5px] font-medium text-[var(--md-text-2)]">
                {tr("rules.scopeLabel")}
              </span>
              <select
                value={accountId}
                onChange={(e) => setAccountId(e.target.value)}
                className="w-full rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] px-2.5 py-1.5 text-[12.5px] text-[var(--md-text)] outline-none focus:border-[var(--md-accent)]"
              >
                <option value="">{tr("rules.scopeAll")}</option>
                {accounts.map((acc) => (
                  <option key={acc.id} value={acc.id}>
                    {acc.displayName || acc.email}
                  </option>
                ))}
              </select>
            </label>
          </div>

          <div className="grid grid-cols-1 gap-2 sm:grid-cols-4">
            <select
              value={matchMode}
              onChange={(e) => setMatchMode(e.target.value as "all" | "any")}
              className="rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] px-2.5 py-1.5 text-[12px] text-[var(--md-text)]"
            >
              <option value="all">{tr("rules.matchAll")}</option>
              <option value="any">{tr("rules.matchAny")}</option>
            </select>

            <select
              value={field}
              onChange={(e) => {
                const nextField = e.target.value as MailRuleConditionField;
                setField(nextField);
                if (nextField === "has_attachments") {
                  setOperator("is_true");
                } else if (operator === "is_true" || operator === "is_false") {
                  setOperator("contains");
                }
              }}
              className="rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] px-2.5 py-1.5 text-[12px] text-[var(--md-text)]"
            >
              <option value="from">{tr("rules.field.from")}</option>
              <option value="subject">{tr("rules.field.subject")}</option>
              <option value="body">{tr("rules.field.body")}</option>
              <option value="to">{tr("rules.field.to")}</option>
              <option value="account">{tr("rules.field.account")}</option>
              <option value="has_attachments">{tr("rules.field.has_attachments")}</option>
            </select>

            <select
              value={operator}
              onChange={(e) => setOperator(e.target.value as MailRuleConditionOperator)}
              className="rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] px-2.5 py-1.5 text-[12px] text-[var(--md-text)]"
            >
              {field === "has_attachments" ? (
                <>
                  <option value="is_true">{tr("rules.op.is_true")}</option>
                  <option value="is_false">{tr("rules.op.is_false")}</option>
                </>
              ) : (
                <>
                  <option value="contains">{tr("rules.op.contains")}</option>
                  <option value="not_contains">{tr("rules.op.not_contains")}</option>
                  <option value="equals">{tr("rules.op.equals")}</option>
                  <option value="starts_with">{tr("rules.op.starts_with")}</option>
                  <option value="ends_with">{tr("rules.op.ends_with")}</option>
                  <option value="matches_regex">{tr("rules.op.matches_regex")}</option>
                </>
              )}
            </select>

            {operator !== "is_true" && operator !== "is_false" && (
              <input
                type="text"
                value={value}
                onChange={(e) => setValue(e.target.value)}
                placeholder={tr("rules.valuePlaceholder")}
                className="rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] px-2.5 py-1.5 text-[12px] text-[var(--md-text)] outline-none focus:border-[var(--md-accent)]"
              />
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              value={actionType}
              onChange={(e) => setActionType(e.target.value as MailRuleActionType)}
              className="rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] px-2.5 py-1.5 text-[12px] text-[var(--md-text)]"
            >
              <option value="archive">{tr("rules.action.archive")}</option>
              <option value="star">{tr("rules.action.star")}</option>
              <option value="mark_read">{tr("rules.action.mark_read")}</option>
              <option value="move_custom_folder">{tr("rules.action.move_custom_folder")}</option>
              <option value="delete">{tr("rules.action.delete")}</option>
              <option value="mark_junk">{tr("rules.action.mark_junk")}</option>
            </select>

            {actionType === "move_custom_folder" && (
              <input
                type="text"
                value={customFolderName}
                onChange={(e) => setCustomFolderName(e.target.value)}
                placeholder={tr("rules.folderPlaceholder")}
                className="min-w-[180px] flex-1 rounded-lg border border-[var(--md-border)] bg-[var(--md-surface)] px-2.5 py-1.5 text-[12px] text-[var(--md-text)] outline-none focus:border-[var(--md-accent)]"
              />
            )}

            <div className="ml-auto flex items-center gap-2">
              <button
                type="button"
                onClick={() => setCreating(false)}
                className="rounded-lg border border-[var(--md-border)] px-3 py-1.5 text-[12px] text-[var(--md-text-2)] hover:bg-[var(--md-hover)]"
              >
                {tr("common.cancel")}
              </button>
              <button
                type="button"
                disabled={
                  busy ||
                  !name.trim() ||
                  (operator !== "is_true" && operator !== "is_false" && !value.trim()) ||
                  (actionType === "move_custom_folder" && !customFolderName.trim())
                }
                onClick={() => void handleCreateRule()}
                className="rounded-lg bg-[var(--md-primary)] px-3.5 py-1.5 text-[12px] font-medium text-[var(--md-primary-fg)] transition hover:bg-[var(--md-primary-hover)] disabled:opacity-50"
              >
                {tr("rules.saveRule")}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Rules List */}
      {loading ? (
        <div className="py-8 text-center text-[12px] text-[var(--md-text-3)]">
          {tr("rules.loading")}
        </div>
      ) : rules.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--md-border)] p-6 text-center text-[12px] text-[var(--md-text-3)]">
          {tr("rules.empty")}
        </div>
      ) : (
        <div className="space-y-2">
          {rules.map((rule) => {
            const scopeAcc = rule.accountId
              ? accounts.find((a) => a.id === rule.accountId)
              : null;
            return (
              <div
                key={rule.id}
                className="flex items-center justify-between gap-3 rounded-xl border border-[var(--md-border)] bg-[var(--md-bg)] px-3.5 py-2.5"
              >
                <div className="min-w-0 space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="truncate text-[13px] font-semibold text-[var(--md-text)]">
                      {rule.name}
                    </span>
                    <span className="rounded-full border border-[var(--md-border)] bg-[var(--md-surface-2)] px-2 py-0.5 text-[10.5px] text-[var(--md-text-2)]">
                      {scopeAcc ? scopeAcc.displayName || scopeAcc.email : tr("rules.scopeAll")}
                    </span>
                  </div>
                  <div className="flex flex-wrap items-center gap-1.5 text-[11.5px] text-[var(--md-text-3)]">
                    {rule.conditions.map((c, idx) => (
                      <span key={idx} className="rounded bg-[var(--md-surface)] px-1.5 py-0.5">
                        {fieldLabel(c.field)} {opLabel(c.operator)}{" "}
                        {c.operator !== "is_true" && c.operator !== "is_false" ? `“${c.value}”` : ""}
                      </span>
                    ))}
                    <span>→</span>
                    {rule.actions.map((a, idx) => (
                      <span
                        key={idx}
                        className="rounded bg-[var(--md-selected)] px-1.5 py-0.5 font-medium text-[var(--md-text)]"
                      >
                        {actionLabel(a.type)}
                        {a.value ? `: ${a.value}` : ""}
                      </span>
                    ))}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-2">
                  <button
                    type="button"
                    role="switch"
                    aria-checked={rule.enabled}
                    onClick={() => void handleToggleRule(rule)}
                    className={`relative inline-flex h-5 w-9 shrink-0 cursor-pointer items-center rounded-full border transition-colors ${
                      rule.enabled
                        ? "border-transparent bg-[var(--md-accent)]"
                        : "border-[var(--md-border)] bg-[var(--md-surface-2)]"
                    }`}
                  >
                    <span
                      className={`inline-block h-3.5 w-3.5 transform rounded-full bg-white shadow-sm transition-transform ${
                        rule.enabled ? "translate-x-4.5" : "translate-x-0.5"
                      }`}
                    />
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleDeleteRule(rule.id)}
                    aria-label={tr("common.delete")}
                    className="rounded-lg p-1 text-[var(--md-text-3)] transition hover:bg-[var(--md-danger-bg)] hover:text-[var(--md-danger-text)]"
                  >
                    <TrashIcon className="h-3.5 w-3.5" />
                  </button>
                </div>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
