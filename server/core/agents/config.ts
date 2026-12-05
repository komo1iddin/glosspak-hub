import "server-only";

import { existsSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { HubError } from "../errors";
import { EFFORTS, type Effort } from "../llmTypes";
import { configDir, parseYamlFile, yamlBool } from "../settings";

export type AgentConfig = {
    id: string;
    enabled: boolean;
    everyDays: number | null;
    weekdays: number[] | null;
    time: string;
    brief: boolean;
    model: string;
    effort: Effort;
    telegram: boolean;
};

export const MIN_EVAL_CASES = 6;

export const promptPath = (id: string, dir = configDir()) => join(dir, "agents", `${id}.md`);
export const evalPath = (id: string, dir = configDir()) => join(dir, "agents", `${id}.eval.yaml`);

export function agentPrompt(id: string, dir = configDir()): string | null {
    const p = promptPath(id, dir);
    return existsSync(p) ? readFileSync(p, "utf8").trim() : null;
}

export function evalCount(id: string, dir = configDir()): number {
    const p = evalPath(id, dir);
    if (!existsSync(p)) return 0;
    const cases = ((parseYamlFile(p) ?? {}) as { cases?: unknown }).cases;
    return Array.isArray(cases) ? cases.length : 0;
}

const TIME = /^([01]\d|2[0-3]):[0-5]\d$/;

export function loadAgentsConfig(dir = configDir()): AgentConfig[] {
    const path = join(dir, "agents.yaml");
    if (!existsSync(path)) return [];
    const raw = ((parseYamlFile(path) ?? {}) as { agents?: Record<string, Record<string, unknown>> }).agents ?? {};
    return Object.entries(raw).map(([id, a]) => {
        const name = `agents.yaml: ${id}`;
        const everyDays = a.every_days === undefined || a.every_days === null ? null : Math.trunc(Number(a.every_days));
        const weekdays = Array.isArray(a.weekdays) ? a.weekdays.map((d) => Math.trunc(Number(d))) : null;
        const time = String(a.time ?? "09:00");
        const effort = String(a.effort ?? "medium") as Effort;
        if (everyDays !== null && !(everyDays >= 1)) throw new HubError(`${name}: every_days 1 yoki ko'p bo'lishi kerak`, "config");
        if (weekdays?.some((d) => d < 1 || d > 7)) throw new HubError(`${name}: weekdays 1..7`, "config");
        if (!TIME.test(time)) throw new HubError(`${name}: time "HH:MM" bo'lishi kerak`, "config");
        if (!EFFORTS.includes(effort)) throw new HubError(`${name}: effort - ${EFFORTS.join(" | ")}`, "config");
        const cfg: AgentConfig = {
            id, enabled: yamlBool(a.enabled, `${name}: enabled`, false), everyDays, weekdays, time,
            brief: yamlBool(a.brief, `${name}: brief`, true), model: String(a.model ?? "claude-haiku-5-5"), effort, telegram: yamlBool(a.telegram, `${name}: telegram`, false),
        };
        if (cfg.enabled && cfg.brief && (!agentPrompt(id, dir) || evalCount(id, dir) < MIN_EVAL_CASES)) {
            throw new HubError(`${name}: yoqish uchun config/agents/${id}.md va kamida ${MIN_EVAL_CASES} holatli ${id}.eval.yaml kerak (ADR 0014)`, "config");
        }
        return cfg;
    });
}
