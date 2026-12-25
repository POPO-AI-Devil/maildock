import crypto from "node:crypto";
import { asc, eq } from "drizzle-orm";
import { z } from "zod";
import { getDbContext, type DbContext } from "@/db";
import { accounts, mailRules, messages } from "@/db/schema";
import { updateMessageFtsFolderRole } from "@/db/search";
import type {
  MailRuleAction,
  MailRuleCondition,
  MailRuleRecord,
} from "@/lib/v2-types";
import { validateCustomFolderName } from "./custom-folder";

export const MAX_MAIL_RULES = 50;
export const MAX_CONDITIONS_PER_RULE = 10;
export const MAX_ACTIONS_PER_RULE = 5;
export const MAX_RULE_VALUE_LENGTH = 200;
export const MAX_REGEX_PATTERN_LENGTH = 120;
export const MAX_REGEX_UNBOUNDED_QUANTIFIERS = 1;
export const MAX_REGEX_TOTAL_QUANTIFIERS = 6;
export const MAX_REGEX_OPTIONAL_QUANTIFIERS = 3;
export const MAX_REGEX_VARIABLE_BOUNDED_QUANTIFIERS = 2;
export const MAX_REGEX_EVAL_TEXT_LENGTH = 4096;

const noNullOrCrLf = (val: string) => !/[\r\n\0]/.test(val);

export const ruleConditionSchema = z.object({
  field: z.enum(["from", "to", "cc", "subject", "body", "has_attachments", "account"]),
  operator: z.enum([
    "contains",
    "not_contains",
    "equals",
    "not_equals",
    "starts_with",
    "ends_with",
    "matches_regex",
    "is_true",
    "is_false",
  ]),
  value: z.string().max(MAX_RULE_VALUE_LENGTH).refine(noNullOrCrLf, "规则条件不能包含换行或控制字符"),
  caseSensitive: z.boolean().optional(),
});

export const ruleActionSchema = z.object({
  type: z.enum([
    "mark_read",
    "star",
    "archive",
    "move_folder",
    "move_custom_folder",
    "delete",
    "mark_junk",
    "snooze",
  ]),
  value: z.string().max(120).refine(noNullOrCrLf, "规则动作参数包含非法字符").optional(),
});

export const createRuleSchema = z.object({
  name: z
    .string()
    .trim()
    .min(1, "请输入规则名称")
    .max(100, "规则名称不能超过 100 字符")
    .refine(noNullOrCrLf, "规则名称包含非法控制字符"),
  enabled: z.boolean().optional().default(true),
  priority: z.coerce.number().int().min(1).max(10000).optional().default(100),
  accountId: z.string().trim().min(1).max(128).nullable().optional().default(null),
  matchMode: z.enum(["all", "any"]).optional().default("all"),
  conditions: z
    .array(ruleConditionSchema)
    .min(1, "至少需要一条匹配条件")
    .max(MAX_CONDITIONS_PER_RULE, `单条规则最多允许 ${MAX_CONDITIONS_PER_RULE} 个条件`),
  actions: z
    .array(ruleActionSchema)
    .min(1, "至少需要一个执行动作")
    .max(MAX_ACTIONS_PER_RULE, `单条规则最多允许 ${MAX_ACTIONS_PER_RULE} 个动作`),
});

export const updateRuleSchema = z.object({
  id: z.string().trim().min(1, "缺少规则 ID").max(128),
  name: z
    .string()
    .trim()
    .min(1)
    .max(100)
    .refine(noNullOrCrLf, "规则名称包含非法控制字符")
    .optional(),
  enabled: z.boolean().optional(),
  priority: z.coerce.number().int().min(1).max(10000).optional(),
  accountId: z.string().trim().min(1).max(128).nullable().optional(),
  matchMode: z.enum(["all", "any"]).optional(),
  conditions: z
    .array(ruleConditionSchema)
    .min(1)
    .max(MAX_CONDITIONS_PER_RULE)
    .optional(),
  actions: z
    .array(ruleActionSchema)
    .min(1)
    .max(MAX_ACTIONS_PER_RULE)
    .optional(),
});

/**
 * Validates that a regex pattern is bounded and free of catastrophic-backtracking
 * constructs (nested quantifiers, quantified alternations, backreferences, lookarounds).
 */
