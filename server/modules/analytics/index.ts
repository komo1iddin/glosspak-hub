import "server-only";

import type { ModuleManifest } from "@/server/core/registry";

import { homeBriefAgent } from "./agentHomeBrief";
import { salesControl } from "./controls";
import { metricDefs } from "./metricDefs";
import { digest, events } from "./digest";
import { entries } from "./agent";
import { daily, sync, window } from "./jobs";
import { meta } from "./queries/catalog";
import { views } from "./views";

const TABLES = ["sales_facts", "stock_monthly", "analytics_daily_sales", "analytics_sales_plan", "analytics_sales_window"];

export const manifest: ModuleManifest = {
    name: "analytics",
    title: "Analitika",
    depends: ["base"],
    tables: TABLES,
    copies: TABLES.filter((t) => t !== "analytics_sales_plan"),
    views: ["v_sales", "v_analytics_sales_open","v_stock_monthly", "v_product_stats", "v_analytics_daily_sales", "v_analytics_sales_window"],
    viewSql: views,
    jobs: [
        { name: "sync", run: sync },
        { name: "daily", run: daily },
        { name: "window", run: window },
    ],
    meta,
    agentTools: entries,
    digest,
    agents: () => [homeBriefAgent()],
    events,
    permissions: [["analytics.plan", "Sotuv rejasini kiritish va o'zgartirish (ko'rish - hammaga)"]],
    controls: [salesControl],
    metrics: metricDefs,
};

export * as schema from "./schema";

export { resolveFilters, sliceOf, type Drill, type FilterParams, type Filters } from "./filters";
export { loadAnalytics, loadDailyRules } from "./config";
export { HOME_BRIEF_AGENT, latestHomeBrief, type HomeBrief } from "./agentHomeBrief";
export type { AnalyticsRules, DailyRules } from "./rules";
export { CUSTOMER_STATUSES, CUSTOMER_STATUS_LEGACY, type CustomerStatus } from "./customerStatus";
export { OTHERS } from "./categorySeries";
export { DIMS, type BreakdownRow, type Dim, type Kpi, type Labels, type Metric, type MonthRow } from "./cube";
export type { Period } from "./periods";
export { openMonth, scopedToPeriod, type OpenMonth } from "./mtd";
export { STOCK_LISTS, type StockList } from "./queries/catalog";
export { ALERTS, type Alert, type AlertCode } from "./queries/home";
export { PlanError, type PlanCell, type PlanPage } from "./plans";
export type { PlanMonthRow, PlanMonthStatus } from "./plan";
export type { EmployeeCard, EmployeeList, EmployeeRow } from "./queries/employees";
export type { CustomerRow, CustomerStatuses, StatusSummary } from "./queries/customers";

export {
    categoryMonthly,
    categorySales,
    customerFlow,
    customerList,
    customerRetention,
    customerStatuses,
    planEmployees,
    planOrgFacts,
    planPage,
    productAbc,
    productTops,
    productTrend,
    salesBreakdown,
    salesKpi,
    salesMonthly,
    salesMonthlyProducts,
    salesPeriod,
    savePlan,
    stockHealth,
    stockList,
    thisMonth,
} from "./api";
export type { SellerBasis } from "./queries/employees";
export { dailyAmounts } from "./daily";
export {
    categoryCard,
    customerCard,
    employeeCard,
    employeeList,
    homeAlerts,
    homeCategoriesYoy,
    homeKpi,
    homeMovers,
    activityFeed,
    lostSales,
    productCard,
    salesChange,
    search,
} from "./apiCards";
export { goodsOfCategory } from "./queries/catalog";
export { categoryProducts, EXPLORE_VIEWS, salesExplore, type CategoryProductRow, type ExploreRow, type ExploreTotals, type ExploreView } from "./queries/explore";
export { filterOptions, type FilterOption, type FilterOptions } from "./queries/filterOptions";
export { planLog, type PlanLog, type PlanStamp } from "./queries/planLog";
export { salesBreakdownWithDropped } from "./queries/dropped";
export { listsOf, stockAll, type StockAll, type StockItem } from "./queries/stockRows";
export { exportTable, statusParam, TABLES as EXPORT_TABLES, type ExportParams, type ExportTable } from "./export";

