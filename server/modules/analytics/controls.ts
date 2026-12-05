import "server-only";

import { addDays, lastMonths, monthStart } from "@/server/core/dates";
import type { ControlCheck, ControlResult } from "@/server/core/registry";
import { exec, one, rows } from "@/server/core/sql";

import { loadAnalytics } from "./config";

const sum = (xs: readonly { amount: number }[]) => xs.reduce((a, x) => a + x.amount, 0);

export const salesControl: ControlCheck = async ({ db, source, asOf, windowDays }) => {
    const out: ControlResult[] = [];
    const known = new Set(rows<{ key: string }>(db, "SELECT key FROM products").map((r) => r.key));
    const from = addDays(asOf, -windowDays);
    const months = Math.min(loadAnalytics().historyMonths, Math.ceil(windowDays / 28) + 1);
    for (const [start, end] of lastMonths(asOf, months)) {
        if (end < from) continue;
        const recs = await source.salesFacts(start, end);
        const unknown = sum(recs.filter((r) => !known.has(r.productKey)));
        out.push({
            control: "sales_month",
            period: start.slice(0, 7),
            hub: one<number>(db, "SELECT COALESCE(SUM(amount), 0) FROM sales_facts WHERE month = :m", { m: start }) ?? 0,
            onec: sum(recs),
            note: unknown ? `unknown_products=${Math.round(unknown)}` : "",
            reload: () => void exec(db, "DELETE FROM synced_months WHERE kind = 'sales' AND month = :m", { m: start }),
        });
    }
    const first = monthStart(asOf);
    const last = addDays(asOf, -1);
    if (last >= first) {
        const recs = await source.salesByOrg(first, last);
        const p = { a: first, b: last };
        out.push({
            control: "sales_month",
            period: `${first.slice(0, 7)} (${last.slice(8, 10)})`,
            hub: one<number>(db, "SELECT COALESCE(SUM(amount), 0) FROM analytics_daily_sales WHERE day BETWEEN :a AND :b", p) ?? 0,
            onec: sum(recs),
            reload: () => void exec(db, "DELETE FROM analytics_daily_sales WHERE day BETWEEN :a AND :b", p),
        });
    }
    return out;
};