export function assertSafeRegexPattern(rawPattern: string): RegExp {
  if (!rawPattern || typeof rawPattern !== "string") {
    throw new Error("正则表达式不能为空。");
  }
  if (rawPattern.length > MAX_REGEX_PATTERN_LENGTH) {
    throw new Error(`为防止 ReDoS，正则表达式长度不得超过 ${MAX_REGEX_PATTERN_LENGTH} 字符。`);
  }
  if (/[\r\n\0]/.test(rawPattern)) {
    throw new Error("正则表达式包含非法控制字符。");
  }

  // Disallow backreferences and lookarounds which complicate complexity guarantees
  if (/\\[1-9]|\\k</.test(rawPattern)) {
    throw new Error("安全策略禁止在过滤规则中使用正则反向引用。");
  }
  if (/\(\?[=!<]/.test(rawPattern)) {
    throw new Error("安全策略禁止在过滤规则中使用前瞻或后瞻正则断言。");
  }

  // Static structural scan: reject nested quantifiers, quantified alternations,
  // excess unbounded quantifiers, and adjacent unbounded quantifiers at the same level.
  const stack: Array<{
    hasQuantifier: boolean;
    hasAlternation: boolean;
    prevAtomUnbounded: boolean;
  }> = [{ hasQuantifier: false, hasAlternation: false, prevAtomUnbounded: false }];

  const isQuantifierAt = (
    src: string,
    idx: number
  ): {
    len: number;
    unbounded: boolean;
    canBeEmpty: boolean;
    variableBounded: boolean;
  } | null => {
    const ch = src[idx];
    if (!ch) return null;
    if (ch === "*") {
      const lazy = src[idx + 1] === "?" ? 2 : 1;
      return { len: lazy, unbounded: true, canBeEmpty: true, variableBounded: false };
    }
    if (ch === "+") {
      const lazy = src[idx + 1] === "?" ? 2 : 1;
      return { len: lazy, unbounded: true, canBeEmpty: false, variableBounded: false };
    }
    if (ch === "?") {
      const lazy = src[idx + 1] === "?" ? 2 : 1;
      return { len: lazy, unbounded: false, canBeEmpty: true, variableBounded: false };
    }
    if (ch === "{") {
      const tail = src.slice(idx);
      const m = tail.match(/^\{(\d+)(?:,(\d*))?\}\??/);
      if (m) {
        const lower = Number(m[1]);
        const upper = m[2];
        const unbounded = upper === "" || (upper !== undefined && Number(upper) > 20);
        const canBeEmpty = lower === 0;
        const variableBounded = !unbounded && upper !== undefined && Number(upper) > lower;
        return { len: m[0].length, unbounded, canBeEmpty, variableBounded };
      }
    }
    return null;
  };

  let inCharClass = false;
  let totalUnboundedQuantifiers = 0;
  let totalQuantifiers = 0;
  let totalOptionalQuantifiers = 0;
  let totalVariableBoundedQuantifiers = 0;

  const applyQuantifier = (
    frame: { hasQuantifier: boolean; hasAlternation: boolean; prevAtomUnbounded: boolean },
    q: { len: number; unbounded: boolean; canBeEmpty: boolean; variableBounded: boolean }
  ) => {
    totalQuantifiers += 1;
    if (totalQuantifiers > MAX_REGEX_TOTAL_QUANTIFIERS) {
      throw new Error(
        `为防止 ReDoS，单条正则最多允许 ${MAX_REGEX_TOTAL_QUANTIFIERS} 个量词。`
      );
    }
    if (q.canBeEmpty) {
      totalOptionalQuantifiers += 1;
      if (totalOptionalQuantifiers > MAX_REGEX_OPTIONAL_QUANTIFIERS) {
        throw new Error(
          `为防止 ReDoS，单条正则最多允许 ${MAX_REGEX_OPTIONAL_QUANTIFIERS} 个可空量词（? / * / {0,n}）。`
        );
      }
    }
    if (q.variableBounded) {
      totalVariableBoundedQuantifiers += 1;
      if (totalVariableBoundedQuantifiers > MAX_REGEX_VARIABLE_BOUNDED_QUANTIFIERS) {
        throw new Error(
          `为防止 ReDoS，单条正则最多允许 ${MAX_REGEX_VARIABLE_BOUNDED_QUANTIFIERS} 个可变区间量词（{m,n} 且 n > m）。`
        );
      }
    }
    if (q.unbounded) {
      totalUnboundedQuantifiers += 1;
      if (totalUnboundedQuantifiers > MAX_REGEX_UNBOUNDED_QUANTIFIERS) {
        throw new Error(
          `为防止 ReDoS，单条正则最多允许 ${MAX_REGEX_UNBOUNDED_QUANTIFIERS} 个无界量词（* / + / {m,}）。`
        );
      }
      if (frame.prevAtomUnbounded) {
        throw new Error("检测到同层相邻重复无界量词，可能引发多项式 ReDoS 回溯风暴。");
      }
      frame.prevAtomUnbounded = true;
    } else if (!q.canBeEmpty) {
      frame.prevAtomUnbounded = false;
    }
    frame.hasQuantifier = true;
  };

  for (let i = 0; i < rawPattern.length; i++) {
    const ch = rawPattern[i]!;
    const top = stack[stack.length - 1]!;

    if (inCharClass) {
      if (ch === "\\") {
        i += 1;
        continue;
      }
      if (ch === "]") {
        inCharClass = false;
        const q = isQuantifierAt(rawPattern, i + 1);
        if (q) {
          applyQuantifier(top, q);
          i += q.len;
        } else {
          top.prevAtomUnbounded = false;
        }
      }
      continue;
    }

    if (ch === "\\") {
      const nextCh = rawPattern[i + 1];
      if (nextCh === undefined) {
        throw new Error("正则表达式尾部存在未转义的反斜杠。");
      }
      i += 1;
      const isBoundaryEscape = nextCh === "b" || nextCh === "B";
      const q = isQuantifierAt(rawPattern, i + 1);
      if (q) {
        if (isBoundaryEscape) {
          throw new Error("边界断言后不允许添加量词。");
        }
        applyQuantifier(top, q);
        i += q.len;
      } else if (!isBoundaryEscape) {
        top.prevAtomUnbounded = false;
      }
      continue;
    }

    if (ch === "[") {
      inCharClass = true;
      continue;
    }

    if (ch === "(") {
      if (stack.length >= 6) {
        throw new Error("正则括号嵌套层数过多（最多 5 层）。");
      }
      stack.push({ hasQuantifier: false, hasAlternation: false, prevAtomUnbounded: false });
      if (rawPattern[i + 1] === "?" && rawPattern[i + 2] === ":") {
        i += 2;
      }
      continue;
    }

    if (ch === ")") {
      if (stack.length <= 1) {
        throw new Error("正则表达式括号不匹配。");
      }
      const popped = stack.pop()!;
      const parent = stack[stack.length - 1]!;
      const q = isQuantifierAt(rawPattern, i + 1);
      if (q) {
        if (popped.hasQuantifier || popped.hasAlternation) {
          throw new Error("检测到潜在 ReDoS 高危正则模式（禁止嵌套量词或带量词的分支组）。");
        }
        applyQuantifier(parent, q);
        i += q.len;
      } else {
        if (popped.hasQuantifier) {
          parent.hasQuantifier = true;
        }
        if (popped.hasAlternation) {
          parent.hasAlternation = true;
        }
        if (popped.prevAtomUnbounded) {
          parent.prevAtomUnbounded = true;
        } else if (!popped.hasQuantifier) {
          parent.prevAtomUnbounded = false;
        }
      }
      continue;
    }

    if (ch === "|") {
      top.hasAlternation = true;
      top.prevAtomUnbounded = false;
      continue;
    }

    const unexpectedQ = isQuantifierAt(rawPattern, i);
    if (unexpectedQ) {
      throw new Error("检测到非法或连续重复量词，可能引发 ReDoS 回溯风暴。");
    }

    if (ch === "^" || ch === "$") {
      continue;
    }

    const q = isQuantifierAt(rawPattern, i + 1);
    if (q) {
      applyQuantifier(top, q);
      i += q.len;
    } else {
      top.prevAtomUnbounded = false;
    }
  }

  try {
    return new RegExp(rawPattern, "i");
  } catch {
    throw new Error("正则表达式语法无效，请检查后重试。");
  }
}

function validateRuleConditionsAndActions(
  conditions: MailRuleCondition[],
  actions: MailRuleAction[]
): MailRuleAction[] {
  for (const cond of conditions) {
    if (cond.operator === "matches_regex") {
      assertSafeRegexPattern(cond.value);
    }
  }

  const normalizedActions: MailRuleAction[] = [];
  for (const action of actions) {
    if (action.type === "move_custom_folder") {
      const safeName = validateCustomFolderName(action.value ?? "");
      normalizedActions.push({ type: action.type, value: safeName });
    } else if (action.type === "move_folder") {
      const val = (action.value ?? "").trim();
      const standardRoles = new Set(["inbox", "archive", "trash", "junk"]);
      if (standardRoles.has(val.toLowerCase())) {
        normalizedActions.push({ type: action.type, value: val.toLowerCase() });
      } else {
        const safeName = validateCustomFolderName(val);
        normalizedActions.push({ type: "move_custom_folder", value: safeName });
      }
    } else {
      normalizedActions.push(action);
    }
  }

  return normalizedActions;
}

function parseStoredConditions(rawJson: string): {
  matchMode: "all" | "any";
  conditions: MailRuleCondition[];
} {
  try {
    const parsed = JSON.parse(rawJson) as unknown;
    if (Array.isArray(parsed)) {
      return { matchMode: "all", conditions: parsed as MailRuleCondition[] };
    }
    if (
      parsed &&
      typeof parsed === "object" &&
      "conditions" in parsed &&
      Array.isArray((parsed as { conditions: unknown }).conditions)
    ) {
      const obj = parsed as { matchMode?: unknown; conditions: MailRuleCondition[] };
      return {
        matchMode: obj.matchMode === "any" ? "any" : "all",
        conditions: obj.conditions,
      };
    }
  } catch {
    // Ignore malformed JSON
  }
  return { matchMode: "all", conditions: [] };
}

function serializeConditions(matchMode: "all" | "any", conditions: MailRuleCondition[]): string {
  if (matchMode === "all") {
    return JSON.stringify(conditions);
  }
  return JSON.stringify({ matchMode, conditions });
}

function parseStoredActions(rawJson: string): MailRuleAction[] {
  try {
    const parsed = JSON.parse(rawJson);
    return Array.isArray(parsed) ? (parsed as MailRuleAction[]) : [];
  } catch {
    return [];
  }
}

function toRuleRecord(row: typeof mailRules.$inferSelect): MailRuleRecord {
  const { matchMode, conditions } = parseStoredConditions(row.conditionsJson);
  return {
    id: row.id,
    name: row.name,
    enabled: row.enabled,
    priority: row.priority,
    accountId: row.accountId,
    matchMode,
    conditions,
    actions: parseStoredActions(row.actionsJson),
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
  };
}

export function listRules(): MailRuleRecord[] {
  const ctx = getDbContext();
  const rows = ctx.db
    .select()
    .from(mailRules)
    .orderBy(asc(mailRules.priority), asc(mailRules.createdAt))
    .all();
  return rows.map(toRuleRecord);
}

export function createRule(rawInput: z.input<typeof createRuleSchema>): MailRuleRecord {
  const parsed = createRuleSchema.parse(rawInput);
  const ctx = getDbContext();

  const existingCount = ctx.db.select({ id: mailRules.id }).from(mailRules).all().length;
  if (existingCount >= MAX_MAIL_RULES) {
    throw new Error(`过滤规则数量已达上限（最多 ${MAX_MAIL_RULES} 条），请先清理旧规则。`);
  }

  if (parsed.accountId) {
    const acc = ctx.db.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, parsed.accountId)).get();
    if (!acc) {
      throw new Error("规则关联的邮箱账号不存在。");
    }
  }

  const normalizedActions = validateRuleConditionsAndActions(parsed.conditions, parsed.actions);

  const now = Date.now();
  const id = crypto.randomUUID();
  const row: typeof mailRules.$inferInsert = {
    id,
    name: parsed.name,
    enabled: parsed.enabled,
    priority: parsed.priority,
    accountId: parsed.accountId ?? null,
    conditionsJson: serializeConditions(parsed.matchMode, parsed.conditions),
    actionsJson: JSON.stringify(normalizedActions),
    createdAt: now,
    updatedAt: now,
  };

  ctx.db.insert(mailRules).values(row).run();
  return toRuleRecord(ctx.db.select().from(mailRules).where(eq(mailRules.id, id)).get()!);
}

