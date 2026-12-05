import "server-only";

import type { Locale } from "@/server/core/auth";
import type { Db } from "@/server/core/db";
import type { AgentFinding } from "@/server/core/registry";
import { myRating } from "@/server/core/agents";
import { one, rows } from "@/server/core/sql";

import { ADVISOR_AGENT } from "./agentAdvisor";
import { unmaskAdvisor } from "./advisor";

export type AdvisorData = Record<string, string | number | boolean | null | string[]>;
export type AdvisorItem = { code: string; ref: string; priority: "high" | "medium" | "low"; action: string | null; name: string | null; key: string | null; data: AdvisorData };
export type AdvisorView = { runId: number; at: string; summary: string | null; rating: "up" | "down" | null; items: AdvisorItem[] };

const PRIORITY: Record<string, AdvisorItem["priority"]> = { cash_runway: "high", debtor_aged: "high", payables_overdue: "high", overdue_growth: "medium", debt_concentration: "medium", expense_spike: "medium", margin_drop: "medium", fx_share: "low" };

export function advisorView(db: Db, locale: Locale, login: string): AdvisorView | null {
    const r = rows<{ id: number; started_at: string; brief: string | null; findings: string | null }>(
        db,
        "SELECT id, started_at, brief, findings FROM agent_runs WHERE agent = :a AND status = 'ok' ORDER BY id DESC LIMIT 1",
        { a: ADVISOR_AGENT },
    )[0];
    if (!r) return null;
    const findings = (r.findings ? JSON.parse(r.findings) : []) as AgentFinding[];
    const brief = r.brief ? (JSON.parse(r.brief) as { summary: Record<Locale, string>; items: { code: string; ref: string; priority: AdvisorItem["priority"]; action?: string }[] }) : null;
    const byRef = new Map(findings.map((f) => [`${f.code}/${f.ref}`, f]));
    const picked = brief?.items.length ? brief.items : findings.map((f) => ({ code: f.code, ref: f.ref, priority: PRIORITY[f.code] ?? "low", action: undefined }));
    const items = picked.flatMap((it): AdvisorItem[] => {
        const f = byRef.get(`${it.code}/${it.ref}`);
        if (!f) return [];
        const key = typeof f.data.key === "string" ? f.data.key : null;
        const name = key ? one<string>(db, "SELECT name FROM customers WHERE key = :k", { k: key }) : null;
        return [{ code: it.code, ref: it.ref, priority: it.priority, action: it.action ?? null, name, key, data: f.data as AdvisorData }];
    });
    const summary = brief?.summary[locale] ? unmaskAdvisor(db, brief.summary[locale], findings) : null;
    return { runId: r.id, at: r.started_at, summary, rating: r.brief ? myRating(db, r.id, login) : null, items };
}
