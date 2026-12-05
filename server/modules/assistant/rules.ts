import "server-only";

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { LOCALES, type Locale } from "@/server/core/auth";
import { HubError } from "@/server/core/errors";
import { EFFORTS, MAX_TOKENS, type Effort, type LLMSettings } from "@/server/core/llm";
import { configDir, parseYamlFile, yamlBool } from "@/server/core/settings";

export type AssistantRules = {
    model: string;
    models: string[];
    effort: Effort;
    maxSteps: number;
    maxRows: number;
    documentMaxRows: number;
    queryTimeoutS: number;
    historyMessages: number;
    maskCustomers: boolean;
    questionsPerUserDay: number;
    monthlyBudgetUsd: number;
    suggested: Record<Locale, string[]>;
    suggestedIcons: SuggestionIcon[];
    files: { maxPerMessage: number; maxMb: number; maxTextRows: number };
    web: { maxUses: number };
    actions: { addReminder: boolean };
    prompt: string;
};

export const ASSISTANT_DEFAULTS: AssistantRules = {
    model: "claude-sonnet-5-5",
    models: [],
    effort: "medium",
    maxSteps: 10,
    maxRows: 200,
    documentMaxRows: 5000,
    queryTimeoutS: 5,
    historyMessages: 10,
    maskCustomers: true,
    questionsPerUserDay: 50,
    monthlyBudgetUsd: 100,
    suggested: { "uz-Cyrl": [], ru: [] },
    suggestedIcons: [],
    files: { maxPerMessage: 4, maxMb: 20, maxTextRows: 2000 },
    web: { maxUses: 5 },
    actions: { addReminder: false },
    prompt: "",
};

export function assistantRules(kw: Partial<AssistantRules> = {}): AssistantRules {
    const r: AssistantRules = { ...ASSISTANT_DEFAULTS, ...kw };
    if (!EFFORTS.includes(r.effort)) throw new HubError(`assistant.yaml: effort - low | medium | high | xhigh | max bo'lishi kerak, berilgan: ${r.effort}`, "config");
    if (!r.models.includes(r.model)) r.models = [r.model, ...r.models];
    if (r.maxSteps < 1 || r.maxRows < 1 || !(r.queryTimeoutS > 0)) throw new HubError("assistant.yaml: max_steps, max_rows, query_timeout_s musbat bo'lishi kerak", "config");
    return r;
}

export function llmSettings(r: AssistantRules): LLMSettings {
    return { model: r.model, effort: r.effort, maxTokens: MAX_TOKENS };
}

const strs = (v: unknown): string[] => (Array.isArray(v) ? v.map((x) => String(x)) : []);
const num = (v: unknown, fallback: number): number => {
    if (v === undefined || v === null) return fallback;
    const n = Number(v);
    if (!Number.isFinite(n)) throw new HubError(`assistant.yaml: son bo'lishi kerak: ${JSON.stringify(v)}`, "config");
    return n;
};

export const SUGGESTION_ICONS = ["database", "timer", "activity", "search"] as const;
export type SuggestionIcon = (typeof SUGGESTION_ICONS)[number];

function icons(v: unknown): SuggestionIcon[] {
    return strs(v).map((x) => {
        if (!(SUGGESTION_ICONS as readonly string[]).includes(x)) throw new HubError(`assistant.yaml: suggested_icons - ${SUGGESTION_ICONS.join(" | ")}, berilgan: ${x}`, "config");
        return x as SuggestionIcon;
    });
}

function suggested(v: unknown): Record<Locale, string[]> {
    if (Array.isArray(v)) return Object.fromEntries(LOCALES.map((l) => [l, strs(v)])) as Record<Locale, string[]>;
    const m = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
    return Object.fromEntries(LOCALES.map((l) => [l, strs(m[l])])) as Record<Locale, string[]>;
}

export function loadRules(dir = configDir()): AssistantRules {
    const path = join(dir, "modules", "assistant.yaml");
    const raw = (existsSync(path) ? (parseYamlFile(path) ?? {}) : {}) as Record<string, unknown>;
    const limits = (raw.limits ?? {}) as Record<string, unknown>;
    const files = (raw.files ?? {}) as Record<string, unknown>;
    const web = (raw.web ?? {}) as Record<string, unknown>;
    const actions = (raw.actions ?? {}) as Record<string, unknown>;
    const promptMd = join(dir, "modules", "assistant", "prompt.md");
    const d = ASSISTANT_DEFAULTS;
    return assistantRules({
        model: String(raw.model ?? d.model),
        models: strs(raw.models),
        effort: String(raw.effort ?? d.effort) as Effort,
        maxSteps: Math.trunc(num(raw.max_steps, d.maxSteps)),
        maxRows: Math.trunc(num(raw.max_rows, d.maxRows)),
        documentMaxRows: Math.trunc(num(raw.document_max_rows, d.documentMaxRows)),
        queryTimeoutS: num(raw.query_timeout_s, d.queryTimeoutS),
        historyMessages: Math.trunc(num(raw.history_messages, d.historyMessages)),
        maskCustomers: yamlBool(raw.mask_customers, "assistant.yaml: mask_customers", d.maskCustomers),
        questionsPerUserDay: Math.trunc(num(limits.questions_per_user_day, d.questionsPerUserDay)),
        monthlyBudgetUsd: num(limits.monthly_budget_usd, d.monthlyBudgetUsd),
        suggested: suggested(raw.suggested),
        suggestedIcons: icons(raw.suggested_icons),
        web: { maxUses: Math.trunc(num(web.max_uses, d.web.maxUses)) },
        actions: { addReminder: yamlBool(actions.add_reminder, "assistant.yaml: actions.add_reminder", d.actions.addReminder) },
        files: {
            maxPerMessage: Math.trunc(num(files.max_per_message, d.files.maxPerMessage)),
            maxMb: num(files.max_mb, d.files.maxMb),
            maxTextRows: Math.trunc(num(files.max_text_rows, d.files.maxTextRows)),
        },
        prompt: existsSync(promptMd) ? readFileSync(promptMd, "utf8").trim() : "",
    });
}