export function updateRule(rawInput: z.input<typeof updateRuleSchema>): MailRuleRecord {
  const parsed = updateRuleSchema.parse(rawInput);
  const ctx = getDbContext();
  const existing = ctx.db.select().from(mailRules).where(eq(mailRules.id, parsed.id)).get();
  if (!existing) {
    throw new Error("规则不存在");
  }

  if (parsed.accountId) {
    const acc = ctx.db.select({ id: accounts.id }).from(accounts).where(eq(accounts.id, parsed.accountId)).get();
    if (!acc) {
      throw new Error("规则关联的邮箱账号不存在。");
    }
  }

  const existingConds = parseStoredConditions(existing.conditionsJson);
  const nextMatchMode = parsed.matchMode ?? existingConds.matchMode;
  const nextConditions = parsed.conditions ?? existingConds.conditions;
  const nextActions = validateRuleConditionsAndActions(
    nextConditions,
    parsed.actions ?? parseStoredActions(existing.actionsJson)
  );

  const now = Date.now();
  ctx.db
    .update(mailRules)
    .set({
      name: parsed.name ?? existing.name,
      enabled: parsed.enabled ?? existing.enabled,
      priority: parsed.priority ?? existing.priority,
      accountId: parsed.accountId !== undefined ? parsed.accountId : existing.accountId,
      conditionsJson: serializeConditions(nextMatchMode, nextConditions),
      actionsJson: JSON.stringify(nextActions),
      updatedAt: now,
    })
    .where(eq(mailRules.id, parsed.id))
    .run();

  return toRuleRecord(ctx.db.select().from(mailRules).where(eq(mailRules.id, parsed.id)).get()!);
}

