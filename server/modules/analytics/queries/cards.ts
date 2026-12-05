import "server-only";

import type { Db } from "@/server/core/db";
import { pySum } from "@/server/core/round";
import { casefold, one, orgFilter, rows, type Goods, type Orgs, type Row } from "@/server/core/sql";

import { abcClasses, type AbcClass } from "../abc";
import { breakdown, kpi, monthly, monthRows, period, type BreakdownRow, type Kpi, type MonthRow, type Slice } from "../cube";
import type { CustomerStatus } from "../customerStatus";
import { ratio } from "../metrics";
import type { Compare, Period } from "../periods";
import type { AnalyticsRules } from "../rules";
import { productStats } from "./catalog";
import { customerStats } from "./customers";

type CardFilters = { orgs: Orgs; dan?: string | null; gacha?: string | null; compare?: Compare };

function periodKpiMonthly(db: Db, sl: Slice, f: CardFilters): [Period, Kpi | null, MonthRow[]] {
    const per = period(db, f.dan, f.gacha, 3, f.compare);
    if (!per.months.length) return [per, null, []];
    return [per, kpi(db, sl, per), monthly(db, sl, per.available[0], per.gacha!)];
}

function cut(db: Db, sl: Slice, per: Period, dim: Parameters<typeof breakdown>[3], limit?: number): BreakdownRow[] {
    return per.months.length ? breakdown(db, sl, per, dim, limit) : [];
}

function reorderOf(db: Db, kod: string): Row | null {
    if (one(db, "SELECT 1 FROM sqlite_master WHERE type = 'view' AND name = 'v_reorder_latest'") === null) return null;
    const r = rows(
        db,
        `SELECT holat, holat_tartib AS holatTartib, buyurtma, buyurtma_summa AS buyurtmaSumma, zaxira_kun AS zaxiraKun,
                tugash_sanasi AS tugashSanasi, buyurtma_muddati AS buyurtmaMuddati, izoh
         FROM v_reorder_latest WHERE kod = :kod`,
        { kod },
    );
    return r[0] ?? null;
}

export type ProductInfo = {
    kod: string;
    nomi: string;
    kategoriya: string;
    eron: number;
    rasxod: number;
    summa: number;
    foyda: number;
    ostatka: number;
    birlikTannarx: number | null;
    ostatkaQiymati: number | null;
    zaxiraOy: number | null;
};

export function productCard(db: Db, kod: string, rules: AnalyticsRules, f: CardFilters) {
    const [ps, op] = productStats(f.orgs);
    const info = rows<ProductInfo>(
        db,
        `SELECT kod, nomi, kategoriya, eron, rasxod, summa, foyda, ostatka, birlik_tannarx AS birlikTannarx,
                ostatka_qiymati AS ostatkaQiymati, zaxira_oy AS zaxiraOy FROM ${ps} WHERE kod = :kod`,
        { kod, ...op },
    );
    if (!info.length) return null;
    const sl: Slice = { kod, orgs: f.orgs };
    const [per, k, months] = periodKpiMonthly(db, sl, f);
    const stats = rows<{ kod: string; nomi: string; summa: number }>(db, `SELECT kod, nomi, summa FROM ${ps} WHERE summa > 0`, op);
    const abc: AbcClass | null = abcClasses(stats, rules).find((r) => r.kod === kod)?.sinf ?? null;
    const [oc] = orgFilter(f.orgs);
    const stock = monthRows<{ oy: string; ostatka: number }>(
        db,
        `SELECT oy, SUM(ostatka) AS ostatka FROM v_stock_monthly WHERE kod = :kod${oc} GROUP BY oy ORDER BY oy`,
        { kod, ...op },
    );
    return {
        info: { ...info[0], abc },
        period: per,
        kpi: k,
        monthly: months,
        stock,
        reorder: reorderOf(db, kod),
        customers: cut(db, sl, per, "mijoz", 15),
        employees: cut(db, sl, per, "masul"),
    };
}

