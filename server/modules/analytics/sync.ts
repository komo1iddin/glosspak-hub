import "server-only";

import type { SalesFactRecord, Source } from "@/server/connectors/protocol";
import { lastMonths, nowLocal, type IsoDate } from "@/server/core/dates";
import { transaction, type Db } from "@/server/core/db";
import { exec, rows } from "@/server/core/sql";
import { syncRefs } from "@/server/modules/base";

import type { AnalyticsRules } from "./rules";
import { periods } from "./window";

export type AnalyticsSyncResult = {
    customers: number;
    employees: number;
    departments: number;
    sales_months: string[];
    sales_rows: number;
    stock_months: string[];
    skipped_unknown_products: number;
};

function knownProducts(db: Db): Set<string> {
    return new Set(rows<{ key: string }>(db, "SELECT key FROM products").map((r) => r.key));
}

export function monthsToSync(db: Db, kind: string, months: IsoDate[], refresh: number, full: boolean): IsoDate[] {
    const have = new Set(rows<{ month: string }>(db, "SELECT month FROM synced_months WHERE kind = :k", { k: kind }).map((r) => r.month));
    const recent = new Set(refresh ? months.slice(-refresh) : []);
    return months.filter((m) => full || !have.has(m) || recent.has(m));
}

function mark(db: Db, kind: string, month: IsoDate, n: number): void {
    exec(
        db,
        `INSERT INTO synced_months (kind, month, rows, synced_at) VALUES (:k, :m, :n, :t)
         ON CONFLICT(kind, month) DO UPDATE SET rows = excluded.rows, synced_at = excluded.synced_at`,
        { k: kind, m: month, n, t: nowLocal() },
    );
}

export async function runAnalyticsSync(
    db: Db,
    source: Source,
    asOf: IsoDate,
    rules: Pick<AnalyticsRules, "historyMonths" | "refreshMonths">,
    full = false,
    signal?: AbortSignal,
): Promise<AnalyticsSyncResult> {
    const res: AnalyticsSyncResult = {
        customers: 0, employees: 0, departments: 0, sales_months: [], sales_rows: 0, stock_months: [], skipped_unknown_products: 0,
    };
    const periodsByStart = new Map(lastMonths(asOf, rules.historyMonths));
    const months = [...periodsByStart.keys()].sort();
    const salesTodo = monthsToSync(db, "sales", months, rules.refreshMonths, full);
    const stockTodo = monthsToSync(db, "stock", months, rules.refreshMonths, full);
    const sales: [IsoDate, SalesFactRecord[]][] = [];
    for (const m of salesTodo) sales.push([m, await source.salesFacts(m, periodsByStart.get(m)!)]);
    const stock: [IsoDate, Awaited<ReturnType<Source["stock"]>>][] = [];
    for (const m of stockTodo) stock.push([m, await source.stock(periodsByStart.get(m)!)]);

    signal?.throwIfAborted();
    [res.customers, res.employees, res.departments] = await syncRefs(db, source);
    signal?.throwIfAborted();
    transaction(db, () => {
        const known = knownProducts(db);
        for (const [m, facts] of sales) {
            exec(db, "DELETE FROM sales_facts WHERE month = :m", { m });
            let n = 0;
            for (const f of facts) {
                if (!known.has(f.productKey)) {
                    res.skipped_unknown_products += 1;
                    continue;
                }
                exec(
                    db,
                    `INSERT INTO sales_facts (month, product_key, customer_key, employee_key, department_key, org_key, qty, amount, cost)
                     VALUES (:m, :p, :c, :e, :d, :o, :q, :a, :k)`,
                    { m, p: f.productKey, c: f.customerKey, e: f.employeeKey, d: f.departmentKey, o: f.orgKey, q: f.qty, a: f.amount, k: f.cost },
                );
                n += 1;
            }
            mark(db, "sales", m, n);
            res.sales_rows += n;
            res.sales_months.push(m.slice(0, 7));
        }
        for (const [m, recs] of stock) {
            const keep = recs.filter((r) => known.has(r.productKey));
            exec(db, "DELETE FROM stock_monthly WHERE month = :m", { m });
            for (const r of keep) {
                exec(db, "INSERT INTO stock_monthly (product_key, month, org_key, qty) VALUES (:p, :m, :o, :q)", {
                    p: r.productKey, m, o: r.orgKey, q: r.qty,
                });
            }
            mark(db, "stock", m, keep.length);
            res.stock_months.push(m.slice(0, 7));
        }
    });
    return res;
}

export async function runWindowSync(db: Db, source: Source, asOf: IsoDate, signal?: AbortSignal): Promise<Record<string, number>> {
    const read: [string, IsoDate, IsoDate, SalesFactRecord[]][] = [];
    for (const [name, [start, end]] of Object.entries(periods(asOf))) read.push([name, start, end, await source.salesFacts(start, end)]);
    signal?.throwIfAborted();
    return transaction(db, () => {
        const known = knownProducts(db);
        exec(db, "DELETE FROM analytics_sales_window");
        const out: Record<string, number> = {};
        for (const [name, start, end, facts] of read) {
            let n = 0;
            for (const f of facts) {
                if (!known.has(f.productKey)) continue;
                exec(
                    db,
                    `INSERT INTO analytics_sales_window (period, start, "end", product_key, customer_key, employee_key, department_key,
                                                         org_key, qty, amount, cost)
                     VALUES (:w, :s, :e, :p, :c, :x, :d, :o, :q, :a, :k)`,
                    { w: name, s: start, e: end, p: f.productKey, c: f.customerKey, x: f.employeeKey, d: f.departmentKey, o: f.orgKey, q: f.qty, a: f.amount, k: f.cost },
                );
                n += 1;
            }
            out[name] = n;
        }
        return out;
    });
}
