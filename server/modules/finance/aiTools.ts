import "server-only";

import { monthStart, today as todayLocal, type IsoDate } from "@/server/core/dates";
import type { Db } from "@/server/core/db";
import { orgFilter, rows, type Orgs } from "@/server/core/sql";

import { outlook, type CashMonth, type Outlook } from "./outlook";
import { overview } from "./queries";
import type { FinanceRules } from "./rules";

export const MAX_DAYS = 365;

export function outlookDays(days: number | null | undefined): number {
    return Math.max(1, Math.min(Math.trunc(Number(days || 30)), MAX_DAYS));
}

export function outlookMonths(db: Db, orgs: Orgs, rules: FinanceRules, today: IsoDate): CashMonth[] {
    const [cond, params] = orgFilter(orgs);
    const got = rows<{ month: string; i: number | null; o: number | null }>(
        db,
        `SELECT month, SUM(inflow) AS i, SUM(outflow) AS o FROM finance_cashflow
         WHERE org_key != '' AND month < :thisMonth${cond}
         GROUP BY month ORDER BY month DESC LIMIT :n`,
        { thisMonth: monthStart(today), n: rules.outlookMonths, ...params },
    );
    return got.map((r) => [r.month.slice(0, 7), Number(r.i || 0), Number(r.o || 0)] as const).reverse();
}

export function cashOutlook(db: Db, orgs: Orgs, rules: FinanceRules, days?: number | null, today: IsoDate = todayLocal()): Outlook {
    const k = overview(db, orgs, rules).kpi;
    return outlook(k.cash, outlookMonths(db, orgs, rules, today), outlookDays(days), {
        receivable: k.debt,
        receivableOverdue: k.overdue,
        payable: k.payable,
        payableOverdue: k.payableOverdue,
    });
}
