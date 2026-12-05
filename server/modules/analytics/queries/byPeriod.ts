import "server-only";

import type { Db } from "@/server/core/db";
import { pySum } from "@/server/core/round";
import { rows, type Goods, type Orgs } from "@/server/core/sql";

import { abcClasses, abcSummary, type AbcRow, type AbcSummaryRow } from "../abc";
import type { CategoryMonthRow } from "../categorySeries";
import { breakdown, kpi, period, where, type Slice } from "../cube";
import { ratio, search } from "../metrics";
import type { Compare, Period } from "../periods";
import type { AnalyticsRules } from "../rules";
import { categories as baseCategories, catFilter, productStats, products as baseProducts, type ProductsResult, type TrendRow } from "./catalog";

function slice(kategoriya: string | null, orgs: Orgs, g?: Goods | null): Slice {
    return { kategoriya, orgs, goods: g ?? null };
}

type ByProduct = { kod: string; nomi: string; kategoriya: string; summa: number; foyda: number; oldingi: number };

function byProduct(db: Db, sl: Slice, per: Period): ByProduct[] {
    const [cond, p] = where(sl);
    const cur = "oy >= :dan AND oy <= :gacha";
    return rows<ByProduct>(
        db,
        `SELECT kod, MAX(nomi) AS nomi, MAX(kategoriya) AS kategoriya,
                SUM(CASE WHEN ${cur} THEN summa ELSE 0 END) AS summa,
                SUM(CASE WHEN ${cur} THEN foyda ELSE 0 END) AS foyda,
                SUM(CASE WHEN ${cur} THEN 0 ELSE summa END) AS oldingi
         FROM v_sales WHERE oy >= :pdan AND oy <= :gacha${cond} GROUP BY kod`,
        { dan: `${per.dan}-01`, gacha: `${per.gacha}-01`, pdan: `${per.prevDan}-01`, ...p },
    );
}

export type CategoryPeriodRow = {
    kategoriya: string;
    products: number;
    stockValue: number;
    sales: number;
    profit: number;
    cost: number;
    sold: number;
    share: number;
    margin: number | null;
    prevSales: number | null;
    delta: number | null;
    stockMonths: number | null;
};

export type CategoriesResult = {
    period: Period;
    kpi: { sales: unknown; profit: unknown; margin: unknown; months: number; stockValue: number } | null;
    categories: CategoryPeriodRow[];
    monthly: CategoryMonthRow[];
    series: string[];
};

export function categories(
    db: Db, kategoriya: string | null, rules: AnalyticsRules, orgs: Orgs, dan?: string | null, gacha?: string | null, g?: Goods | null,
    compare: Compare = "prev",
): CategoriesResult {
    const base = baseCategories(db, kategoriya, rules, orgs, g);
    const per = period(db, dan, gacha, 3, compare);
    if (!per.months.length) return { ...base, period: per, kpi: null } as unknown as CategoriesResult;
    const sl = slice(kategoriya, orgs, g);
    const by = new Map(breakdown(db, sl, per, "kategoriya").map((r) => [r.key, r]));
    const sold = new Map<string, number>();
    for (const r of byProduct(db, sl, per)) if (r.summa > 0) sold.set(r.kategoriya, (sold.get(r.kategoriya) ?? 0) + 1);
    const list = new Map<string, Record<string, unknown>>(base.categories.map((c) => [c.kategoriya, { ...c }]));
    for (const name of by.keys()) if (!list.has(name)) list.set(name, { kategoriya: name, products: 0, stockValue: 0 });
    const n = per.months.length;
    const out: CategoryPeriodRow[] = [];
    for (const [name, c] of list) {
        const b = by.get(name);
        const sales = b?.sales || 0;
        const profit = b?.profit || 0;
        Object.assign(c, {
            sales, profit, cost: sales - profit, sold: sold.get(name) ?? 0, share: b?.share || 0,
            margin: b?.margin ?? null, prevSales: b?.prevSales ?? null, delta: b?.delta ?? null,
        });
        c.stockMonths = ratio((c.stockValue as number) * n, c.cost as number);
        out.push(c as CategoryPeriodRow);
    }
    out.sort((a, b) => -a.sales - -b.sales);
    const k = kpi(db, sl, per);
    return {
        period: per,
        kpi: { sales: k.sales, profit: k.profit, margin: k.margin, months: n, stockValue: pySum(out.map((c) => c.stockValue || 0)) },
        categories: out,
        monthly: base.monthly,
        series: base.series,
    };
}

export type ProductPeriodRow = {
    kod: string;
    nomi: string;
    kategoriya: string;
    summa: number;
    foyda: number;
    marja: number | null;
    ostatka: number;
    zaxiraOy: number | null;
};

export type ProductsPeriodResult = {
    period: Period;
    abcSummary: AbcSummaryRow[];
    abc: AbcRow<ProductPeriodRow>[] | ProductsResult["abc"];
    topSales: ProductPeriodRow[] | ProductsResult["topSales"];
    topProfit: ProductPeriodRow[] | ProductsResult["topProfit"];
    lowMargin: ProductPeriodRow[] | ProductsResult["lowMargin"];
    trend: TrendRow[];
};

export function products(
    db: Db, rules: AnalyticsRules, kategoriya: string | null, q: string | null, orgs: Orgs, dan?: string | null, gacha?: string | null,
    g?: Goods | null,
    compare: Compare = "prev",
): ProductsPeriodResult {
    const per = period(db, dan, gacha, 3, compare);
    if (!per.months.length) return { ...baseProducts(db, rules, kategoriya, q, orgs, g), period: per };
    const [cond, params] = catFilter(kategoriya, g);
    const [ps, op] = productStats(orgs);
    const now = new Map(
        rows<{ kod: string; ostatka: number; zaxiraOy: number | null }>(db, `SELECT kod, ostatka, zaxira_oy AS zaxiraOy FROM ${ps} WHERE 1=1${cond}`, {
            ...params, ...op,
        }).map((r) => [r.kod, r]),
    );
    const list = byProduct(db, slice(kategoriya, orgs, g), per);

    const stats: ProductPeriodRow[] = [];
    for (const r of list) {
        if (r.summa > 0) {
            const st = now.get(r.kod);
            stats.push({
                kod: r.kod, nomi: r.nomi, kategoriya: r.kategoriya, summa: r.summa, foyda: r.foyda, marja: ratio(r.foyda, r.summa),
                ostatka: st?.ostatka || 0, zaxiraOy: st?.zaxiraOy ?? null,
            });
        }
    }
    const abc = abcClasses(stats, rules);

    const trend: TrendRow[] = list
        .filter((r) => r.summa || r.oldingi)
        .map((r) => ({
            kod: r.kod, nomi: r.nomi, kategoriya: r.kategoriya, birinchi: r.oldingi, oxirgi: r.summa, farq: r.summa - r.oldingi,
            ozgarish: r.oldingi > 0 ? ratio(r.summa - r.oldingi, r.oldingi) : null,
        }));
    trend.sort((a, b) => -Math.abs(a.farq) - -Math.abs(b.farq));

    const found = search(stats, q);
    return {
        period: per,
        abcSummary: abcSummary(abc),
        abc: search(abc, q),
        topSales: [...found].sort((a, b) => -a.summa - -b.summa).slice(0, rules.topN),
        topProfit: [...found].sort((a, b) => -a.foyda - -b.foyda).slice(0, rules.topN),
        lowMargin: [...found].sort((a, b) => a.marja! - b.marja!).slice(0, rules.lowMarginN),
        trend: search(trend, q),
    };
}
