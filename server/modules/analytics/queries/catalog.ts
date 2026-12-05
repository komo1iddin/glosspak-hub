import "server-only";

import type { Db } from "@/server/core/db";
import { pySum } from "@/server/core/round";
import { goodsFilter, one, orgFilter, rows, type Goods, type Orgs, type Params } from "@/server/core/sql";

import { abcClasses, abcSummary, type AbcRow, type AbcSummaryRow } from "../abc";
import { categoryMonthly, type CategoryMonthRow } from "../categorySeries";
import { monthRows } from "../cube";
import { ratio, search } from "../metrics";
import { ANALYTICS_DEFAULTS, type AnalyticsRules } from "../rules";
import { productStatsSql } from "../views";

export function productStats(orgs: Orgs): [string, Params] {
    const [cond, params] = orgFilter(orgs);
    return [`(${productStatsSql(cond)}) ps`, params];
}

export function catFilter(kategoriya?: string | null, g?: Goods | null): [string, Params] {
    const [cond, params]: [string, Params] = kategoriya ? [" AND kategoriya = :kat", { kat: kategoriya }] : ["", {}];
    const [gc, gp] = goodsFilter(g);
    return [cond + gc, { ...params, ...gp }];
}

export function consumptionMonths(db: Db): number {
    return Number(one(db, "SELECT COUNT(DISTINCT month) FROM monthly_consumption") || 0);
}

export function categoryMonthlyRows(db: Db, cond: string, params: Params, topN: number, orgs: Orgs): [CategoryMonthRow[], string[]] {
    const [oc, op] = orgFilter(orgs);
    const raw = rows<{ oy: string; kategoriya: string; sales: number | null; profit: number | null }>(
        db,
        `SELECT oy, kategoriya, SUM(summa) AS sales, SUM(foyda) AS profit
         FROM v_sales WHERE summa <> 0${cond}${oc} GROUP BY oy, kategoriya ORDER BY oy`,
        { ...params, ...op },
    );
    return categoryMonthly(raw, topN);
}

export type CategoryRow = {
    kategoriya: string;
    products: number;
    sold: number;
    sales: number | null;
    profit: number | null;
    cost: number | null;
    stockValue: number;
    share?: number | null;
    margin?: number | null;
    stockMonths?: number | null;
};

export function categories(db: Db, kategoriya: string | null, rules: AnalyticsRules = ANALYTICS_DEFAULTS, orgs: Orgs = null, g?: Goods | null) {
    const [cond, params] = catFilter(kategoriya, g);
    const [ps, op] = productStats(orgs);
    const n = consumptionMonths(db);
    const cats = rows<CategoryRow>(
        db,
        `SELECT kategoriya, COUNT(*) AS products, SUM(CASE WHEN summa > 0 THEN 1 ELSE 0 END) AS sold,
                SUM(summa) AS sales, SUM(foyda) AS profit, SUM(tannarx) AS cost,
                SUM(COALESCE(ostatka_qiymati, 0)) AS stockValue
         FROM ${ps} WHERE 1=1${cond}
         GROUP BY kategoriya HAVING SUM(summa) > 0 OR SUM(CASE WHEN ostatka > 0 THEN 1 ELSE 0 END) > 0 OR SUM(ostatka_qiymati) <> 0
         ORDER BY SUM(summa) DESC`,
        { ...params, ...op },
    );
    const totalSales = pySum(cats.map((c) => c.sales || 0));
    for (const c of cats) {
        c.share = ratio(c.sales, totalSales);
        c.margin = ratio(c.profit, c.sales);
        c.stockMonths = n ? ratio(c.stockValue * n, c.cost) : null;
    }
    const kpi = {
        sales: totalSales,
        profit: pySum(cats.map((c) => c.profit || 0)),
        stockValue: pySum(cats.map((c) => c.stockValue || 0)),
        margin: null as number | null,
        months: n,
    };
    kpi.margin = ratio(kpi.profit, kpi.sales);
    const [monthly, series] = categoryMonthlyRows(db, cond, params, rules.categoryChartN, orgs);
    return { kpi, categories: cats, monthly, series };
}

export type ProductStatRow = {
    kod: string;
    nomi: string;
    kategoriya: string;
    rasxod: number;
    summa: number;
    foyda: number;
    ostatka: number;
    zaxiraOy: number | null;
    marja?: number | null;
};

export type TrendRow = { kod: string; nomi: string; kategoriya: string; birinchi: number; oxirgi: number; farq: number; ozgarish: number | null };

export type ProductsResult = {
    abcSummary: AbcSummaryRow[];
    abc: AbcRow<ProductStatRow & { foyda: number }>[];
    topSales: ProductStatRow[];
    topProfit: ProductStatRow[];
    lowMargin: ProductStatRow[];
    trend: TrendRow[];
};

const byNum = <T>(f: (r: T) => number) => (a: T, b: T) => f(a) - f(b);

