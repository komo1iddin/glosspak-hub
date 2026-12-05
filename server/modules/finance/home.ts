import "server-only";

import { today as todayLocal, type IsoDate } from "@/server/core/dates";
import type { Db } from "@/server/core/db";
import type { Orgs } from "@/server/core/sql";

import { ageRanges } from "./engine";
import { type Metric, pnlPage, ym } from "./pnl";
import { ageOf, debts, overview, type Overview } from "./queries";
import { AGE_PARTS, type FinanceRules } from "./rules";

export type LastMonthProfit = { oy: string; sof: Metric; sofMarja: number | null };

export function lastMonthProfit(db: Db, orgs: Orgs, today: IsoDate = todayLocal()): LastMonthProfit | null {
    const current = ym(today);
    const done = pnlPage(db, orgs, null, null, today).period.available.filter((m) => m < current);
    if (!done.length) return null;
    const last = done[done.length - 1];
    const k = pnlPage(db, orgs, last, last, today).kpi!;
    return { oy: last, sof: k.sof, sofMarja: k.sofMarja.value };
}

export type OverdueAlert = {
    code: "overdue_receivables";
    level: "red";
    count: number;
    amount: number;
    overdueDays: number;
    top: { key: string; nomi: string | null; amount: number }[];
};

export const HOME_KPI = ["cash", "cashNaqd", "cashBank", "debt", "debtors", "overdue", "overdueShare", "advance", "payable", "suppliers", "prepaid", "net"] as const;
export type HomeKpi = Pick<Overview["kpi"], (typeof HOME_KPI)[number]>;

export type HomeStrip = { asOf: IsoDate | null; kpi: HomeKpi; profit: LastMonthProfit | null; alerts: OverdueAlert[] };

export function home(db: Db, orgs: Orgs, rules: FinanceRules, today: IsoDate = todayLocal()): HomeStrip {
    const o = overview(db, orgs, rules);
    const k = o.kpi;
    const late = o.rows.filter((r) => r.muddatiOtgan > 0);
    const alerts: OverdueAlert[] = late.length
        ? [
              {
                  code: "overdue_receivables",
                  level: "red",
                  count: late.length,
                  amount: k.overdue,
                  overdueDays: rules.overdueDays,
                  top: [...late]
                      .sort((a, b) => b.muddatiOtgan - a.muddatiOtgan)
                      .slice(0, 5)
                      .map((r) => ({ key: r.key, nomi: r.nomi, amount: r.muddatiOtgan })),
              },
          ]
        : [];
    const kpi = Object.fromEntries(HOME_KPI.map((key) => [key, k[key]])) as HomeKpi;
    return { asOf: o.asOf, kpi, profit: lastMonthProfit(db, orgs, today), alerts };
}

export type PartnerDebt = {
    asOf: IsoDate | null;
    overdueDays: number;
    qarz: number;
    muddatiOtgan: number;
    avans: number;
    ages: { index: number; from: number; to: number | null; amount: number }[];
    bizQarzmiz: number;
    bizAvans: number;
};

export function partner(db: Db, key: string, orgs: Orgs, rules: FinanceRules): PartnerDebt {
    const [day, list] = debts(db, "finance_receivables", orgs, rules);
    const [, suppliers] = debts(db, "finance_payables", orgs, rules);
    const mine = list.find((r) => r.key === key);
    const theirs = suppliers.find((r) => r.key === key);
    const ranges = ageRanges(rules.ageDays);
    return {
        asOf: day,
        overdueDays: rules.overdueDays,
        qarz: mine ? mine.qarz : 0,
        muddatiOtgan: mine ? mine.muddatiOtgan : 0,
        avans: mine ? mine.avans : 0,
        ages: Array.from({ length: AGE_PARTS }, (_, i) => ({ index: i, ...ranges[i], amount: mine ? ageOf(mine, i) : 0 })),
        bizQarzmiz: theirs ? theirs.qarz : 0,
        bizAvans: theirs ? theirs.avans : 0,
    };
}

export function overdueByCustomer(db: Db, orgs: Orgs, rules: FinanceRules): Record<string, number> {
    const [, list] = debts(db, "finance_receivables", orgs, rules);
    return Object.fromEntries(list.filter((r) => r.muddatiOtgan > 0).map((r) => [r.key, r.muddatiOtgan]));
}
