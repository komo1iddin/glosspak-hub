import "server-only";

import { today as localToday, type IsoDate } from "@/server/core/dates";
import type { Db } from "@/server/core/db";

import { loadAnalytics, loadDailyRules } from "./config";
import { breakdown, kpi, labels, monthly, monthlyProducts, period, type BreakdownRow, type Dim, type Kpi, type Labels, type MonthRow } from "./cube";
import type { CustomerStatus } from "./customerStatus";
import { thisMonth as thisMonthOf, type ThisMonth } from "./daily";
import { sliceOf, type Drill, type Filters } from "./filters";
import type { Period } from "./periods";
import { employeePlans, orgFacts, page as planPageOf, save, type EmployeePlans, type PlanCell, type PlanPage } from "./plans";
import type { AnalyticsRules, DailyRules } from "./rules";
import { categories as categoriesByPeriod, products as productsByPeriod } from "./queries/byPeriod";
import { categories as categoriesBase, stock, type StockList, type StockRow } from "./queries/catalog";
import { customerFlowByMonth, customerList as customerListOf, customerRetention as retentionOf, customerStatuses as statusesOf } from "./queries/customers";

export function salesPeriod(db: Db, f: Filters): Period {
    return period(db, f.dan, f.gacha, 3, f.compare);
}

export function salesKpi(db: Db, f: Filters, drill: Drill = {}): { period: Period; kpi: Kpi | null; labels: Labels } {
    const per = period(db, f.dan, f.gacha, 3, f.compare);
    const sl = sliceOf(f, drill);
    return { period: per, kpi: per.months.length ? kpi(db, sl, per) : null, labels: labels(db, sl) };
}

export function salesMonthly(db: Db, f: Filters, drill: Drill = {}): MonthRow[] {
    const per = period(db, f.dan, f.gacha, 3, f.compare);
    return per.months.length ? monthly(db, sliceOf(f, drill), per.available[0], per.gacha!) : [];
}

export function salesMonthlyProducts(db: Db, f: Filters, drill: Drill = {}): { oy: string; products: number }[] {
    const per = period(db, f.dan, f.gacha, 3, f.compare);
    return per.months.length ? monthlyProducts(db, sliceOf(f, drill), per.available[0], per.gacha!) : [];
}

export function salesBreakdown(db: Db, f: Filters, dim: Dim, opts: { drill?: Drill; limit?: number } = {}): { period: Period; rows: BreakdownRow[] } {
    const per = period(db, f.dan, f.gacha, 3, f.compare);
    const limit = opts.limit ?? (dim === "mijoz" || dim === "mahsulot" ? 15 : undefined);
    return { period: per, rows: per.months.length ? breakdown(db, sliceOf(f, opts.drill), per, dim, limit) : [] };
}

export function thisMonth(db: Db, f: Filters, opts: { today?: IsoDate; rules?: DailyRules } = {}): ThisMonth {
    return thisMonthOf(db, f.orgs, opts.rules ?? loadDailyRules(), opts.today ?? localToday(), f.goods);
}

export function planPage(db: Db, f: Filters, opts: { canEdit: boolean; year?: number | null; today?: IsoDate; rules?: DailyRules }): PlanPage {
    const today = opts.today ?? localToday();
    const forecast = thisMonthOf(db, f.orgs, opts.rules ?? loadDailyRules(), today).prognoz;
    return planPageOf(db, f.orgs, opts.year || Number(today.slice(0, 4)), forecast, today, opts.canEdit);
}

export function planOrgFacts(db: Db, f: Filters, opts: { year?: number | null; today?: IsoDate } = {}): Record<string, Record<string, number>> {
    const today = opts.today ?? localToday();
    return orgFacts(db, f.orgs, opts.year || Number(today.slice(0, 4)), today);
}

export function planEmployees(db: Db, opts: { year?: number | null; today?: IsoDate; rules?: AnalyticsRules } = {}): EmployeePlans {
    const today = opts.today ?? localToday();
    const rules = opts.rules ?? loadAnalytics();
    return employeePlans(db, opts.year || Number(today.slice(0, 4)), today, rules.planIncludeEmployees, rules.planExcludeEmployees);
}

export function savePlan(db: Db, cells: readonly PlanCell[], user: string): number {
    return save(db, cells, user);
}

type CatalogOpts = { kategoriya?: string | null; q?: string | null; rules?: AnalyticsRules };

export function categorySales(db: Db, f: Filters, opts: CatalogOpts = {}) {
    const r = categoriesByPeriod(db, opts.kategoriya || null, opts.rules ?? loadAnalytics(), f.orgs, f.dan, f.gacha, f.goods, f.compare);
    return { period: r.period, kpi: r.kpi, categories: r.categories };
}

export function categoryMonthly(db: Db, f: Filters, opts: CatalogOpts = {}) {
    const r = categoriesBase(db, opts.kategoriya || null, opts.rules ?? loadAnalytics(), f.orgs, f.goods);
    return { monthly: r.monthly, series: r.series };
}

function productsOf(db: Db, f: Filters, opts: CatalogOpts) {
    return productsByPeriod(db, opts.rules ?? loadAnalytics(), opts.kategoriya || null, opts.q || null, f.orgs, f.dan, f.gacha, f.goods, f.compare);
}

export function productAbc(db: Db, f: Filters, opts: CatalogOpts = {}) {
    const r = productsOf(db, f, opts);
    return { period: r.period, abcSummary: r.abcSummary, abc: r.abc };
}

export function productTops(db: Db, f: Filters, opts: CatalogOpts = {}) {
    const r = productsOf(db, f, opts);
    return { period: r.period, topSales: r.topSales, topProfit: r.topProfit, lowMargin: r.lowMargin };
}

export function productTrend(db: Db, f: Filters, opts: CatalogOpts = {}) {
    const r = productsOf(db, f, opts);
    return { period: r.period, trend: r.trend };
}

export function stockHealth(db: Db, f: Filters, opts: CatalogOpts = {}) {
    const r = stock(db, opts.rules ?? loadAnalytics(), opts.kategoriya || null, null, f.orgs, f.goods);
    return { kpi: r.kpi, byCategory: r.byCategory };
}

export function stockList(db: Db, f: Filters, list: StockList, opts: CatalogOpts = {}): StockRow[] {
    return stock(db, opts.rules ?? loadAnalytics(), opts.kategoriya || null, opts.q || null, f.orgs, f.goods)[list];
}

export function customerStatuses(db: Db, f: Filters, opts: { drill?: Drill; rules?: AnalyticsRules } = {}) {
    return statusesOf(db, sliceOf(f, opts.drill), opts.rules ?? loadAnalytics());
}

export function customerList(db: Db, f: Filters, opts: { status?: CustomerStatus | null; q?: string | null; drill?: Drill; rules?: AnalyticsRules } = {}) {
    return customerListOf(db, sliceOf(f, opts.drill), opts.rules ?? loadAnalytics(), opts);
}

export function customerRetention(db: Db, f: Filters, opts: { drill?: Drill; rules?: AnalyticsRules } = {}) {
    return retentionOf(db, sliceOf(f, opts.drill), opts.rules ?? loadAnalytics());
}

export function customerFlow(db: Db, f: Filters, opts: { drill?: Drill; rules?: AnalyticsRules } = {}) {
    return customerFlowByMonth(db, sliceOf(f, opts.drill), opts.rules ?? loadAnalytics());
}