export function categoryCard(db: Db, name: string, rules: AnalyticsRules, f: CardFilters) {
    const [ps, op] = productStats(f.orgs);
    const prods = rows<Row & { kod: string; summa: number; foyda: number; ostatkaQiymati: number | null }>(
        db,
        `SELECT kod, nomi, kategoriya, eron, rasxod, summa, foyda, ostatka, ostatka_qiymati AS ostatkaQiymati, zaxira_oy AS zaxiraOy
         FROM ${ps} WHERE kategoriya = :k`,
        { k: name, ...op },
    );
    if (!prods.length) return null;
    for (const r of prods) r.marja = ratio(r.foyda, r.summa);
    const abc = new Map(abcClasses(prods.filter((r) => (r.summa || 0) > 0), rules).map((r) => [r.kod, r.sinf]));
    for (const r of prods) r.sinf = abc.get(r.kod) ?? null;
    prods.sort((a, b) => -(a.summa || 0) - -(b.summa || 0));
    const sl: Slice = { kategoriya: name, orgs: f.orgs };
    const [per, k, months] = periodKpiMonthly(db, sl, f);
    const total = Number(rows<{ t: number | null }>(db, `SELECT SUM(summa) AS t FROM ${ps}`, op)[0].t || 0);
    return {
        name,
        period: per,
        kpi: k,
        monthly: months,
        share: ratio(pySum(prods.map((r) => r.summa || 0)), total),
        stockValue: pySum(prods.map((r) => r.ostatkaQiymati || 0)),
        products: prods,
        customers: cut(db, sl, per, "mijoz", 15),
        employees: cut(db, sl, per, "masul"),
    };
}

export type CustomerCardStatus = CustomerStatus | "XARID_YOQ";

export function customerCard(db: Db, key: string, rules: AnalyticsRules, f: CardFilters & { goods?: Goods | null }) {
    const info = rows<Row>(db, "SELECT key, code, name AS nomi, group_name AS guruh FROM customers WHERE key = :k", { k: key });
    if (!info.length) return null;
    const sl: Slice = { mijoz: key, orgs: f.orgs, goods: f.goods };
    const [stats] = customerStats(db, sl, rules);
    const [per, k, months] = periodKpiMonthly(db, sl, f);
    const s = stats[0];
    const status = s
        ? { status: s.status as CustomerCardStatus, first: s.first, last: s.last, months: s.months, trend: s.trend, last3: s.last3, prev3: s.prev3 }
        : { status: "XARID_YOQ" as CustomerCardStatus };
    return {
        info: { ...info[0], ...status },
        period: per,
        kpi: k,
        monthly: months,
        products: cut(db, sl, per, "mahsulot", 20),
        categories: cut(db, sl, per, "kategoriya"),
        employees: cut(db, sl, per, "masul"),
    };
}

export type SearchResult = {
    products: { kod: string; nomi: string; kategoriya: string; summa: number }[];
    categories: string[];
    customers: { key: string; nomi: string; guruh: string; summa: number }[];
};

export function search(db: Db, q: string, orgs: Orgs, limit = 8): SearchResult {
    const n = casefold(q.trim());
    if (n.length < 2) return { products: [], categories: [], customers: [] };
    const [ps, op] = productStats(orgs);
    const prods = rows<SearchResult["products"][number]>(db, `SELECT kod, nomi, kategoriya, summa FROM ${ps}`, op);
    const custs = rows<SearchResult["customers"][number]>(
        db,
        `SELECT c.key, c.name AS nomi, c.group_name AS guruh, COALESCE(SUM(f.amount), 0) AS summa
         FROM customers c LEFT JOIN sales_facts f ON f.customer_key = c.key GROUP BY c.key, c.name, c.group_name`,
    );
    const cats = [...new Set(prods.map((p) => p.kategoriya))].sort();
    const bySales = <T extends { summa: number }>(a: T, b: T) => -(a.summa || 0) - -(b.summa || 0);
    return {
        products: prods.filter((p) => casefold(p.kod).includes(n) || casefold(p.nomi).includes(n)).sort(bySales).slice(0, limit),
        categories: cats.filter((c) => casefold(c).includes(n)).slice(0, limit),
        customers: custs.filter((c) => casefold(c.nomi || "").includes(n)).sort(bySales).slice(0, limit),
    };
}
