import "server-only";

import type { Db } from "@/server/core/db";
import { resolveFilters, stockAll, type StockItem } from "@/server/modules/analytics";

export type StockStatus = "ok" | "outOfStock" | "dead" | "excess" | "negative";

export type PortalStockRow = {
    code: string;
    name: string;
    category: string;
    qty: number;
    monthly: number;
    months: number | null;
    status: StockStatus;
};

export type PortalStock = { asOf: string | null; rows: PortalStockRow[] };

const ORDER: StockStatus[] = ["outOfStock", "negative", "dead", "excess"];
export const statusOf = (lists: readonly string[]): StockStatus => ORDER.find((s) => lists.includes(s)) ?? "ok";

export function portalStock(db: Db, scope: readonly string[]): PortalStock {
    const f = resolveFilters(db, {});
    let asOf: string | null = null;
    const seen = new Set<string>();
    const rows: PortalStockRow[] = [];
    for (const category of new Set(scope)) {
        const all = stockAll(db, f, { kategoriya: category });
        asOf = all.asOf;
        for (const r of all.rows as StockItem[]) {
            if (seen.has(r.kod)) continue;
            seen.add(r.kod);
            rows.push({ code: r.kod, name: r.nomi, category: r.kategoriya, qty: r.ostatka, monthly: r.oylikRasxod, months: r.zaxiraOy, status: statusOf(r.lists) });
        }
    }
    rows.sort((a, b) => b.monthly - a.monthly || (a.code < b.code ? -1 : 1));
    return { asOf, rows };
}
