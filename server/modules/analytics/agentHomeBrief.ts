import "server-only";

import { addDays, parseDateTime } from "@/server/core/dates";
import type { AgentDef, AgentFinding, AgentOutcome } from "@/server/core/registry";
import { latestBrief, myRating } from "@/server/core/agents";
import { staleHours } from "@/server/core/settings";
import { one } from "@/server/core/sql";
import type { Db } from "@/server/core/db";
import { defaultKeys } from "@/server/modules/base";
import type { Orgs } from "@/server/core/sql";

import { loadAnalytics, loadDailyRules } from "./config";
import { dailyAmounts, thisMonth } from "./daily";
import { homeAlerts } from "./queries/home";

export const HOME_BRIEF_AGENT = "home_brief";

export function homeBriefFindings(db: Db, orgs: Orgs, asOf: string): { input: Record<string, unknown>; findings: AgentFinding[] } {
    const findings: AgentFinding[] = [];
    const yesterday = addDays(asOf, -1);
    const sold = dailyAmounts(db, orgs)[yesterday] ?? 0;
    findings.push({ code: "yesterday_sales", ref: "yesterday", data: { date: yesterday, sales: Math.round(sold) } });
    const m = thisMonth(db, orgs, loadDailyRules(), asOf);
    if (m.kunlar > 0) {
        findings.push({
            code: "month_pace",
            ref: "month",
            data: {
                sales: Math.round(m.sotuv),
                changePct: m.ozgarish === null ? null : Math.round(m.ozgarish * 1000) / 10,
                forecast: m.prognoz === null ? null : Math.round(m.prognoz),
                workDaysPassed: m.kunlar,
            },
        });
        if (m.reja) findings.push({ code: "plan_progress", ref: "plan", data: { plan: Math.round(m.reja.reja), donePct: Math.round(m.reja.bajarildi * 1000) / 10 } });
        else findings.push({ code: "plan_missing", ref: "plan", data: {} });
    }
    for (const a of homeAlerts(db, { orgs }, loadAnalytics())) {
        const names = (a.items ?? []).slice(0, 3).map((i) => i.nomi);
        findings.push({ code: a.code, ref: a.code, data: { count: a.count, ...(a.amount ? { amount: Math.round(a.amount) } : {}), ...(names.length ? { names } : {}) } });
    }
    const counts: Record<string, number> = {};
    for (const f of findings) counts[f.code] = (counts[f.code] ?? 0) + 1;
    return { input: { asOf, counts }, findings };
}

export function homeBriefAgent(): AgentDef {
    return {
        id: HOME_BRIEF_AGENT,
        title: "Bugungi xulosa",
        brief: { allowLatin: ["A-", "B-", "C-", "C", "C'"] },
        async run(ctx): Promise<AgentOutcome> {
            const { db, asOf } = ctx;
            const synced = parseDateTime(one<string>(db, "SELECT MAX(finished_at) FROM sync_log WHERE status = 'ok'"));
            if (!synced || Date.now() - synced.getTime() > staleHours() * 3_600_000) return { status: "skipped", reason: "stale_data" };
            const r = homeBriefFindings(db, defaultKeys(db), asOf);
            return { status: "ok", input: r.input, findings: r.findings };
        },
    };
}

export type HomeBrief = { runId: number; at: string; text: string; rating: "up" | "down" | null };

export function latestHomeBrief(db: Db, locale: "uz-Cyrl" | "ru", login: string, asOf: string): HomeBrief | null {
    const b = latestBrief(db, HOME_BRIEF_AGENT, addDays(asOf, -1));
    const text = b?.summary[locale]?.trim();
    return b && text ? { runId: b.runId, at: b.at, text, rating: myRating(db, b.runId, login) } : null;
}
