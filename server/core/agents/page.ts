import "server-only";

import { z } from "zod";

import type { ApiContext } from "../api";
import { hasPermission, type Session } from "../auth";
import type { Db } from "../db/connection";
import { nowLocal } from "../dates";
import { HubError } from "../errors";
import { load } from "../registry";
import type { AgentDef, ModuleManifest } from "../registry/types";
import { one } from "../sql";
import { loadAgentsConfig, type AgentConfig } from "./config";
import { myRating } from "./feedback";
import { collectAgents, lastSuccess, recentRuns, runAgent } from "./runner";
import { upcomingRun } from "./schedule";

export type AgentRunView = {
    id: number; trigger: string; requestedBy: string; startedAt: string; finishedAt: string | null; status: string; reason: string;
    summary: string | null; briefStatus: string; costUsd: number; error: string; ref: { kind: string; id: number } | null;
    rating: "up" | "down" | null;
};
export type AgentView = {
    id: string; enabled: boolean; everyDays: number | null; weekdays: number[] | null; time: string; model: string; telegram: boolean;
    next: string | null; last: string | null; running: boolean; runs: AgentRunView[];
};

const RUNNING_MINUTES = 15;

export const canSee = (s: Session, def: AgentDef) => !def.permissions?.length || def.permissions.some((p) => hasPermission(s, p));

const DISABLED = (id: string): AgentConfig => ({ id, enabled: false, everyDays: null, weekdays: null, time: "09:00", brief: false, model: "", effort: "low", telegram: false });

function running(db: Db, agent: string, now: Date): boolean {
    const at = nowLocal(new Date(now.getTime() - RUNNING_MINUTES * 60_000));
    return Boolean(one<number>(db, "SELECT 1 FROM agent_runs WHERE agent = :a AND status = 'running' AND started_at >= :t LIMIT 1", { a: agent, t: at }));
}

function runView(db: Db, r: Record<string, unknown>, s: Session, present?: (text: string) => string): AgentRunView {
    const locale = s.locale;
    const brief = typeof r.brief === "string" ? (JSON.parse(r.brief) as { summary: Record<string, string> }) : null;
    const summary = brief?.summary[locale] ?? null;
    return {
        id: Number(r.id), trigger: String(r.trigger), requestedBy: String(r.requested_by ?? ""), startedAt: String(r.started_at), finishedAt: (r.finished_at as string | null) ?? null,
        status: String(r.status), reason: String(r.reason ?? ""), summary: summary && present ? present(summary) : summary, briefStatus: String(r.brief_status ?? ""),
        costUsd: Number(r.cost_usd ?? 0), error: String(r.error ?? ""), ref: r.ref_kind ? { kind: String(r.ref_kind), id: Number(r.ref_id) } : null,
        rating: brief ? myRating(db, Number(r.id), s.login) : null,
    };
}

export function agentsFor(db: Db, s: Session, modules: readonly ModuleManifest[], config: AgentConfig[] = loadAgentsConfig(), now = new Date()): AgentView[] {
    return collectAgents(modules)
        .filter((d) => canSee(s, d))
        .map((d) => {
            const c = config.find((x) => x.id === d.id) ?? DISABLED(d.id);
            const last = lastSuccess(db, d.id);
            return {
                id: d.id, enabled: c.enabled, everyDays: c.everyDays, weekdays: c.weekdays, time: c.time, model: c.model, telegram: c.telegram,
                next: upcomingRun(c, now, last), last, running: running(db, d.id, now), runs: recentRuns(db, d.id, 14).map((r) => runView(db, r, s, d.present ? (text) => d.present!(db, text, typeof r.findings === "string" ? JSON.parse(r.findings) : []) : undefined)),
            };
        });
}

const runSchema = z.object({ id: z.string().min(1).max(64) });

export async function startRun(c: ApiContext, raw: unknown, modules?: readonly ModuleManifest[]): Promise<Response> {
    const parsed = runSchema.safeParse(raw);
    if (!parsed.success) return Response.json({ code: "bad_request" }, { status: 400 });
    const mods = modules ?? (await load());
    const def = collectAgents(mods).find((d) => d.id === parsed.data.id);
    if (!def || !canSee(c.session, def)) return Response.json({ code: "agent_not_found" }, { status: 404 });
    if (running(c.db, def.id, new Date())) throw new HubError("Agent hozir ishlayapti", "agent_running");
    const run = await runAgent(c.db, c.settings, mods, def.id, { trigger: "manual", requestedBy: c.session.login });
    return Response.json({ run, agent: agentsFor(c.db, c.session, mods).find((a) => a.id === def.id) ?? null });
}
