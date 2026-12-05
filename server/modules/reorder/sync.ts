import "server-only";

import { transaction, type Db } from "@/server/core/db";
import { casefold, exec, rows } from "@/server/core/sql";

import type { InTransitItem, IranProduct } from "./rules";

export type ReorderSyncResult = { iranProducts: number; inTransitRows: number; warnings: string[] };

type ProductRow = { key: string; code: string; category: string };

export function markIran(db: Db, iran: readonly IranProduct[], iranCategories: readonly string[], res: ReorderSyncResult): void {
    const byCode = new Map(iran.map((p) => [p.code, p]));
    const categories = new Set(iranCategories.map(casefold));
    const seenCodes = new Set<string>();
    const seenCategories = new Set<string>();
    exec(db, "DELETE FROM reorder_products");
    for (const row of rows<ProductRow>(db, "SELECT key, code, category FROM products")) {
        const cfg = byCode.get(row.code);
        if ((!byCode.size && !categories.size) || cfg !== undefined || categories.has(casefold(row.category))) {
            exec(db, "INSERT INTO reorder_products (product_key, pack_size) VALUES (:k, :p)", { k: row.key, p: cfg?.packSize ?? null });
            res.iranProducts += 1;
        }
        seenCodes.add(row.code);
        seenCategories.add(casefold(row.category));
    }
    const missing = [...byCode.keys()].filter((c) => !seenCodes.has(c)).sort();
    if (missing.length) res.warnings.push(`iran_products.csv'dagi kodlar 1C'da topilmadi: ${missing.join(", ")}`);
    const missingCat = iranCategories.filter((c) => !seenCategories.has(casefold(c))).sort();
    if (missingCat.length) res.warnings.push(`reorder.yaml iran_categories: 1C'da bunday guruh yo'q: ${missingCat.join(", ")}`);
}

export function syncInTransit(db: Db, items: readonly InTransitItem[], res: ReorderSyncResult): void {
    exec(db, "DELETE FROM in_transit WHERE source = 'csv'");
    const codeToKey = new Map(rows<{ key: string; code: string }>(db, "SELECT key, code FROM products").map((r) => [r.code, r.key]));
    for (const it of items) {
        const key = codeToKey.get(it.code);
        if (!key) {
            res.warnings.push(`in_transit.csv: '${it.code}' kodi topilmadi, o'tkazib yuborildi`);
            continue;
        }
        exec(
            db,
            `INSERT INTO in_transit (product_key, qty, ordered_on, eta, note, source)
             VALUES (:key, :qty, :orderedOn, :eta, :note, 'csv')`,
            { key, qty: it.qty, orderedOn: it.orderedOn, eta: it.eta, note: it.note },
        );
        res.inTransitRows += 1;
    }
}

export function runReorderSync(
    db: Db,
    iran: readonly IranProduct[],
    inTransit: readonly InTransitItem[],
    iranCategories: readonly string[] = [],
): ReorderSyncResult {
    const res: ReorderSyncResult = { iranProducts: 0, inTransitRows: 0, warnings: [] };
    transaction(db, () => {
        markIran(db, iran, iranCategories, res);
        syncInTransit(db, inTransit, res);
    });
    return res;
}
