import "server-only";

import type { Db } from "@/server/core/db";
import { one, orgFilter, rows, type Orgs } from "@/server/core/sql";

export type ActivityDim = "customer" | "product" | "employee";
export type ActivityParty = { key: string; name: string; amount: number };
export type ActivityMonth = {
    month: string;
    amount: number;
    prevAmount: number | null;
    parties: number;
    newParties: ActivityParty[];
    lostParties: ActivityParty[];
    purchase: { qty: number; amount: number } | null;
};
export type ActivityFeed = { firstMonth: string | null; lastDataMonth: string | null; months: ActivityMonth[] };

const SELF: Record<ActivityDim, { col: string; key: string; name: string }> = {
    customer: { col: "mijoz_key", key: "kod", name: "nomi" },
    product: { col: "kod", key: "mijoz_key", name: "mijoz" },
    employee: { col: "xodim_key", key: "mijoz_key", name: "mijoz" },
};

export function activityFeed(db: Db, dim: ActivityDim, key: string, f: { orgs: Orgs }, opts: { months?: number; basis?: "xodim" | "masul" } = {}): ActivityFeed {
    const limit = opts.months ?? 6;
    const self = dim === "employee" && opts.basis === "masul" ? { ...SELF.employee, col: "masul_key" } : SELF[dim];
    const [oc, op] = orgFilter(f.orgs);
    const data = rows<{ oy: string; k: string | null; n: string | null; s: number | null }>(
        db,
        `SELECT substr(oy, 1, 7) AS oy, ${self.key} AS k, MAX(${self.name}) AS n, SUM(summa) AS s
         FROM v_sales WHERE ${self.col} = :key${oc}
         GROUP BY substr(oy, 1, 7), ${self.key}`,
        { key, ...op },
    );
    const lastData = one<string | null>(db, `SELECT MAX(substr(oy, 1, 7)) AS m FROM v_sales WHERE 1 = 1${oc}`, op) ?? null;
    if (!data.length) return { firstMonth: null, lastDataMonth: lastData, months: [] };

    const byMonth = new Map<string, Map<string, ActivityParty>>();
    const first = new Map<string, string>();
    const last = new Map<string, string>();
    for (const r of data) {
        const k = r.k ?? "";
        const party = { key: k, name: r.n ?? k, amount: r.s ?? 0 };
        if (!byMonth.has(r.oy)) byMonth.set(r.oy, new Map());
        byMonth.get(r.oy)!.set(k, party);
        if (!first.has(k) || r.oy < first.get(k)!) first.set(k, r.oy);
        if (!last.has(k) || r.oy > last.get(k)!) last.set(k, r.oy);
    }
    const months = [...byMonth.keys()].sort();
    const total = (m: string) => [...(byMonth.get(m)?.values() ?? [])].reduce((a, p) => a + p.amount, 0);
    const purchases = dim === "product" ? purchasesOf(db, key, f.orgs) : new Map<string, { qty: number; amount: number }>();
    const byAmount = (a: ActivityParty, b: ActivityParty) => b.amount - a.amount;

    const out: ActivityMonth[] = months.map((m, i) => {
        const parties = [...(byMonth.get(m)?.values() ?? [])];
        return {
            month: m,
            amount: total(m),
            prevAmount: m > months[0] ? total(prevMonth(m)) : null,
            parties: parties.filter((p) => p.amount > 0).length,
            newParties: i > 0 ? parties.filter((p) => first.get(p.key) === m && p.amount > 0).sort(byAmount) : [],
            lostParties: lastData && m < lastData ? parties.filter((p) => last.get(p.key) === m && p.amount > 0).sort(byAmount) : [],
            purchase: purchases.get(m) ?? null,
        };
    });
    return { firstMonth: months[0], lastDataMonth: lastData, months: out.reverse().slice(0, limit) };
}

function prevMonth(m: string): string {
    const [y, mo] = m.split("-").map(Number);
    return mo === 1 ? `${y - 1}-12` : `${y}-${String(mo - 1).padStart(2, "0")}`;
}

function purchasesOf(db: Db, kod: string, orgs: Orgs): Map<string, { qty: number; amount: number }> {
    if (one(db, "SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'finance_purchases'") === null) return new Map();
    const [oc, op] = orgFilter(orgs, "fp.org_key");
    const r = rows<{ oy: string; q: number | null; s: number | null }>(
        db,
        `SELECT substr(fp.month, 1, 7) AS oy, SUM(fp.qty) AS q, SUM(fp.amount) AS s
         FROM finance_purchases fp JOIN products p ON p.key = fp.product_key
         WHERE p.code = :kod${oc} GROUP BY substr(fp.month, 1, 7)`,
        { kod, ...op },
    );
    return new Map(r.map((x) => [x.oy, { qty: x.q ?? 0, amount: x.s ?? 0 }]));
}
