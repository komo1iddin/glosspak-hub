import "server-only";

import type { OrgSalesRecord, Source } from "@/server/connectors/protocol";
import { addDays, daysBetween, today as localToday, type IsoDate } from "@/server/core/dates";
import { transaction, type Db } from "@/server/core/db";
import { exec, goodsFilter, hasGoods, one, orgFilter, rows, type Goods, type Orgs } from "@/server/core/sql";
import { CATEGORY } from "@/server/modules/base";

import { monthDays, pace, type Pace } from "./pace";
import { monthProgress, type MonthProgress } from "./plan";
import { monthPlan } from "./plans";
import type { DailyRules } from "./rules";

export async function runDailySync(db: Db, source: Source, asOf: IsoDate, rules: DailyRules, signal?: AbortSignal): Promise<[number, number]> {
    const first = monthDays(addDays(monthDays(asOf)[0], -1))[0];
    const days = Array.from({ length: daysBetween(first, asOf) + 1 }, (_, i) => addDays(first, i));
    const have = new Set(rows<{ day: string }>(db, "SELECT DISTINCT day FROM analytics_daily_sales").map((r) => r.day));
    const fresh = new Set(rules.refreshDays > 0 ? days.slice(-rules.refreshDays) : []);
    if (have.size) {
        const last = [...have].reduce((a, b) => (a >= b ? a : b));
        for (const d of days) if (d >= last) fresh.add(d);
    }
    const read: [IsoDate, OrgSalesRecord[]][] = [];
    for (const d of days) {
        if (have.has(d) && !fresh.has(d)) continue;
        read.push([d, (await source.salesByOrg(d, d)).filter((r) => r.amount || r.cost)]);
    }
    signal?.throwIfAborted();
    return transaction(db, () => {
        let written = 0;
        for (const [d, records] of read) {
            exec(db, "DELETE FROM analytics_daily_sales WHERE day = :d", { d });
            const put = records.length ? records : [{ orgKey: "", productKey: "", amount: 0, cost: 0 }];
            for (const r of put) {
                exec(db, "INSERT INTO analytics_daily_sales (day, org_key, product_key, amount, cost) VALUES (:d, :o, :p, :a, :c)", {
                    d, o: r.orgKey, p: r.productKey, a: r.amount, c: r.cost,
                });
            }
            written += records.length;
        }
        exec(db, "DELETE FROM analytics_daily_sales WHERE day < :f", { f: first });
        return [written, read.length] as [number, number];
    });
}

function productKeys(db: Db, g: Goods): string[] {
    const [gc, gp] = goodsFilter(g, CATEGORY, "p.code");
    return rows<{ key: string }>(db, `SELECT p.key FROM products p WHERE 1=1${gc}`, gp).map((r) => r.key);
}

export function dailyAmounts(db: Db, orgs: Orgs, g?: Goods | null): Record<IsoDate, number> {
    const [oc, op] = orgFilter(orgs);
    const params: Record<string, unknown> = { ...op };
    let cond = oc;
    if (hasGoods(g)) {
        cond += " AND product_key IN :pk";
        params.pk = productKeys(db, g!);
    }
    const sales: Record<IsoDate, number> = {};
    for (const r of rows<{ day: string; amount: number }>(db, `SELECT day, amount FROM analytics_daily_sales WHERE org_key != ''${cond}`, params)) {
        sales[r.day] = (sales[r.day] ?? 0) + r.amount;
    }
    return sales;
}

export type ThisMonth = Pace & {
    synced: IsoDate | null;
    reja: MonthProgress | null;
    oxirgiSotuv: IsoDate | null;
};

export function thisMonth(db: Db, orgs: Orgs, rules: DailyRules, today: IsoDate = localToday(), g?: Goods | null): ThisMonth {
    const sales = dailyAmounts(db, orgs, g);
    const sold = Object.entries(sales)
        .filter(([d, a]) => a && d < today)
        .map(([d]) => d);
    const last = one<string>(db, "SELECT day FROM analytics_daily_sales ORDER BY day DESC LIMIT 1");
    const p = pace(sales, today, new Set(rules.workdays));
    const plan = hasGoods(g) ? null : monthProgress(monthPlan(db, orgs, today), p.sotuv, p.prognoz, p.kunlar, p.jamiKunlar);
    return { synced: last, ...p, reja: plan, oxirgiSotuv: sold.length ? sold.reduce((a, b) => (a >= b ? a : b)) : null };
}
