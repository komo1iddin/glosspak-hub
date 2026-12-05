import "server-only";

import type { Db } from "@/server/core/db";
import { pySum } from "@/server/core/round";
import { goodsFilter, one, orgFilter, rows, type Goods, type Orgs, type Params, type Row } from "@/server/core/sql";

import { delta, ratio } from "./metrics";
import { firstDay, monthOf, resolvePeriod, type Compare, type Period } from "./periods";

export type Slice = {
    kategoriya?: string | null;
    mijoz?: string | null;
    xodim?: string | null;
    masul?: string | null;
    bolim?: string | null;
    guruh?: string | null;
    kod?: string | null;
    orgs?: Orgs;
    goods?: Goods | null;
};

const COLUMNS = { kategoriya: "kategoriya", mijoz: "mijoz_key", xodim: "xodim_key", masul: "masul_key", bolim: "bolim_key", guruh: "mijoz_guruh", kod: "kod" } as const;

export function where(sl: Slice): [string, Params] {
    let cond = "";
    const params: Params = {};
    for (const [field, column] of Object.entries(COLUMNS)) {
        const v = sl[field as keyof typeof COLUMNS];
        if (v) {
            cond += ` AND ${column} = :f_${field}`;
            params[`f_${field}`] = v;
        }
    }
    const [oc, op] = orgFilter(sl.orgs ?? null);
    const [gc, gp] = goodsFilter(sl.goods);
    return [cond + oc + gc, { ...params, ...op, ...gp }];
}

export function monthRows<T extends Row = Row>(db: Db, sqlText: string, params: Params = {}): T[] {
    const out = rows<T>(db, sqlText, params);
    for (const r of out) if (r.oy !== undefined && r.oy !== null) (r as Row).oy = monthOf(String(r.oy));
    return out;
}

export function availableMonths(db: Db): string[] {
    return rows<{ oy: string }>(db, "SELECT DISTINCT oy FROM v_sales ORDER BY oy").map((r) => monthOf(String(r.oy)));
}

export function period(db: Db, dan?: string | null, gacha?: string | null, defaultLen = 3, compare: Compare = "prev"): Period {
    return resolvePeriod(availableMonths(db), dan, gacha, defaultLen, compare);
}

export type Totals = { sales: number; profit: number; customers: number; products: number; margin: number | null };

export function totals(db: Db, sl: Slice, dan: string, gacha: string): Totals {
    const [cond, p] = where(sl);
    const r = rows<Omit<Totals, "margin">>(
        db,
        `SELECT COALESCE(SUM(summa), 0) AS sales, COALESCE(SUM(foyda), 0) AS profit,
                COUNT(DISTINCT mijoz_key) AS customers, COUNT(DISTINCT kod) AS products
         FROM v_sales WHERE oy >= :dan AND oy <= :gacha${cond}`,
        { dan: firstDay(dan), gacha: firstDay(gacha), ...p },
    )[0];
    return { ...r, margin: ratio(r.profit, r.sales) };
}

export type Metric = { value: number | null; prev: number | null; delta: number | null };
export type Kpi = Record<keyof Totals, Metric>;

export function kpi(db: Db, sl: Slice, per: Period): Kpi {
    const cur = totals(db, sl, per.dan!, per.gacha!);
    const prev = totals(db, sl, per.prevDan!, per.prevGacha!);
    const out = {} as Kpi;
    for (const k of Object.keys(cur) as (keyof Totals)[]) out[k] = { value: cur[k], prev: prev[k], delta: delta(cur[k], prev[k]) };
    return out;
}

export type MonthRow = { oy: string; sales: number; profit: number; qty: number; customers: number; margin: number | null };

