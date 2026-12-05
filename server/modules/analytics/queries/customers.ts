import "server-only";

import type { Db } from "@/server/core/db";
import { pySum } from "@/server/core/round";

import { availableMonths, monthRows, where, type Slice } from "../cube";
import { CUSTOMER_STATUSES, customerStats as statsFrom, type CustomerMonthRow, type CustomerStat, type CustomerStatus } from "../customerStatus";
import { ratio, search } from "../metrics";
import { cohortAverage, cohorts, customerFlow, type Cohort, type CohortAverage, type FlowRow } from "../retention";
import type { AnalyticsRules } from "../rules";

export function oneOffCond(rules: Pick<AnalyticsRules, "oneOffCategories">): string {
    if (!rules.oneOffCategories.length) return "1=0";
    return `kategoriya IN (${rules.oneOffCategories.map((c) => `'${c.replaceAll("'", "''")}'`).join(", ")})`;
}

export type CustomerRow = Omit<CustomerStat, "active" | "monthly"> & { share?: number | null };

export function customerStats(db: Db, sl: Slice, rules: AnalyticsRules): [CustomerStat[], string | null] {
    const months = availableMonths(db);
    if (!months.length) return [[], null];
    const last = months[months.length - 1];
    const [cond, p] = where(sl);
    const oneOff = oneOffCond(rules);
    const raw = monthRows<CustomerMonthRow & Record<string, unknown>>(
        db,
        `SELECT mijoz_key AS key, MAX(mijoz) AS nomi, MAX(mijoz_guruh) AS guruh, oy,
                SUM(summa) AS sales, SUM(foyda) AS profit, COUNT(DISTINCT kod) AS products,
                SUM(CASE WHEN ${oneOff} THEN 0 ELSE summa END) AS rec,
                SUM(CASE WHEN ${oneOff} THEN 0 ELSE 1 END) AS recRows
         FROM v_sales WHERE 1=1${cond} GROUP BY mijoz_key, oy`,
        p,
    );
    return [statsFrom(raw, last, rules), last];
}

function plain(r: CustomerStat): CustomerRow {
    const row: CustomerRow & Partial<Pick<CustomerStat, "active" | "monthly">> = { ...r };
    delete row.active;
    delete row.monthly;
    return row;
}

export type StatusSummary = { status: CustomerStatus; customers: number; sales: number; last3: number; prev3: number };

export type CustomerStatuses = {
    lastMonth: string | null;
    summary: StatusSummary[];
    rules: { lostMonths: number; newMonths: number; declinePct: number };
};

export function customerStatuses(db: Db, sl: Slice, rules: AnalyticsRules): CustomerStatuses {
    const [list, last] = customerStats(db, sl, rules);
    return {
        lastMonth: last,
        summary: CUSTOMER_STATUSES.map((status) => {
            const part = list.filter((r) => r.status === status);
            return {
                status,
                customers: part.length,
                sales: pySum(part.map((r) => r.sales)),
                last3: pySum(part.map((r) => r.last3)),
                prev3: pySum(part.map((r) => r.prev3)),
            };
        }),
        rules: { lostMonths: rules.customerLostMonths, newMonths: rules.customerNewMonths, declinePct: rules.customerDeclinePct },
    };
}

export function customerList(
    db: Db, sl: Slice, rules: AnalyticsRules, opts: { status?: CustomerStatus | null; q?: string | null } = {},
): { lastMonth: string | null; rows: CustomerRow[] } {
    const [list, last] = customerStats(db, sl, rules);
    const total = pySum(list.map((r) => r.sales));
    let out = list.map((r) => ({ ...plain(r), share: ratio(r.sales, total) }));
    if (opts.status) out = out.filter((r) => r.status === opts.status);
    return { lastMonth: last, rows: search(out, opts.q, ["nomi", "guruh"]) };
}

export type Retention = {
    start: string | null;
    cohorts: Cohort[];
    cohortAverage: CohortAverage[];
};

function activity(db: Db, sl: Slice, rules: AnalyticsRules): { list: CustomerStat[]; months: string[]; start: string | null } {
    const [list] = customerStats(db, sl, rules);
    const months = availableMonths(db);
    let start: string | null = null;
    for (const r of list) for (const m of r.active) if (start === null || m < start) start = m;
    return { list, months, start };
}

export function customerRetention(db: Db, sl: Slice, rules: AnalyticsRules): Retention {
    const { list, months, start } = activity(db, sl, rules);
    const co = cohorts(list.map((r) => r.active), months, rules.cohortMonths, start);
    return { start, cohorts: co, cohortAverage: cohortAverage(co) };
}

export function customerFlowByMonth(db: Db, sl: Slice, rules: AnalyticsRules): FlowRow[] {
    const { list, months, start } = activity(db, sl, rules);
    return customerFlow(list.map((r) => r.monthly), months, start);
}

export { plain as customerRow };