export function deleteRule(id: string): { deleted: boolean } {
  const ctx = getDbContext();
  const res = ctx.db.delete(mailRules).where(eq(mailRules.id, id)).run();
  return { deleted: res.changes > 0 };
}

export interface RuleMatchMessageContext {
  accountId: string;
  accountEmail?: string;
  fromName: string;
  fromAddress: string;
  toJson: string;
  ccJson: string;
  subject: string;
  textBody: string;
  hasAttachments: boolean;
}

function getFieldValue(msg: RuleMatchMessageContext, field: MailRuleCondition["field"]): string {
  switch (field) {
    case "from":
      return `${msg.fromName} ${msg.fromAddress}`.trim();
    case "to":
      return msg.toJson;
    case "cc":
      return msg.ccJson;
    case "subject":
      return msg.subject;
    case "body":
      return msg.textBody.slice(0, MAX_REGEX_EVAL_TEXT_LENGTH);
    case "account":
      return `${msg.accountId} ${msg.accountEmail ?? ""}`.trim();
    case "has_attachments":
      return msg.hasAttachments ? "true" : "false";
  }
}

function compileConditionRegex(condition: MailRuleCondition): RegExp {
  const base = assertSafeRegexPattern(condition.value);
  return condition.caseSensitive ? new RegExp(base.source, "") : base;
}

