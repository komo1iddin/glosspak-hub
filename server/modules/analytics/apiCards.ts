import "server-only";

import type { Db } from "@/server/core/db";

import { loadAnalytics } from "./config";
import type { Filters } from "./filters";
import type { AnalyticsRules } from "./rules";
import { activityFeed as activityFeedOf, type ActivityDim } from "./queries/activity";
import { lostSales as lostSalesOf, salesChange as salesChangeOf, type SalesChangeArgs } from "./queries/ai";
import { categoryCard as categoryCardOf, customerCard as customerCardOf, productCard as productCardOf, search as searchOf } from "./queries/cards";
import { employeeCard as employeeCardOf, employeeList as employeeListOf, type SellerBasis } from "./queries/employees";
import { homeAlerts as homeAlertsOf, homeCategoriesYoy as homeCategoriesYoyOf, homeKpi as homeKpiOf, homeMovers as homeMoversOf } from "./queries/home";

type R = { rules?: AnalyticsRules };

export function productCard(db: Db, kod: string, f: Filters, opts: R = {}) {
    return productCardOf(db, kod, opts.rules ?? loadAnalytics(), f);
}

export function categoryCard(db: Db, name: string, f: Filters, opts: R = {}) {
    return categoryCardOf(db, name, opts.rules ?? loadAnalytics(), f);
}

export function customerCard(db: Db, key: string, f: Filters, opts: R = {}) {
    return customerCardOf(db, key, opts.rules ?? loadAnalytics(), f);
}

export function employeeList(db: Db, f: Filters, by?: SellerBasis) {
    return employeeListOf(db, f, by);
}

export function employeeCard(db: Db, key: string, f: Filters, by?: SellerBasis) {
    return employeeCardOf(db, key, f, by);
}

export function activityFeed(db: Db, dim: ActivityDim, key: string, f: Filters, opts: { months?: number; basis?: SellerBasis } = {}) {
    return activityFeedOf(db, dim, key, f, opts);
}

export function search(db: Db, q: string, f: Filters, limit = 8) {
    return searchOf(db, q, f.orgs, limit);
}

export function homeKpi(db: Db, f: Filters) {
    return homeKpiOf(db, f);
}

export function homeMovers(db: Db, f: Filters) {
    return homeMoversOf(db, f);
}

export function homeCategoriesYoy(db: Db, f: Filters) {
    return homeCategoriesYoyOf(db, f);
}

export function homeAlerts(db: Db, f: Filters, opts: R = {}) {
    return homeAlertsOf(db, f, opts.rules ?? loadAnalytics());
}

export function lostSales(db: Db, f: Filters, opts: R & { dan?: string | null; gacha?: string | null; limit?: number } = {}) {
    return lostSalesOf(db, f, opts.rules ?? loadAnalytics(), opts);
}

export function salesChange(db: Db, f: Filters, args: SalesChangeArgs = {}, opts: R = {}) {
    return salesChangeOf(db, f, opts.rules ?? loadAnalytics(), args);
}