export function products(db: Db, rules: AnalyticsRules, kategoriya: string | null, q: string | null, orgs: Orgs, g?: Goods | null): ProductsResult {
    const [cond, params] = catFilter(kategoriya, g);
    const [ps, op] = productStats(orgs);
    const stats = rows<ProductStatRow>(
        db,
        `SELECT kod, nomi, kategoriya, rasxod, summa, foyda, ostatka, zaxira_oy AS zaxiraOy FROM ${ps} WHERE summa > 0${cond}`,
        { ...params, ...op },
    );
    for (const r of stats) r.marja = ratio(r.foyda, r.summa);
    const abc = abcClasses(stats, rules);

    const [first, last] = rows<{ oy: string | null }>(
        db,
        "SELECT MIN(month) AS oy FROM monthly_consumption UNION ALL SELECT MAX(month) FROM monthly_consumption",
    ).map((r) => r.oy);
    let trend: TrendRow[] = [];
    if (first !== null && first !== undefined) {
        trend = monthRows<TrendRow>(
            db,
            `SELECT kod, nomi, kategoriya,
                    SUM(CASE WHEN oy = :first THEN summa ELSE 0 END) AS birinchi,
                    SUM(CASE WHEN oy = :last THEN summa ELSE 0 END) AS oxirgi
             FROM v_consumption_monthly WHERE 1=1${cond}${orgFilter(orgs)[0]} GROUP BY kod, nomi, kategoriya`,
            { first, last, ...params, ...op },
        ).filter((t) => t.birinchi || t.oxirgi);
        for (const t of trend) {
            t.farq = t.oxirgi - t.birinchi;
            t.ozgarish = t.birinchi > 0 ? ratio(t.farq, t.birinchi) : null;
        }
        trend.sort(byNum((t) => -Math.abs(t.farq)));
    }
    return {
        abcSummary: abcSummary(abc),
        abc: search(abc, q),
        topSales: search([...stats].sort(byNum((r) => -r.summa)), q).slice(0, rules.topN),
        topProfit: [...search(stats, q)].sort(byNum((r) => -r.foyda)).slice(0, rules.topN),
        lowMargin: [...search(stats, q)].sort(byNum((r) => r.marja!)).slice(0, rules.lowMarginN),
        trend: search(trend, q),
    };
}

export type StockRow = {
    kod: string;
    nomi: string;
    kategoriya: string;
    rasxod: number;
    summa: number;
    ostatka: number;
    ostatkaQiymati: number | null;
    zaxiraOy: number | null;
    oylikRasxod: number;
    oylikSumma: number;
};

export type StockList = "outOfStock" | "dead" | "excess" | "negative";
export const STOCK_LISTS: readonly StockList[] = ["outOfStock", "dead", "excess", "negative"];

export type StockResult = {
    kpi: { stockValue: number; outOfStock: number; dead: number; excess: number; negative: number; excessMonths: number };
    byCategory: { kategoriya: string; stockValue: number }[];
} & Record<StockList, StockRow[]>;

export function stock(db: Db, rules: AnalyticsRules, kategoriya: string | null, q: string | null, orgs: Orgs, g?: Goods | null): StockResult {
    const [cond, params] = catFilter(kategoriya, g);
    const [ps, op] = productStats(orgs);
    const n = consumptionMonths(db) || 1;
    const all = rows<StockRow>(
        db,
        `SELECT kod, nomi, kategoriya, rasxod, summa, ostatka, ostatka_qiymati AS ostatkaQiymati, zaxira_oy AS zaxiraOy
         FROM ${ps} WHERE 1=1${cond}`,
        { ...params, ...op },
    );
    for (const r of all) {
        r.oylikRasxod = (r.rasxod || 0) / n;
        r.oylikSumma = (r.summa || 0) / n;
    }
    const out = all.filter((r) => (r.rasxod || 0) > 0 && (r.ostatka || 0) <= 0);
    const dead = all.filter((r) => (r.ostatka || 0) > 0 && !r.rasxod);
    const excess = all.filter((r) => r.zaxiraOy !== null && r.zaxiraOy >= rules.excessMonths);
    const negative = all.filter((r) => (r.ostatka || 0) < 0);
    const byCat = new Map<string, number>();
    for (const r of all) {
        if (r.ostatkaQiymati) byCat.set(r.kategoriya, (byCat.get(r.kategoriya) ?? 0) + r.ostatkaQiymati);
    }
    return {
        kpi: {
            stockValue: pySum(byCat.values()),
            outOfStock: out.length,
            dead: dead.length,
            excess: excess.length,
            negative: negative.length,
            excessMonths: rules.excessMonths,
        },
        byCategory: [...byCat].sort((a, b) => b[1] - a[1]).map(([kategoriya, stockValue]) => ({ kategoriya, stockValue })),
        outOfStock: search(out.sort(byNum((r) => -(r.summa || 0))), q),
        dead: search(dead.sort((a, b) => -(a.ostatkaQiymati || 0) - -(b.ostatkaQiymati || 0) || -a.ostatka - -b.ostatka), q),
        excess: search(excess.sort(byNum((r) => -(r.ostatkaQiymati || 0))), q),
        negative: search(negative.sort(byNum((r) => r.ostatka)), q),
    };
}

export function goodsOfCategory(db: Db, kategoriya: string): { kod: string; nomi: string; summa: number }[] {
    return rows(
        db,
        "SELECT kod, nomi, summa FROM v_product_stats WHERE kategoriya = :k AND (summa > 0 OR ostatka > 0) ORDER BY summa DESC, nomi",
        { k: kategoriya },
    );
}

export function meta(db: Db): Record<string, unknown> {
    const cats = rows<{ kategoriya: string }>(
        db,
        `SELECT kategoriya, SUM(summa) AS summa FROM v_product_stats GROUP BY kategoriya
         HAVING SUM(summa) > 0 OR SUM(CASE WHEN ostatka > 0 THEN 1 ELSE 0 END) > 0 ORDER BY SUM(summa) DESC`,
    );
    return { categories: cats.map((c) => c.kategoriya) };
}
