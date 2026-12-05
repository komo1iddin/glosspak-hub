import "server-only";

import { today as todayOf } from "@/server/core/dates";
import type { Db } from "@/server/core/db";
import { defaultOrgNames } from "@/server/core/settings";
import { one, orgFilter, type Orgs } from "@/server/core/sql";
import { orgKeys } from "@/server/core/system";

import { currentMonth, getPlans } from "./plans";
import { portalStats, shiftMonth, type StatsTop } from "./stats";

export const DASHBOARD_MONTHS = 6;
export const DASHBOARD_TOP = 5;

export type DashboardMonth = { month: string; amount: number; customers: number; plan: number | null };

export type PortalDashboard = {
    month: string;
    day: number;
    days: number;
    plan: number | null;
    fact: number;
    prevFact: number;
    customers: number;
    months: DashboardMonth[];
    topCustomers: StatsTop[];
    topProducts: StatsTop[];
};

function prevSamePeriod(db: Db, scope: readonly string[], month: string, fullPrev: number, orgs: Orgs): number {
    if (!scope.length) return fullPrev;
    const open = Number(one(db, "SELECT COUNT(*) FROM analytics_sales_window WHERE period = 'joriy' AND substr(start, 1, 7) = :m", { m: month }) ?? 0);
    if (!open) return fullPrev;
    const [oc, op] = orgFilter(orgs, "w.org_key");
    return Number(one(db, `SELECT COALESCE(SUM(w.amount), 0) FROM analytics_sales_window w JOIN products p ON p.key = w.product_key WHERE w.period = 'oldingi' AND p.category IN :cats${oc}`, { cats: [...scope], ...op }) ?? 0);
}

export function portalDashboard(db: Db, userId: number, scope: readonly string[], today: string = todayOf(), orgs: Orgs = orgKeys(db, defaultOrgNames())): PortalDashboard {
    const month = currentMonth(today);
    const series = portalStats(db, scope, { dan: shiftMonth(month, -(DASHBOARD_MONTHS - 1)), gacha: month });
    const now = portalStats(db, scope, { dan: month, gacha: month });
    const plans = getPlans(db, userId, series.months.map((m) => m.month));
    const [y, m] = [Number(month.slice(0, 4)), Number(month.slice(5, 7))];
    return {
        month,
        day: Number(today.slice(8, 10)),
        days: new Date(Date.UTC(y, m, 0)).getUTCDate(),
        plan: plans[month] ?? null,
        fact: now.totals.amount,
        prevFact: prevSamePeriod(db, scope, month, now.prev.amount, orgs),
        customers: now.totals.customers,
        months: series.months.map((x) => ({ month: x.month, amount: x.amount, customers: x.customers, plan: plans[x.month] ?? null })),
        topCustomers: now.topCustomers.slice(0, DASHBOARD_TOP),
        topProducts: now.topProducts.slice(0, DASHBOARD_TOP),
    };
}