export function monthly(db: Db, sl: Slice, dan: string, gacha: string): MonthRow[] {
    const [cond, p] = where(sl);
    const out = monthRows<MonthRow>(
        db,
        `SELECT oy, SUM(summa) AS sales, SUM(foyda) AS profit, SUM(rasxod) AS qty,
                COUNT(DISTINCT mijoz_key) AS customers
         FROM v_sales WHERE oy >= :dan AND oy <= :gacha${cond} GROUP BY oy ORDER BY oy`,
        { dan: firstDay(dan), gacha: firstDay(gacha), ...p },
    );
    for (const r of out) r.margin = ratio(r.profit, r.sales);
    return out;
}

export function monthlyProducts(db: Db, sl: Slice, dan: string, gacha: string): { oy: string; products: number }[] {
    const [cond, p] = where(sl);
    return monthRows<{ oy: string; products: number }>(
        db,
        `SELECT oy, COUNT(DISTINCT kod) AS products FROM v_sales WHERE oy >= :dan AND oy <= :gacha${cond} GROUP BY oy ORDER BY oy`,
        { dan: firstDay(dan), gacha: firstDay(gacha), ...p },
    );
}

export const DIMS = {
    kategoriya: ["kategoriya", "kategoriya"],
    mijoz: ["mijoz_key", "mijoz"],
    xodim: ["xodim_key", "xodim"],
    masul: ["masul_key", "masul"],
    bolim: ["bolim_key", "bolim"],
    guruh: ["mijoz_guruh", "mijoz_guruh"],
    mahsulot: ["kod", "nomi"],
} as const;
export type Dim = keyof typeof DIMS;

export type BreakdownRow = {
    key: string;
    name: string | null;
    sales: number | null;
    profit: number | null;
    margin: number | null;
    share: number | null;
    prevSales: number | null;
    delta: number | null;
};

export function breakdown(db: Db, sl: Slice, per: Period, dim: Dim, limit?: number): BreakdownRow[] {
    const [key, name] = DIMS[dim];
    const [cond, p] = where(sl);
    const part = (dan: string, gacha: string) =>
        new Map(
            rows<{ key: string; name: string | null; sales: number | null; profit: number | null }>(
                db,
                `SELECT ${key} AS key, MAX(${name}) AS name, SUM(summa) AS sales, SUM(foyda) AS profit
                 FROM v_sales WHERE oy >= :dan AND oy <= :gacha${cond} GROUP BY ${key}`,
                { dan: firstDay(dan), gacha: firstDay(gacha), ...p },
            ).map((r) => [r.key, r]),
        );
    const cur = part(per.dan!, per.gacha!);
    const prev = part(per.prevDan!, per.prevGacha!);
    const total = pySum([...cur.values()].map((r) => r.sales || 0));
    const out: BreakdownRow[] = [];
    for (const [k, r] of cur) {
        const pv = prev.get(k)?.sales ?? null;
        out.push({ ...r, margin: ratio(r.profit, r.sales), share: ratio(r.sales, total), prevSales: pv, delta: delta(r.sales, pv) });
    }
    out.sort((a, b) => -(a.sales || 0) - -(b.sales || 0));
    return limit ? out.slice(0, limit) : out;
}

export type Labels = Partial<Record<"mijoz" | "xodim" | "masul" | "bolim" | "kod" | "kategoriya" | "guruh", string>>;

export function labels(db: Db, sl: Slice): Labels {
    const out: Labels = {};
    const lookups = [
        ["mijoz", "SELECT name FROM customers WHERE key = :v"],
        ["xodim", "SELECT name FROM employees WHERE key = :v"],
        ["masul", "SELECT name FROM employees WHERE key = :v"],
        ["bolim", "SELECT name FROM departments WHERE key = :v"],
        ["kod", "SELECT name FROM products WHERE code = :v"],
    ] as const;
    for (const [f, sqlText] of lookups) {
        const v = sl[f];
        if (v) out[f] = one<string>(db, sqlText, { v }) || v;
    }
    for (const f of ["kategoriya", "guruh"] as const) if (sl[f]) out[f] = sl[f]!;
    return out;
}
