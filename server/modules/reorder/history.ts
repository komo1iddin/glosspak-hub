import "server-only";

import { addDays, today } from "@/server/core/dates";
import type { Db } from "@/server/core/db";
import { rows, type Params } from "@/server/core/sql";

import type { BacktestProduct } from "./backtest";
import type { SupplyProfile } from "./profile";
import type { ReorderRules } from "./rules";

export interface DailyHistory {
    dates: string[];
    docsFrom: number;
    products: BacktestProduct[];
    checks: { date: string; source: "month" | "snapshot"; rebuilt: number; actual: number }[];
    drift: { key: string; date: string; rebuilt: number; actual: number }[];
}

const lastDayOf = (month: string) => {
    const [y, m] = month.slice(0, 7).split("-").map(Number);
    return addDays(`${m === 12 ? y + 1 : y}-${String(m === 12 ? 1 : m + 1).padStart(2, "0")}-01`, -1);
};
const daysIn = (month: string) => Number(lastDayOf(month).slice(8, 10));

function orgFilter(db: Db, names: readonly string[]): string[] | null {
    if (!names.length) return null;
    return rows<{ key: string }>(db, "SELECT key FROM organizations WHERE name IN :n", { n: [...names] }).map((r) => r.key);
}

export function dailyHistory(db: Db, rules: ReorderRules, profile: SupplyProfile, until: string = addDays(today(), -1)): DailyHistory {
    const orgs = orgFilter(db, rules.organizations);
    const p: Params = {};
    const org = (col: string) => (orgs ? ((p.orgs = orgs), ` AND ${col} IN :orgs`) : "");
    const orgDoc = org("h.org_key");
    const orgSf = org("org_key");

    const products = rows<{ key: string; code: string; name: string; pack: number | null }>(
        db,
        "SELECT p.key, p.code, p.name, r.pack_size AS pack FROM reorder_products r JOIN products p ON p.key = r.product_key ORDER BY p.code",
    );
    const keys = products.map((x) => x.key);
    const internal = profile.internalPartners.length
        ? rows<{ key: string }>(db, "SELECT key FROM customers WHERE name IN :n", { n: [...profile.internalPartners] }).map((r) => r.key)
        : [];
    p.internal = internal.length ? internal : [""];
    if (!keys.length) return { dates: [], docsFrom: 0, products: [], checks: [], drift: [] };
    p.k = keys;

    const docsStart = rows<{ d: string | null }>(db, "SELECT MIN(substr(date, 1, 10)) AS d FROM documents_headers WHERE kind = 'sale'")[0]?.d;
    if (!docsStart) throw new Error("1C hujjatlari nusxasi yo'q (documents moduli): kunlik tarixni tiklab bo'lmaydi");
    const docsMonth = `${docsStart.slice(0, 7)}-01`;
    const before = rows<{ month: string }>(db, `SELECT DISTINCT month FROM sales_facts WHERE product_key IN :k AND month < :dm ORDER BY month DESC LIMIT :n`, { k: keys, dm: docsMonth, n: profile.demandMonths })
        .map((r) => r.month)
        .sort();
    const start = before[0] ?? docsMonth;

    const dates: string[] = [];
    for (let d = start; d <= until; d = addDays(d, 1)) dates.push(d);
    const at = new Map(dates.map((d, i) => [d, i]));
    const docsFrom = at.get(docsMonth) ?? 0;

    const zero = () => new Array<number>(dates.length).fill(0);
    const sold = new Map(keys.map((k) => [k, zero()]));
    const recv = new Map(keys.map((k) => [k, zero()]));
    const outAll = new Map(keys.map((k) => [k, zero()]));
    const inAll = new Map(keys.map((k) => [k, zero()]));

    for (const r of rows<{ k: string; month: string; q: number }>(db, `SELECT product_key AS k, month, SUM(qty) AS q FROM sales_facts WHERE product_key IN :k AND month IN :m AND customer_key NOT IN :internal${orgSf} GROUP BY 1, 2`, { ...p, m: before })) {
        const n = daysIn(r.month);
        const s = sold.get(r.k) as number[];
        for (let i = 0; i < n; i++) {
            const idx = at.get(addDays(r.month, i));
            if (idx !== undefined) s[idx] += r.q / n;
        }
    }
    const docs = rows<{ k: string; d: string; kind: string; internal: number; q: number }>(
        db,
        `SELECT l.product_key AS k, substr(h.date, 1, 10) AS d, h.kind, h.partner_key IN :internal AS internal, SUM(l.qty) AS q
         FROM documents_lines l JOIN documents_headers h ON h.key = l.doc_key
         WHERE h.posted = 1 AND h.deleted = 0 AND h.kind IN ('sale', 'customer_return', 'purchase', 'supplier_return') AND l.product_key IN :k
           AND substr(h.date, 1, 10) >= :from AND substr(h.date, 1, 10) <= :until${orgDoc} GROUP BY 1, 2, 3, 4`,
        { ...p, from: docsMonth, until },
    );
    for (const r of docs) {
        const i = at.get(r.d);
        if (i === undefined) continue;
        const out = r.kind === "sale" ? r.q : r.kind === "customer_return" ? -r.q : 0;
        const inc = r.kind === "purchase" ? r.q : r.kind === "supplier_return" ? -r.q : 0;
        (outAll.get(r.k) as number[])[i] += out;
        (inAll.get(r.k) as number[])[i] += inc;
        if (r.internal) continue;
        (sold.get(r.k) as number[])[i] += out;
        (recv.get(r.k) as number[])[i] += inc;
    }

    const monthStock = new Map<string, Map<string, number>>();
    for (const r of rows<{ k: string; month: string; q: number }>(db, `SELECT product_key AS k, month, SUM(qty) AS q FROM stock_monthly WHERE product_key IN :k${orgSf} GROUP BY 1, 2`, p)) {
        const m = monthStock.get(r.month) ?? new Map<string, number>();
        m.set(r.k, r.q);
        monthStock.set(r.month, m);
    }
    const snaps = new Map<string, Map<string, number>>();
    for (const r of rows<{ k: string; d: string; q: number }>(db, `SELECT product_key AS k, as_of AS d, SUM(qty) AS q FROM stock_snapshots WHERE product_key IN :k AND as_of >= :from${orgSf} GROUP BY 1, 2`, { ...p, from: docsMonth })) {
        const m = snaps.get(r.d) ?? new Map<string, number>();
        m.set(r.k, r.q);
        snaps.set(r.d, m);
    }

    const open = new Map(keys.map((k) => [k, new Array<number | null>(dates.length).fill(null)]));
    const checks: DailyHistory["checks"] = [];
    const prevMonth = (d: string) => `${addDays(d, -1).slice(0, 7)}-01`;
    for (const k of keys) {
        const o = open.get(k) as (number | null)[];
        const s = outAll.get(k) as number[];
        const r = inAll.get(k) as number[];
        let cur = monthStock.get(prevMonth(dates[docsFrom]))?.get(k) ?? 0;
        for (let i = docsFrom; i < dates.length; i++) {
            if (i > docsFrom && dates[i].endsWith("-01")) {
                const anchor = monthStock.get(prevMonth(dates[i]))?.get(k);
                if (anchor !== undefined) cur = anchor;
            }
            o[i] = cur;
            cur = cur - s[i] + r[i];
        }
    }
    const closeK = (k: string, i: number) => ((open.get(k) as (number | null)[])[i] ?? 0) - (outAll.get(k) as number[])[i] + (inAll.get(k) as number[])[i];
    const closeOf = (i: number) => keys.reduce((sum, k) => sum + closeK(k, i), 0);
    const drift: DailyHistory["drift"] = [];
    for (const [month, m] of monthStock) {
        const i = at.get(lastDayOf(month));
        if (i === undefined || i < docsFrom) continue;
        for (const k of keys) {
            const actual = m.get(k) ?? 0;
            const rebuilt = closeK(k, i);
            const floor = Math.max(Math.abs(actual) * 0.05, ((outAll.get(k) as number[]).slice(docsFrom).reduce((a, b) => a + b, 0) / Math.max(1, dates.length - docsFrom)));
            if (Math.abs(rebuilt - actual) > floor) drift.push({ key: k, date: dates[i], rebuilt, actual });
        }
    }
    for (const [month, m] of monthStock) {
        const i = at.get(lastDayOf(month));
        if (i === undefined || i < docsFrom) continue;
        checks.push({ date: dates[i], source: "month", rebuilt: closeOf(i), actual: [...m.values()].reduce((a, b) => a + b, 0) });
    }
    for (const [d, m] of snaps) {
        const i = at.get(d);
        if (i === undefined) continue;
        checks.push({ date: d, source: "snapshot", rebuilt: closeOf(i), actual: [...m.values()].reduce((a, b) => a + b, 0) });
    }
    checks.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));

    const cost = new Map(
        rows<{ k: string; c: number | null }>(db, `SELECT product_key AS k, CASE WHEN SUM(qty) > 0 THEN SUM(cost) / SUM(qty) END AS c FROM sales_facts WHERE product_key IN :k${orgSf} GROUP BY 1`, p).map((x) => [x.k, x.c]),
    );
    const seasonal = new Set(profile.seasonal);
    return {
        dates,
        docsFrom,
        checks,
        drift,
        products: products.map((x) => ({
            key: x.key,
            code: x.code,
            name: x.name,
            packSize: x.pack,
            unitCost: cost.get(x.key) ?? null,
            seasonal: seasonal.has(x.code),
            series: { sold: sold.get(x.key) as number[], open: open.get(x.key) as (number | null)[] },
            received: recv.get(x.key) as number[],
        })),
    };
}