function regexCacheKey(condition: MailRuleCondition): string {
  return `${condition.caseSensitive ? "cs" : "ci"}:${condition.value}`;
}

export function evaluateRuleCondition(
  condition: MailRuleCondition,
  msg: RuleMatchMessageContext,
  compiledRegexCache?: Map<string, RegExp>
): boolean {
  if (condition.field === "has_attachments") {
    if (condition.operator === "is_true") return msg.hasAttachments;
    if (condition.operator === "is_false") return !msg.hasAttachments;
  }

  const rawFieldVal = getFieldValue(msg, condition.field);
  const rawTarget = condition.value;
  const fieldVal = condition.caseSensitive ? rawFieldVal : rawFieldVal.toLowerCase();
  const targetVal = condition.caseSensitive ? rawTarget : rawTarget.toLowerCase();

  switch (condition.operator) {
    case "contains":
      return targetVal.length > 0 && fieldVal.includes(targetVal);
    case "not_contains":
      return !targetVal || !fieldVal.includes(targetVal);
    case "equals":
      return fieldVal.trim() === targetVal.trim();
    case "not_equals":
      return fieldVal.trim() !== targetVal.trim();
    case "starts_with":
      return targetVal.length > 0 && fieldVal.startsWith(targetVal);
    case "ends_with":
      return targetVal.length > 0 && fieldVal.endsWith(targetVal);
    case "matches_regex": {
      const key = regexCacheKey(condition);
      let re = compiledRegexCache?.get(key);
      if (!re) {
        re = compileConditionRegex(condition);
        compiledRegexCache?.set(key, re);
      }
      const bounded = rawFieldVal.slice(0, MAX_REGEX_EVAL_TEXT_LENGTH);
      return re.test(bounded);
    }
    case "is_true":
      return msg.hasAttachments;
    case "is_false":
      return !msg.hasAttachments;
  }
}

