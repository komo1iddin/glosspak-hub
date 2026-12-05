import "server-only";

import { parseDateTime } from "@/server/core/dates";
import type { Db } from "@/server/core/db";
import type { AgentDef, AgentFinding, AgentOutcome } from "@/server/core/registry";
import { loadModuleConfig, staleHours } from "@/server/core/settings";
import { one } from "@/server/core/sql";
import { defaultKeys } from "@/server/modules/base";

import { PERMISSION } from "./access";
import { ADVISOR_ACTIONS, advisorFindings, advisorRules, unmaskAdvisor } from "./advisor";
import { loadRules } from "./jobs";

export const ADVISOR_AGENT = "finance_advisor";

export const ADVISOR_FORBIDDEN = ["инвестиц", "кредит ол", "кредит бер", "взять кредит", "кредит в банк", "солиқ", "налог", "суд", "валюта курси", "курс валют", "курс доллар"];

export const FINANCE_CHAT_VIEWS = [
    "v_finance_cash", "v_finance_receivables", "v_finance_payables", "v_finance_pnl", "v_finance_cashflow", "v_finance_purchases",
    "v_sales", "v_analytics_daily_sales", "v_analytics_sales_window",
];

export function advisorDynamic(findings: AgentFinding[], db: Db): { template: string; values: Record<string, string> }[] {
    const out: { template: string; values: Record<string, string> }[] = [];
    const debtor = findings.find((f) => f.code === "debtor_aged" || f.code === "debt_concentration");
    const key = typeof debtor?.data.key === "string" ? debtor.data.key : null;
    if (key) out.push({ template: "debtGrowth", values: { code: key, name: one<string>(db, "SELECT name FROM customers WHERE key = :k", { k: key }) ?? debtor!.ref } });
    const spike = findings.find((f) => f.code === "expense_spike");
    if (spike) out.push({ template: "expenseItem", values: { code: spike.ref, name: spike.ref } });
    return out;
}

export function advisorAgent(): AgentDef {
    return {
        id: ADVISOR_AGENT,
        title: "Moliya maslahatchisi",
        permissions: [PERMISSION],
        brief: { actions: ADVISOR_ACTIONS, forbidden: ADVISOR_FORBIDDEN },
        present: unmaskAdvisor,
        chat: { views: FINANCE_CHAT_VIEWS, tools: ["cash_outlook"], dynamic: advisorDynamic },
        async run(ctx): Promise<AgentOutcome> {
            const { db, asOf } = ctx;
            const synced = parseDateTime(one<string>(db, "SELECT MAX(finished_at) FROM sync_log WHERE status = 'ok'"));
            if (!synced || Date.now() - synced.getTime() > staleHours() * 3_600_000) return { status: "skipped", reason: "stale_data" };
            const r = advisorFindings(db, defaultKeys(db), loadRules(), advisorRules(loadModuleConfig("finance")), asOf);
            return { status: "ok", input: { ...r.input, nextRun: ctx.nextRun }, findings: r.findings };
        },
    };
}
