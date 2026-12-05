import "server-only";

import { latestReconciliation } from "../reconcile";

import type { Db } from "../db/connection";
import { nowLocal, today } from "../dates";
import { errorMessage } from "../errors";
import { ClaudeLLM, costUsd, MAX_TOKENS, type LLM } from "../llm";
import { sendReport } from "../notify";
import type { AgentDef, AgentOutcome, ModuleManifest } from "../registry/types";
import type { Settings } from "../settings";
import { exec, one, rows } from "../sql";
import { makeBrief } from "./brief";
import { agentPrompt, loadAgentsConfig, type AgentConfig } from "./config";
import { agentDue, nextRunDate } from "./schedule";
import { reportError } from "../errorLog";

export type AgentRunSummary = { id: number; agent: string; status: string; reason: string; briefStatus: string; costUsd: number };

export function collectAgents(modules: readonly ModuleManifest[]): AgentDef[] {
    const out = new Map<string, AgentDef>();
    for (const m of modules) for (const a of m.agents?.() ?? []) {
        if (out.has(a.id)) throw new Error(`agent '${a.id}' ikki modulda`);
        out.set(a.id, a);
    }
    return [...out.values()];
}

const DISABLED = (id: string): AgentConfig => ({ id, enabled: false, everyDays: null, weekdays: null, time: "00:00", brief: false, model: "claude-haiku-5-5", effort: "low", telegram: false });

export function lastSuccess(db: Db, agent: string): string | null {
    return one<string>(db, "SELECT MAX(substr(started_at, 1, 10)) FROM agent_runs WHERE agent = :a AND status IN ('ok', 'waiting')", { a: agent }) ?? null;
}

export async function runAgent(
    db: Db,
    settings: Settings,
    modules: readonly ModuleManifest[],
    id: string,
    o: { trigger: "schedule" | "manual"; requestedBy?: string; now?: Date; llm?: LLM | null; config?: AgentConfig[] } = { trigger: "manual" },
): Promise<AgentRunSummary> {
    const def = collectAgents(modules).find((a) => a.id === id);
    if (!def) throw new Error(`'${id}' degan agent yo'q`);
    const cfg = (o.config ?? loadAgentsConfig()).find((c) => c.id === id) ?? DISABLED(id);
    const now = o.now ?? new Date();
    const runId = Number(
        exec(db, "INSERT INTO agent_runs (agent, trigger, requested_by, started_at, status) VALUES (:a, :t, :r, :s, 'running')", {
            a: id, t: o.trigger, r: o.requestedBy ?? "", s: nowLocal(now),
        }).lastInsertRowid,
    );
    const finish = (status: string, fields: Record<string, unknown> = {}) => {
        const cols = { status, finished_at: nowLocal(), ...fields };
        exec(db, `UPDATE agent_runs SET ${Object.keys(cols).map((k) => `${k} = :${k}`).join(", ")} WHERE id = :id`, { ...cols, id: runId });
    };
    let outcome: AgentOutcome;
    try {
        outcome = latestReconciliation(db)?.ok === false
            ? { status: "skipped", reason: "reconcile_mismatch" }
            : await def.run({ db, settings, asOf: today(now), trigger: o.trigger, runId, nextRun: nextRunDate(cfg, now) });
    } catch (exc) {
        reportError(`agent.${id}`, exc);
        finish("error", { error: errorMessage(exc) });
        return { id: runId, agent: id, status: "error", reason: "", briefStatus: "", costUsd: 0 };
    }
    if (outcome.status === "skipped") {
        finish("skipped", { reason: outcome.reason });
        if (o.trigger === "schedule") {
            exec(db, "DELETE FROM agent_runs WHERE agent = :a AND id < :id AND trigger = 'schedule' AND status = 'skipped' AND reason = :r AND substr(started_at, 1, 10) = :d", {
                a: id, id: runId, r: outcome.reason, d: nowLocal(now).slice(0, 10),
            });
        }
        return { id: runId, agent: id, status: "skipped", reason: outcome.reason, briefStatus: "", costUsd: 0 };
    }
    let briefStatus = "skipped:off";
    let brief = null;
    let cost = 0;
    let model = "";
    let promptHash = "";
    const prompt = agentPrompt(id);
    const llm = o.llm !== undefined ? o.llm : settings.anthropicApiKey ? new ClaudeLLM(settings.anthropicApiKey, { model: cfg.model, effort: cfg.effort, maxTokens: Math.min(MAX_TOKENS, 4000) }) : null;
    if (cfg.brief && prompt && llm) {
        const r = await makeBrief(llm, { prompt, input: outcome.input, findings: outcome.findings, ...def.brief });
        ({ brief, status: briefStatus, model, promptHash } = r);
        cost = r.model ? costUsd(r.model, r.usage) : 0;
    }
    let error = "";
    if (cfg.telegram && outcome.notify && settings.telegramBotToken && settings.telegramChatId) {
        const locale = settings.telegramLocale;
        try {
            await sendReport(settings.telegramBotToken, settings.telegramChatId, outcome.notify(locale, brief?.summary[locale] ?? null));
        } catch (exc) {
            error = `Telegram: ${errorMessage(exc)}`;
        }
    }
    finish(outcome.status, {
        input: JSON.stringify(outcome.input), findings: JSON.stringify(outcome.findings), ref_kind: outcome.ref?.kind ?? null, ref_id: outcome.ref?.id ?? null,
        brief: brief ? JSON.stringify(brief) : null, brief_status: briefStatus, model, prompt_hash: promptHash, cost_usd: cost, error,
    });
    return { id: runId, agent: id, status: outcome.status, reason: "", briefStatus, costUsd: cost };
}

export async function runDueAgents(db: Db, settings: Settings, modules: readonly ModuleManifest[], now = new Date(), config = loadAgentsConfig()): Promise<AgentRunSummary[]> {
    const ids = new Set(collectAgents(modules).map((a) => a.id));
    const out: AgentRunSummary[] = [];
    for (const cfg of config) {
        if (!ids.has(cfg.id) || !agentDue(cfg, now, lastSuccess(db, cfg.id))) continue;
        try {
            out.push(await runAgent(db, settings, modules, cfg.id, { trigger: "schedule", now, config }));
        } catch (exc) {
            reportError(`agent.${cfg.id}`, exc);
        }
    }
    return out;
}

export function recentRuns(db: Db, agent: string, limit = 14): Record<string, unknown>[] {
    return rows(db, "SELECT id, trigger, requested_by, started_at, finished_at, status, reason, ref_kind, ref_id, brief, brief_status, cost_usd, error, findings FROM agent_runs WHERE agent = :a ORDER BY id DESC LIMIT :n", { a: agent, n: limit });
}
