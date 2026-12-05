import "server-only";

import type { QtyRecord, RefRecord, Source } from "@/server/connectors/protocol";
import { lastMonths, today, type IsoDate, type MonthRange } from "@/server/core/dates";
import { transaction, type Db } from "@/server/core/db";
import { exec, rows } from "@/server/core/sql";

export type SyncResult = {
    products: number;
    organizations: number;
    consumption_rows: number;
    stock_rows: number;
    months: string[];
    warnings: string[];
};

function knownProducts(db: Db): Set<string> {
    return new Set(rows<{ key: string }>(db, "SELECT key FROM products").map((r) => r.key));
}

export async function runSync(
    db: Db,
    source: Source,
    asOf: IsoDate,
    monthsBack: number,
    includeCurrentMonth: boolean,
    signal?: AbortSignal,
): Promise<SyncResult> {
    const res: SyncResult = { products: 0, organizations: 0, consumption_rows: 0, stock_rows: 0, months: [], warnings: [] };
    const products = await source.products();
    const orgs = await source.organizations();
    const months: [MonthRange, Awaited<ReturnType<Source["consumption"]>>][] = [];
    for (const [start, end] of lastMonths(asOf, monthsBack, includeCurrentMonth)) {
        months.push([[start, end], await source.consumption(start, end)]);
    }
    const stock = await source.stock(asOf >= today() ? null : asOf);

    signal?.throwIfAborted();
    transaction(db, () => {
        for (const rec of products) {
            exec(
                db,
                `INSERT INTO products (key, code, name, unit, category) VALUES (:key, :code, :name, :unit, :category)
                 ON CONFLICT(key) DO UPDATE SET code = excluded.code, name = excluded.name, unit = excluded.unit,
                   category = excluded.category, synced_at = CURRENT_TIMESTAMP
                 -- synced_at faqat biror maydon o'zgarganda yangilanadi (eski SQLAlchemy onupdate kabi)
                 WHERE code IS NOT excluded.code OR name IS NOT excluded.name OR unit IS NOT excluded.unit
                    OR category IS NOT excluded.category`,
                { key: rec.key, code: rec.code, name: rec.name, unit: rec.unit, category: rec.group },
            );
            res.products += 1;
        }
        for (const r of orgs) {
            exec(db, "INSERT INTO organizations (key, name) VALUES (:key, :name) ON CONFLICT(key) DO UPDATE SET name = excluded.name", {
                key: r.key,
                name: r.name,
            });
            res.organizations += 1;
        }
        const known = knownProducts(db);
        for (const [[start], recs] of months) {
            exec(db, "DELETE FROM monthly_consumption WHERE month = :m", { m: start });
            for (const rec of recs) {
                if (!known.has(rec.productKey)) continue;
                exec(
                    db,
                    `INSERT INTO monthly_consumption (product_key, month, org_key, qty, amount, cost)
                     VALUES (:p, :m, :o, :q, :a, :c)`,
                    { p: rec.productKey, m: start, o: rec.orgKey, q: rec.qty, a: rec.amount, c: rec.cost },
                );
                res.consumption_rows += 1;
            }
            res.months.push(start);
        }
        res.stock_rows = writeStock(db, stock, asOf);
    });
    return res;
}

export function writeStock(db: Db, stock: QtyRecord[], asOf: IsoDate): number {
    const known = knownProducts(db);
    exec(db, "DELETE FROM stock_snapshots WHERE as_of = :d", { d: asOf });
    let n = 0;
    for (const rec of stock) {
        if (!known.has(rec.productKey)) continue;
        exec(db, "INSERT INTO stock_snapshots (product_key, as_of, org_key, qty, cost) VALUES (:p, :d, :o, :q, :c)", { p: rec.productKey, d: asOf, o: rec.orgKey, q: rec.qty, c: rec.cost });
        n += 1;
    }
    return n;
}

export async function syncStockAt(db: Db, source: Source, asOf: IsoDate): Promise<number> {
    const stock = await source.stock(asOf >= today() ? null : asOf);
    return transaction(db, () => writeStock(db, stock, asOf));
}

function upsertRefs(db: Db, table: "customers" | "employees" | "departments", refs: RefRecord[], withCode = false): number {
    for (const r of refs) {
        if (withCode) {
            exec(
                db,
                `INSERT INTO ${table} (key, name, code, group_name, manager_key) VALUES (:key, :name, :code, :grp, :mgr)
                 ON CONFLICT(key) DO UPDATE SET name = excluded.name, code = excluded.code, group_name = excluded.group_name, manager_key = excluded.manager_key`,
                { key: r.key, name: r.name, code: r.code, grp: r.group, mgr: r.manager ?? "" },
            );
        } else {
            exec(db, `INSERT INTO ${table} (key, name) VALUES (:key, :name) ON CONFLICT(key) DO UPDATE SET name = excluded.name`, {
                key: r.key,
                name: r.name,
            });
        }
    }
    return refs.length;
}

export async function syncRefs(db: Db, source: Source): Promise<[number, number, number]> {
    const customers = await source.customers();
    const employees = await source.employees();
    const departments = await source.departments();
    return transaction(db, () => [
        upsertRefs(db, "customers", customers, true),
        upsertRefs(db, "employees", employees),
        upsertRefs(db, "departments", departments),
    ]);
}
