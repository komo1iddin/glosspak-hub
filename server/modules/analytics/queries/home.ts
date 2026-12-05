import "server-only";

import type { Db } from "@/server/core/db";
import { pySum } from "@/server/core/round";
import { goodsFilter, one, rows, type Goods, type Orgs } from "@/server/core/sql";

import { abcClasses } from "../abc";
import { availableMonths, breakdown, totals, type BreakdownRow, type Totals } from "../cube";
import type { CustomerStatus } from "../customerStatus";
import { delta } from "../metrics";
import { addMonths, type Period } from "../periods";
import type { AnalyticsRules } from "../rules";
import { productStats } from "./catalog";
import { customerStats } from "./customers";

type Scope = { orgs: Orgs; goods?: Goods | null };

export type HomeMetric = { value: number | null; prev: number | null; delta: number | null; yoy: number | null; yoyDelta: number | null };

export type HomeKpi = { month: string | null; hasYoy: boolean; kpi: Record<keyof Totals, HomeMetric> | null };

export function homeKpi(db: Db, f: Scope): HomeKpi {
    const months = availableMonths(db);
    if (!months.length) return { month: null, hasYoy: false, kpi: null };
    const m = months[months.length - 1];
    const sl = { orgs: f.orgs, goods: f.goods };
    const cur = totals(db, sl, m, m);
    const prev = totals(db, sl, addMonths(m, -1), addMonths(m, -1));
    const yoyM = addMonths(m, -12);
    let yoy: Totals | null = months.includes(yoyM) ? totals(db, sl, yoyM, yoyM) : null;
    if (yoy !== null && !yoy.sales) yoy = null;
    const kpi = {} as Record<keyof Totals, HomeMetric>;
    for (const k of Object.keys(cur) as (keyof Totals)[]) {
        kpi[k] = { value: cur[k], prev: prev[k], delta: delta(cur[k], prev[k]), yoy: yoy ? yoy[k] : null, yoyDelta: yoy ? delta(cur[k], yoy[k]) : null };
    }
    return { month: m, hasYoy: yoy !== null, kpi };
}

function lastMonthPeriod(m: string): Period {
    return { months: [m], dan: m, gacha: m, prevDan: addMonths(m, -1), prevGacha: addMonths(m, -1), available: [] };
}

export type HomeMovers = { month: string | null; categories: BreakdownRow[]; risers: BreakdownRow[]; fallers: BreakdownRow[] };

export function homeMovers(db: Db, f: Scope): HomeMovers {
    const months = availableMonths(db);
    if (!months.length) return { month: null, categories: [], risers: [], fallers: [] };
    const m = months[months.length - 1];
    const sl = { orgs: f.orgs, goods: f.goods };
    const per = lastMonthPeriod(m);
    const movers = breakdown(db, sl, per, "mahsulot").filter((p) => p.prevSales);
    const change = (r: BreakdownRow) => (r.sales as number) - (r.prevSales as number);
    return {
        month: m,
        categories: breakdown(db, sl, per, "kategoriya"),
        risers: [...movers].sort((a, b) => -change(a) - -change(b)).slice(0, 5),
        fallers: [...movers].sort((a, b) => change(a) - change(b)).slice(0, 5),
    };
}

export function homeCategoriesYoy(db: Db, f: Scope): BreakdownRow[] {
    const months = availableMonths(db);
    if (!months.length) return [];
    const m = months[months.length - 1];
    const per = lastMonthPeriod(m);
    return breakdown(db, { orgs: f.orgs, goods: f.goods }, { ...per, prevDan: addMonths(m, -12), prevGacha: addMonths(m, -12) }, "kategoriya");
}

export const ALERTS = ["koala_order", "a_class_out", "customers_lost", "customers_declining", "negative_stock"] as const;
export type AlertCode = (typeof ALERTS)[number];

export type Alert = {
    code: AlertCode;
    level: "red" | "amber" | "gray";
    count: number;
    amount?: number;
    items?: { kod: string; nomi: string }[];
    to: { page: "supply" } | { page: "stock"; list: "outOfStock" | "negative" } | { page: "customers"; status: CustomerStatus };
};

type ProductRow = { kod: string; nomi: string; summa: number; ostatka: number; rasxod: number };

function productRows(db: Db, f: Scope): ProductRow[] {
    const [ps, op] = productStats(f.orgs);
    const [gc, gp] = goodsFilter(f.goods);
    return rows<ProductRow>(db, `SELECT kod, nomi, summa, ostatka, rasxod FROM ${ps} WHERE 1=1${gc}`, { ...op, ...gp });
}

function aClassOut(stats: ProductRow[], rules: AnalyticsRules) {
    return abcClasses(stats.filter((r) => (r.summa || 0) > 0), rules).filter((r) => r.sinf === "A" && (r.ostatka || 0) <= 0);
}

export function aClassOutProducts(db: Db, f: Scope, rules: AnalyticsRules): { kod: string; nomi: string }[] {
    if (!availableMonths(db).length) return [];
    return aClassOut(productRows(db, f), rules).map((r) => ({ kod: r.kod, nomi: r.nomi }));
}

function viewExists(db: Db, name: string): boolean {
    return one(db, "SELECT 1 FROM sqlite_master WHERE type = 'view' AND name = :n", { n: name }) !== null;
}

export function homeAlerts(db: Db, f: Scope, rules: AnalyticsRules): Alert[] {
    if (!availableMonths(db).length) return [];
    const urgent = viewExists(db, "v_reorder_latest") ? Number(one(db, "SELECT COUNT(*) FROM v_reorder_latest WHERE holat_tartib <= 2") || 0) : 0;
    const stats = productRows(db, f);
    const aOut = aClassOut(stats, rules);
    const negative = stats.filter((r) => (r.ostatka || 0) < 0).length;
    const [custs] = customerStats(db, { orgs: f.orgs, goods: f.goods }, rules);
    const lost = custs.filter((c) => c.status === "YOQOLGAN" && c.prev3 > 0);
    const declining = custs.filter((c) => c.status === "PASAYMOQDA");
    const alerts: Alert[] = [
        { code: "koala_order", level: "red", count: urgent, to: { page: "supply" } },
        {
            code: "a_class_out", level: "red", count: aOut.length, to: { page: "stock", list: "outOfStock" },
            items: aOut.slice(0, 5).map((r) => ({ kod: r.kod, nomi: r.nomi })),
        },
        { code: "customers_lost", level: "amber", count: lost.length, to: { page: "customers", status: "YOQOLGAN" }, amount: pySum(lost.map((c) => c.prev3)) },
        {
            code: "customers_declining", level: "amber", count: declining.length, to: { page: "customers", status: "PASAYMOQDA" },
            amount: pySum(declining.map((c) => c.prev3 - c.last3)),
        },
        { code: "negative_stock", level: "gray", count: negative, to: { page: "stock", list: "negative" } },
    ];
    return alerts.filter((a) => a.count);
}