export function doesRuleMatchMessage(
  rule: MailRuleRecord,
  msg: RuleMatchMessageContext,
  compiledRegexCache?: Map<string, RegExp>
): boolean {
  if (!rule.enabled) return false;
  if (rule.accountId && rule.accountId !== msg.accountId) return false;
  if (rule.conditions.length === 0) return false;

  if (rule.matchMode === "any") {
    return rule.conditions.some((c) => evaluateRuleCondition(c, msg, compiledRegexCache));
  }
  return rule.conditions.every((c) => evaluateRuleCondition(c, msg, compiledRegexCache));
}

export function precompileRulesRegexCache(rules: MailRuleRecord[]): Map<string, RegExp> {
  const compiledRegexCache = new Map<string, RegExp>();
  for (const rule of rules) {
    for (const cond of rule.conditions) {
      if (cond.operator === "matches_regex") {
        const key = regexCacheKey(cond);
        if (!compiledRegexCache.has(key)) {
          compiledRegexCache.set(key, compileConditionRegex(cond));
        }
      }
    }
  }
  return compiledRegexCache;
}

function applyRulesToMessageRow(
  ctx: DbContext,
  msg: typeof messages.$inferSelect,
  enabledRules: MailRuleRecord[],
  accountEmailMap: Map<string, string>,
  compiledRegexCache: Map<string, RegExp>,
  now: number
): { matched: boolean; updated: boolean; matchedRuleIds: string[] } {
  if (msg.folderRole === "trash" || msg.folderRole === "junk") {
    return { matched: false, updated: false, matchedRuleIds: [] };
  }

  const matchCtx: RuleMatchMessageContext = {
    accountId: msg.accountId,
    accountEmail: accountEmailMap.get(msg.accountId),
    fromName: msg.fromName,
    fromAddress: msg.fromAddress,
    toJson: msg.toJson,
    ccJson: msg.ccJson,
    subject: msg.subject,
    textBody: msg.textBody,
    hasAttachments: msg.hasAttachments,
  };

  const matchedRules = enabledRules.filter((rule) =>
    doesRuleMatchMessage(rule, matchCtx, compiledRegexCache)
  );
  if (matchedRules.length === 0) {
    return { matched: false, updated: false, matchedRuleIds: [] };
  }

  let nextRead = msg.isRead;
  let nextStarred = msg.isStarred;
  let nextArchived = msg.isArchived;
  let nextRole = msg.folderRole;
  let nextCustomFolder = msg.customFolder;
  let nextSnoozedUntil = msg.snoozedUntil;

  for (const rule of matchedRules) {
    for (const action of rule.actions) {
      if (action.type === "mark_read") {
        nextRead = true;
      } else if (action.type === "star") {
        nextStarred = true;
      } else if (action.type === "archive") {
        nextRole = "archive";
        nextArchived = true;
      } else if (action.type === "delete") {
        nextRole = "trash";
        nextArchived = false;
      } else if (action.type === "mark_junk") {
        nextRole = "junk";
        nextArchived = false;
      } else if (action.type === "move_custom_folder" && action.value) {
        nextCustomFolder = validateCustomFolderName(action.value);
      } else if (action.type === "move_folder" && action.value) {
        if (["inbox", "archive", "trash", "junk"].includes(action.value)) {
          nextRole = action.value;
          nextArchived = action.value === "archive";
        } else {
          nextCustomFolder = validateCustomFolderName(action.value);
        }
      } else if (action.type === "snooze") {
        const minutes = Math.max(5, Math.min(Number(action.value || 1440) || 1440, 525600));
        nextSnoozedUntil = now + minutes * 60_000;
      }
    }
  }

  const changed =
    nextRead !== msg.isRead ||
    nextStarred !== msg.isStarred ||
    nextArchived !== msg.isArchived ||
    nextRole !== msg.folderRole ||
    nextCustomFolder !== msg.customFolder ||
    nextSnoozedUntil !== msg.snoozedUntil;

  if (changed) {
    ctx.db
      .update(messages)
      .set({
        isRead: nextRead,
        isStarred: nextStarred,
        isArchived: nextArchived,
        folderRole: nextRole,
        customFolder: nextCustomFolder,
        snoozedUntil: nextSnoozedUntil,
        updatedAt: now,
      })
      .where(eq(messages.id, msg.id))
      .run();

    if (nextRole !== msg.folderRole) {
      updateMessageFtsFolderRole(ctx, msg.id, nextRole);
    }
  }

  return {
    matched: true,
    updated: changed,
    matchedRuleIds: matchedRules.map((r) => r.id),
  };
}

