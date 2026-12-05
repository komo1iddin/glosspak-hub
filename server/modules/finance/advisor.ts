import "server-only";

import { z } from "zod";

import { customerAlias } from "@/server/core/customerAlias";
import type { IsoDate } from "@/server/core/dates";
import type { Db } from "@/server/core/db";
import type { AgentFinding } from "@/server/core/registry";
import { one, orgFilter, rows, type Orgs } from "@/server/core/sql";

import { cashOutlook } from "./aiTools";
import { debts, totals } from "./queries";
import type { FinanceRules } from "./rules";

export const ADVISOR_CODES = ["cash_runway", "overdue_growth", "debtor_aged", "debt_concentration", "payables_overdue", "expense_spike", "margin_drop", "fx_share"] as const;
export const ADVISOR_ACTIONS = ["call_customer", "review_credit", "check_expense", "plan_supplier_payment", "review_purchase_timing", "none"] as const;

export type AdvisorRules = {
    runwayDays: number;
    overdueGrowthPct: number;
    minAmount: number;
    topN: number;
    concentrationPct: number;
    expenseSpikePct: number;
    marginDropPp: number;
    fxSharePct: number;
};

const num = z.number().nonnegative().optional();
const advisorSchema = z.preprocess(
    (v) => v ?? {},
    z.object({
        runway_days: num, overdue_growth_pct: num, min_amount: num, top_n: z.number().int().min(0).max(20).optional(),
        concentration_pct: num, expense_spike_pct: num, margin_drop_pp: num, fx_share_pct: num,
    }),
);

export function advisorRules(raw: unknown): AdvisorRules {
    const y = advisorSchema.parse((raw as { advisor?: unknown } | null)?.advisor);
    return {
        runwayDays: y.runway_days ?? 45, overdueGrowthPct: y.overdue_growth_pct ?? 10, minAmount: y.min_amount ?? 50_000_000, topN: y.top_n ?? 3,
        concentrationPct: y.concentration_pct ?? 20, expenseSpikePct: y.expense_spike_pct ?? 30, marginDropPp: y.margin_drop_pp ?? 2, fxSharePct: y.fx_share_pct ?? 80,
    };
}

const round = (v: number, d = 0) => Math.round(v * 10 ** d) / 10 ** d;
const monthStart = (d: IsoDate) => `${d.slice(0, 7)}-01`;

export type AdvisorResult = { asOf: IsoDate; findings: AgentFinding[]; input: Record<string, unknown> };

