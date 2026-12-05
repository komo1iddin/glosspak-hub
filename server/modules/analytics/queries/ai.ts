import "server-only";

import type { Db } from "@/server/core/db";
import { pyRound, pySum } from "@/server/core/round";
import { orgFilter, rows, type Goods, type Orgs, type Params } from "@/server/core/sql";

import { breakdown as changeBreakdown, type ChangeBreakdown, type Line } from "../change";
import { availableMonths, monthRows, where } from "../cube";
import { estimate, type LostSalesRow, type ProductHistory } from "../lostSales";
import { addMonths } from "../periods";
import type { AnalyticsRules } from "../rules";

type Scope = { orgs: Orgs; goods?: Goods | null };

type Mutable<T> = { -readonly [K in keyof T]: T[K] };
type History = Mutable<Required<ProductHistory>> & { sales: Record<string, number>; profit: Record<string, number>; stock: Record<string, number> };

export type LostSales = {
    estimate: true;
    period: string[];
    baseMonths: number;
    totalLostSales: number;
    totalLostProfit: number;
    productsTotal: number;
    products: LostSalesRow[];
};

export function lostSales(db: Db, f: Scope, rules: AnalyticsRules, opts: { dan?: string | null; gacha?: string | null; limit?: number } = {}): LostSales {
    const months = availableMonths(db);
    const empty = { estimate: true as const, baseMonths: rules.lostSalesBaseMonths, totalLostSales: 0, totalLostProfit: 0, productsTotal: 0, products: [] };
    if (!months.length) return { ...empty, period: [] };
    const gacha = opts.gacha || months[months.length - 1];
    const dan = opts.dan || addMonths(gacha, -(rules.lostSalesPeriodMonths - 1));
    const period = months.filter((m) => dan <= m && m <= gacha);
    const [cond, p] = where({ orgs: f.orgs, goods: f.goods });
    const byKod = new Map<string, History>();
    for (const r of monthRows<{ kod: string; nomi: string; kategoriya: string; oy: string; summa: number | null; foyda: number | null }>(
        db,
        `SELECT kod, MAX(nomi) AS nomi, MAX(kategoriya) AS kategoriya, oy, SUM(summa) AS summa, SUM(foyda) AS foyda
         FROM v_sales WHERE 1=1${cond} GROUP BY kod, oy`,
        p,
    )) {
        let h = byKod.get(r.kod);
        if (!h) byKod.set(r.kod, (h = { kod: r.kod, nomi: r.nomi, kategoriya: r.kategoriya, sales: {}, profit: {}, stock: {} }));
        h.sales[r.oy] = r.summa || 0;
        h.profit[r.oy] = r.foyda || 0;
    }
    const [oc, op] = orgFilter(f.orgs);
    for (const r of monthRows<{ kod: string; oy: string; q: number | null }>(
        db,
        `SELECT kod, oy, SUM(CASE WHEN ostatka > 0 THEN ostatka ELSE 0 END) AS q FROM v_stock_monthly WHERE 1=1${oc} GROUP BY kod, oy`,
        op,
    )) {
        const h = byKod.get(r.kod);
        if (h) h.stock[r.oy] = r.q || 0;
    }
    const synced = monthRows<{ oy: string }>(db, "SELECT DISTINCT oy FROM v_stock_monthly ORDER BY oy").map((r) => r.oy);
    for (const h of byKod.values()) {
        const seen = [
            ...Object.entries(h.stock).filter(([, q]) => q > 0).map(([m]) => m),
            ...Object.entries(h.sales).filter(([, v]) => v).map(([m]) => m),
        ];
        const first = seen.length ? seen.reduce((a, b) => (a <= b ? a : b)) : null;
        for (const m of synced) if (first !== null && m >= first && !Object.hasOwn(h.stock, m)) h.stock[m] = 0;
    }
    const found = estimate(byKod.values(), period, rules.lostSalesBaseMonths);
    return {
        ...empty,
        period,
        totalLostSales: pyRound(pySum(found.map((r) => r.lostSales)), 2),
        totalLostProfit: pyRound(pySum(found.map((r) => r.lostProfit)), 2),
        productsTotal: found.length,
        products: opts.limit ? found.slice(0, opts.limit) : found,
    };
}