/**
 * Evaluates and applies enabled mail filtering rules to a single synced message.
 */
export function applyRulesToMessage(
  messageId: string,
  options: {
    enabledRules?: MailRuleRecord[];
    accountEmailMap?: Map<string, string>;
    compiledRegexCache?: Map<string, RegExp>;
    nowMs?: number;
  } = {}
): { matched: boolean; updated: boolean; matchedRuleIds: string[] } {
  if (options.enabledRules && options.enabledRules.length === 0) {
    return { matched: false, updated: false, matchedRuleIds: [] };
  }

  const ctx = getDbContext();
  const msg = ctx.db.select().from(messages).where(eq(messages.id, messageId)).get();
  if (!msg || msg.folderRole === "trash" || msg.folderRole === "junk") {
    return { matched: false, updated: false, matchedRuleIds: [] };
  }

  const enabledRules = options.enabledRules ?? listRules().filter((r) => r.enabled);
  if (enabledRules.length === 0) {
    return { matched: false, updated: false, matchedRuleIds: [] };
  }

  let accountEmailMap = options.accountEmailMap;
  if (!accountEmailMap) {
    const acc = ctx.db
      .select({ id: accounts.id, email: accounts.email })
      .from(accounts)
      .where(eq(accounts.id, msg.accountId))
      .get();
    accountEmailMap = new Map(acc ? [[acc.id, acc.email]] : []);
  }

  const compiledRegexCache = options.compiledRegexCache ?? precompileRulesRegexCache(enabledRules);
  const now = options.nowMs ?? Date.now();

  return ctx.sqlite.transaction(() =>
    applyRulesToMessageRow(ctx, msg, enabledRules, accountEmailMap, compiledRegexCache, now)
  )();
}

export function applyRulesToExistingMessages(options: { ruleId?: string; accountId?: string } = {}): {
  evaluated: number;
  matched: number;
  updated: number;
} {
  const ctx = getDbContext();
  const allRules = listRules().filter((r) => r.enabled && (!options.ruleId || r.id === options.ruleId));
  if (allRules.length === 0) {
    return { evaluated: 0, matched: 0, updated: 0 };
  }

  const compiledRegexCache = precompileRulesRegexCache(allRules);
  const accountRows = ctx.db.select({ id: accounts.id, email: accounts.email }).from(accounts).all();
  const accountEmailMap = new Map(accountRows.map((a) => [a.id, a.email]));

  const msgRows = options.accountId
    ? ctx.db.select().from(messages).where(eq(messages.accountId, options.accountId)).all()
    : ctx.db.select().from(messages).all();

  let matched = 0;
  let updated = 0;
  const now = Date.now();

  ctx.sqlite.transaction(() => {
    for (const msg of msgRows) {
      const outcome = applyRulesToMessageRow(
        ctx,
        msg,
        allRules,
        accountEmailMap,
        compiledRegexCache,
        now
      );
      if (outcome.matched) matched += 1;
      if (outcome.updated) updated += 1;
    }
  })();

  return {
    evaluated: msgRows.length,
    matched,
    updated,
  };
}