export function advisorFindings(db: Db, orgs: Orgs, rules: FinanceRules, a: AdvisorRules, today: IsoDate): AdvisorResult {
    const findings: AgentFinding[] = [];
    const alias = (key: string) => customerAlias(one<string>(db, "SELECT code FROM customers WHERE key = :k", { k: key }) ?? "", key);

    const o = cashOutlook(db, orgs, rules, 30, today);
    if (o.avgMonthNet < 0 && o.daysCashLasts !== null && o.daysCashLasts < a.runwayDays) {
        findings.push({ code: "cash_runway", ref: "cash", data: { days: o.daysCashLasts, cashNow: round(o.cashNow), avgMonthNet: round(o.avgMonthNet), months: o.monthsAveraged, estimate: true } });
    }

    const [day, now] = debts(db, "finance_receivables", orgs, rules);
    const nowT = totals(now);
    const prevDay = day ? one<string>(db, "SELECT MAX(as_of) FROM finance_receivables WHERE as_of <= date(:d, '-7 day')", { d: day }) : null;
    const prev = prevDay ? debts(db, "finance_receivables", orgs, rules, prevDay)[1] : [];
    if (prevDay) {
        const before = totals(prev).overdue;
        const growth = nowT.overdue - before;
        if (before > 0 && growth >= a.minAmount && (growth / before) * 100 >= a.overdueGrowthPct) {
            findings.push({ code: "overdue_growth", ref: "receivables", data: { overdue: round(nowT.overdue), previous: round(before), previousDate: prevDay, growthPct: round((growth / before) * 100, 1) } });
        }
    }
    const before90 = new Map(prev.map((r) => [r.key, r.yosh3]));
    const aged = new Set<string>();
    for (const r of now) {
        if (r.yosh3 >= a.minAmount && (before90.get(r.key) ?? 0) === 0) aged.add(r.key);
    }
    for (const r of [...now].sort((x, y) => y.muddatiOtgan - x.muddatiOtgan).slice(0, a.topN)) if (r.muddatiOtgan >= a.minAmount) aged.add(r.key);
    for (const r of now.filter((x) => aged.has(x.key))) {
        findings.push({ code: "debtor_aged", ref: alias(r.key), data: { key: r.key, debt: round(r.qarz), overdue: round(r.muddatiOtgan), over90: round(r.yosh3), new90: (before90.get(r.key) ?? 0) === 0 && r.yosh3 > 0 } });
    }
    if (nowT.debt > 0) {
        for (const r of now) {
            const share = (r.qarz / nowT.debt) * 100;
            if (share >= a.concentrationPct) findings.push({ code: "debt_concentration", ref: alias(r.key), data: { key: r.key, debt: round(r.qarz), sharePct: round(share, 1), total: round(nowT.debt) } });
        }
    }

    const pay = totals(debts(db, "finance_payables", orgs, rules)[1]);
    if (pay.overdue >= a.minAmount) findings.push({ code: "payables_overdue", ref: "payables", data: { overdue: round(pay.overdue), suppliers: pay.overdueCount, total: round(pay.debt) } });

    const [cond, params] = orgFilter(orgs);
    const last = one<string>(db, `SELECT MAX(month) FROM finance_pnl WHERE kind = 'expense' AND month < :m${cond}`, { m: monthStart(today), ...params });
    if (last) {
        const byAccount = rows<{ account: string; month: string; s: number }>(
            db,
            `SELECT account, month, SUM(amount) AS s FROM finance_pnl WHERE kind = 'expense' AND month <= :last AND month >= date(:last, '-3 month')${cond} GROUP BY account, month`,
            { last, ...params },
        );
        for (const account of new Set(byAccount.map((r) => r.account))) {
            const cur = byAccount.find((r) => r.account === account && r.month === last)?.s ?? 0;
            const earlier = byAccount.filter((r) => r.account === account && r.month < last);
            const avg = earlier.reduce((s, r) => s + r.s, 0) / 3;
            if (avg > 0 && cur - avg >= a.minAmount && ((cur - avg) / avg) * 100 >= a.expenseSpikePct) {
                findings.push({ code: "expense_spike", ref: account, data: { month: last.slice(0, 7), amount: round(cur), average3: round(avg), growthPct: round(((cur - avg) / avg) * 100, 1) } });
            }
        }
    }

    try {
        const sales = rows<{ oy: string; s: number; f: number }>(
            db,
            `SELECT oy, SUM(summa) AS s, SUM(foyda) AS f FROM v_sales WHERE bir_martalik = 0 AND oy < :m${orgFilter(orgs)[0]} GROUP BY oy ORDER BY oy DESC LIMIT 4`,
            { m: monthStart(today), ...params },
        );
        if (sales.length === 4 && sales.every((x) => x.s > 0)) {
            const margin = (sales[0].f / sales[0].s) * 100;
            const before = (sales.slice(1).reduce((s, x) => s + x.f, 0) / sales.slice(1).reduce((s, x) => s + x.s, 0)) * 100;
            if (before - margin >= a.marginDropPp) findings.push({ code: "margin_drop", ref: "margin", data: { month: sales[0].oy.slice(0, 7), marginPct: round(margin, 1), average3Pct: round(before, 1) } });
        }
    } catch {
    }

    const cash = rows<{ currency: string; a: number }>(db, `SELECT currency, SUM(amount) AS a FROM finance_cash WHERE as_of = (SELECT MAX(as_of) FROM finance_cash)${cond} GROUP BY currency`, params);
    const allCash = cash.reduce((s, c) => s + c.a, 0);
    const fx = cash.filter((c) => c.currency !== "UZS").reduce((s, c) => s + c.a, 0);
    if (allCash > 0 && (fx / allCash) * 100 >= a.fxSharePct) findings.push({ code: "fx_share", ref: "cash_fx", data: { fxSharePct: round((fx / allCash) * 100, 1), fx: round(fx), total: round(allCash) } });

    const counts = Object.fromEntries(ADVISOR_CODES.map((c) => [c, findings.filter((f) => f.code === c).length]).filter(([, n]) => n));
    return {
        asOf: day ?? today,
        findings,
        input: {
            asOf: day ?? today, counts,
            rules: { overdueDays: rules.overdueDays, oldestAgeDays: rules.ageDays[rules.ageDays.length - 1], averageMonths: 3, runwayDays: a.runwayDays, snapshotDaysBack: 7 },
            cash: { now: round(o.cashNow), avgMonthNet: round(o.avgMonthNet), daysCashLasts: o.daysCashLasts, monthsAveraged: o.monthsAveraged, estimate: true },
            receivables: { debt: round(nowT.debt), overdue: round(nowT.overdue), debtors: nowT.count },
            payables: { debt: round(pay.debt), overdue: round(pay.overdue) },
        },
    };
}

export function unmaskAdvisor(db: Db, text: string, findings: readonly AgentFinding[]): string {
    const names = new Map<string, string>();
    for (const f of findings) {
        const key = typeof f.data.key === "string" ? f.data.key : null;
        if (!key || names.has(f.ref)) continue;
        const name = one<string>(db, "SELECT name FROM customers WHERE key = :k", { k: key });
        if (name) names.set(f.ref, name);
    }
    if (!names.size) return text;
    const refs = [...names.keys()].sort((a, b) => b.length - a.length).map((r) => r.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"));
    return text.replace(new RegExp(`(${refs.join("|")})(?![0-9A-Za-z-])`, "g"), (m) => names.get(m) ?? m);
}
