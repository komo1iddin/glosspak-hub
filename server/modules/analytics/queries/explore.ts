import "server-only";

import type { Db } from "@/server/core/db";
import { pySum } from "@/server/core/round";
import { rows } from "@/server/core/sql";

import { loadAnalytics } from "../config";
import { DIMS, period, where, type Dim } from "../cube";
import { sliceOf, type Drill, type Filters } from "../filters";
import { delta, ratio, search } from "../metrics";
import { firstDay, type Period } from "../periods";
import type { AnalyticsRules } from "../rules";
import { categoryCard } from "./cards";

export const EXPLORE_VIEWS = ["all", "up", "down", "new", "lost"] as const;
export type ExploreView = (typeof EXPLORE_VIEWS)[number];

export type ExploreRow = {
    key: string;
    name: string;
    group: string | null;
    sales: number;
    profit: number;
    qty: number;
    prevSales: number;
    prevProfit: number;
    diff: number;
    delta: number | null;
    share: number | null;
    margin: number | null;
    prevMargin: number | null;
    customers: number;
    products: number;
};

export type ExploreTotals = { sales: number; prevSales: number; profit: number; prevProfit: number; margin: number | null; delta: number | null };

const GROUP: Partial<Record<Dim, string>> = { mahsulot: "kategoriya", mijoz: "mijoz_guruh" };

const isView = (v: string | null | undefined): v is ExploreView => (EXPLORE_VIEWS as readonly string[]).includes(v ?? "");

export function inView(r: Pick<ExploreRow, "sales" | "prevSales" | "diff">, v: ExploreView): boolean {
    if (v === "up") return r.diff > 0;
    if (v === "down") return r.diff < 0;
    if (v === "new") return r.sales !== 0 && !r.prevSales;
    if (v === "lost") return !r.sales && r.prevSales !== 0;
    return true;
}

function explore(db: Db, f: Filters, per: Period, dim: Dim, drill: Drill): ExploreRow[] {
    const [key, name] = DIMS[dim];
    const group = GROUP[dim];
    const [cond, p] = where(sliceOf(f, drill));
    const cur = "oy >= :dan";
    const raw = rows<Omit<ExploreRow, "diff" | "delta" | "share" | "margin" | "prevMargin"> & { key: string | null; name: string | null }>(
        db,
        `SELECT ${key} AS key, MAX(${name}) AS name, ${group ? `MAX(${group})` : "NULL"} AS "group",
                SUM(CASE WHEN ${cur} THEN summa ELSE 0 END) AS sales,
                SUM(CASE WHEN ${cur} THEN foyda ELSE 0 END) AS profit,
                SUM(CASE WHEN ${cur} THEN rasxod ELSE 0 END) AS qty,
                SUM(CASE WHEN ${cur} THEN 0 ELSE summa END) AS prevSales,
                SUM(CASE WHEN ${cur} THEN 0 ELSE foyda END) AS prevProfit,
                COUNT(DISTINCT CASE WHEN ${cur} THEN mijoz_key END) AS customers,
                COUNT(DISTINCT CASE WHEN ${cur} THEN kod END) AS products
         FROM v_sales WHERE oy >= :pdan AND oy <= :gacha${cond} GROUP BY ${key}`,
        { dan: firstDay(per.dan!), gacha: firstDay(per.gacha!), pdan: firstDay(per.prevDan!), ...p },
    );
    const total = pySum(raw.map((r) => r.sales || 0));
    const out: ExploreRow[] = [];
    for (const r of raw) {
        const sales = r.sales || 0;
        const prevSales = r.prevSales || 0;
        if (!sales && !prevSales && !r.profit && !r.prevProfit) continue;
        out.push({
            ...r,
            key: r.key ?? "",
            name: r.name ?? r.key ?? "",
            sales,
            profit: r.profit || 0,
            qty: r.qty || 0,
            prevSales,
            prevProfit: r.prevProfit || 0,
            diff: sales - prevSales,
            delta: delta(sales, prevSales),
            share: ratio(sales, total),
            margin: ratio(r.profit, sales),
            prevMargin: ratio(r.prevProfit, prevSales),
        });
    }
    out.sort((a, b) => b.sales - a.sales || b.prevSales - a.prevSales || a.name.localeCompare(b.name));
    return out;
}

export function salesExplore(
    db: Db,
    f: Filters,
    dim: Dim,
    opts: { drill?: Drill; view?: string | null; q?: string | null } = {},
): { period: Period; rows: ExploreRow[]; counts: Record<ExploreView, number>; total: ExploreTotals } {
    const per = period(db, f.dan, f.gacha, 3, f.compare);
    const all = per.months.length ? explore(db, f, per, dim, opts.drill ?? {}) : [];
    const counts = Object.fromEntries(EXPLORE_VIEWS.map((v) => [v, all.filter((r) => inView(r, v)).length])) as Record<ExploreView, number>;
    const sum = (k: "sales" | "prevSales" | "profit" | "prevProfit") => pySum(all.map((r) => r[k]));
    const t = { sales: sum("sales"), prevSales: sum("prevSales"), profit: sum("profit"), prevProfit: sum("prevProfit") };
    const view = isView(opts.view) ? opts.view : "all";
    const shown = search(all.filter((r) => inView(r, view)), opts.q, ["name", "key", "group"]);
    return { period: per, rows: shown, counts, total: { ...t, margin: ratio(t.profit, t.sales), delta: delta(t.sales, t.prevSales) } };
}

export type CategoryProductRow = {
    kod: string;
    nomi: string;
    sinf: "A" | "B" | "C" | null;
    eron: number;
    summa: number;
    foyda: number;
    marja: number | null;
    ostatka: number;
    zaxiraOy: number | null;
    ostatkaQiymati: number | null;
    sales: number;
    prevSales: number;
    delta: number | null;
};

export function categoryProducts(db: Db, f: Filters, name: string, rules?: AnalyticsRules): CategoryProductRow[] | null {
    const card = categoryCard(db, name, rules ?? loadAnalytics(), { orgs: f.orgs, dan: f.dan, gacha: f.gacha });
    if (!card) return null;
    const per = salesExplore(db, { orgs: f.orgs, dan: f.dan, gacha: f.gacha }, "mahsulot", { drill: { kategoriya: name } }).rows;
    const by = new Map(per.map((r) => [r.key, r]));
    const num = (v: unknown) => (v === null || v === undefined ? null : Number(v));
    const out: CategoryProductRow[] = card.products.map((p) => {
        const e = by.get(p.kod);
        by.delete(p.kod);
        return {
            kod: p.kod, nomi: String(p.nomi ?? p.kod), sinf: (p.sinf as CategoryProductRow["sinf"]) ?? null, eron: Number(p.eron ?? 0),
            summa: p.summa || 0, foyda: p.foyda || 0, marja: num(p.marja), ostatka: Number(p.ostatka ?? 0), zaxiraOy: num(p.zaxiraOy),
            ostatkaQiymati: p.ostatkaQiymati ?? null, sales: e?.sales ?? 0, prevSales: e?.prevSales ?? 0, delta: e?.delta ?? null,
        };
    });
    for (const e of by.values()) {
        out.push({
            kod: e.key, nomi: e.name, sinf: null, eron: 0, summa: 0, foyda: 0, marja: null, ostatka: 0, zaxiraOy: null, ostatkaQiymati: null,
            sales: e.sales, prevSales: e.prevSales, delta: e.delta,
        });
    }
    return out;
}