const COLS =
    "kod, MAX(nomi) AS nomi, MAX(kategoriya) AS kategoriya, mijoz_key, MAX(mijoz) AS mijoz, masul_key AS xodim_key, " +
    "MAX(masul) AS xodim, SUM(rasxod) AS qty, SUM(summa) AS summa, SUM(foyda) AS foyda";

function lines(db: Db, f: Scope, view: string, cond: string, params: Params, oneOff: ReadonlySet<string>): Line[] {
    const [fc, fp] = where({ orgs: f.orgs, goods: f.goods });
    return rows<{ kod: string; nomi: string; kategoriya: string; mijoz_key: string; mijoz: string; xodim_key: string; xodim: string; qty: number | null; summa: number | null; foyda: number | null }>(
        db,
        `SELECT ${COLS} FROM ${view} WHERE ${cond}${fc} GROUP BY kod, mijoz_key, masul_key`,
        { ...params, ...fp },
    ).map((r) => ({
        kod: r.kod, nomi: r.nomi, kategoriya: r.kategoriya, oneOff: oneOff.has(r.kategoriya), mijozKey: r.mijoz_key, mijoz: r.mijoz,
        xodimKey: r.xodim_key, xodim: r.xodim, qty: r.qty || 0, summa: r.summa || 0, foyda: r.foyda || 0,
    }));
}

export type SalesChangeArgs = {
    mode?: "window" | "months" | null;
    aDan?: string | null;
    aGacha?: string | null;
    bDan?: string | null;
    bGacha?: string | null;
    top?: number | null;
};

export type SalesChange =
    | { error: "no_sales" }
    | ({ periods: { mode: "window" | "months"; a: string | null; b: string | null }; oneOffCategories: string[] } & ChangeBreakdown);

export function salesChange(db: Db, f: Scope, rules: AnalyticsRules, args: SalesChangeArgs = {}): SalesChange {
    const oneOff = new Set(rules.oneOffCategories);
    const top = Math.max(1, Math.min(Math.trunc(args.top || 10), 50));
    let a: Line[];
    let b: Line[];
    let periods: { mode: "window" | "months"; a: string | null; b: string | null };
    if ((args.mode || "window") === "window") {
        a = lines(db, f, "v_analytics_sales_window", "davr = :d", { d: "joriy" }, oneOff);
        b = lines(db, f, "v_analytics_sales_window", "davr = :d", { d: "oldingi" }, oneOff);
        const span = rows<{ davr: string; dan: string; gacha: string }>(
            db,
            "SELECT davr, MIN(dan) AS dan, MAX(gacha) AS gacha FROM v_analytics_sales_window GROUP BY davr",
        );
        const dates = new Map(span.map((r) => [r.davr, `${r.dan}..${r.gacha}`]));
        periods = { mode: "window", a: dates.get("joriy") ?? null, b: dates.get("oldingi") ?? null };
    } else {
        const months = availableMonths(db);
        if (!months.length) return { error: "no_sales" };
        const aGacha = args.aGacha || months[months.length - 1];
        const aDan = args.aDan || aGacha;
        const n = Number(aGacha.slice(0, 4)) * 12 + Number(aGacha.slice(5, 7)) - (Number(aDan.slice(0, 4)) * 12 + Number(aDan.slice(5, 7)));
        const bGacha = args.bGacha || addMonths(aDan, -1);
        const bDan = args.bDan || addMonths(bGacha, -n);
        const cond = "oy >= :dan AND oy <= :gacha";
        a = lines(db, f, "v_sales", cond, { dan: `${aDan}-01`, gacha: `${aGacha}-01` }, oneOff);
        b = lines(db, f, "v_sales", cond, { dan: `${bDan}-01`, gacha: `${bGacha}-01` }, oneOff);
        periods = { mode: "months", a: `${aDan}..${aGacha}`, b: `${bDan}..${bGacha}` };
    }
    return { periods, oneOffCategories: [...oneOff].sort(), ...changeBreakdown(a, b, top) };
}
