import "server-only";

import type { ModuleManifest } from "@/server/core/registry";

import { digest, events } from "./digest";
import { sync } from "./jobs";
import { entries } from "./agent";
import { advisorAgent } from "./agentAdvisor";
import { RECEIVABLES } from "./access";
import { receivablesControl } from "./controls";
import { metricDefs } from "./metricDefs";
import { views } from "./views";

export const manifest: ModuleManifest = {
    name: "finance",
    title: "Moliya",
    depends: ["base"],
    tables: ["finance_cash", "finance_receivables", "finance_payables", "finance_pnl", "finance_cashflow", "finance_purchases", "finance_promises", "finance_customer_flags", "finance_credit_limits"],
    copies: ["finance_cash", "finance_receivables", "finance_payables", "finance_pnl", "finance_cashflow", "finance_purchases"],
    views: ["v_finance_cash", "v_finance_receivables", "v_finance_payables", "v_finance_pnl", "v_finance_cashflow", "v_finance_purchases"],
    viewSql: views,
    jobs: [{ name: "sync", run: sync }],
    router: "/api/finance",
    agentTools: entries,
    digest,
    events,
    agents: () => [advisorAgent()],
    permissions: [
        ["finance", "Moliya bo'limi: pul, qarzlar, foyda va zarar, pul oqimi, xaridlar"],
        [RECEIVABLES, "Faqat mijozlar qarzi: Qarzlar sahifasi va debitorka ko'rsatkichlari (moliyaning qolgani yopiq)"],
    ],
    controls: [receivablesControl],
    metrics: metricDefs,
};

export { canViewFinance, FinanceAccessError, PERMISSION, RECEIVABLES, type FinanceFilters } from "./access";
export { receivableRows } from "./debtors";
export { advisorView, type AdvisorItem, type AdvisorView } from "./advisorView";
export {
    exportFinance,
    getCashBalance,
    getCashFlowItems,
    getCashFlowMonthly,
    getCashFlowSources,
    getCashFlowSummary,
    getCashOutlook,
    getCustomerDebt,
    getHomeFinance,
    getNetPosition,
    getOverdueByCustomer,
    getOverdueReceivables,
    getPayables,
    getProfitItems,
    getProfitMonthly,
    getProfitSteps,
    getProfitSummary,
    getWorkingCapitalHistory,
    getBalanceHistory,
    getPurchases,
    getPurchasesSummary,
    getReceivables,
} from "./api";
export { exportFinanceView, getCashFlowItemHistory, getProfitItemHistory, getPurchaseHistory, type CashflowHistoryMonth, type HistoryMonth, type PurchaseHistoryMonth } from "./screens";
export type { CashflowItem, FlowNode } from "./cashflow";
export type { Period } from "./engine";
export type { HomeStrip, LastMonthProfit, OverdueAlert, PartnerDebt } from "./home";
export { backfillBalances, daysOf, monthEnds, type BackfillDay, type BalancePoint, type WorkingCapitalPoint } from "./history";
export { loadRules } from "./jobs";
export type { Outlook } from "./outlook";
export type { Metric, PnlItem, PnlMonthRow, PnlStep, PnlStepKey } from "./pnl";
export type { PurchaseRow } from "./purchases";
export type { AgeBucket, CashRow, DebtRow } from "./queries";
export {
    addPromise,
    cancelPromise,
    customerCollections,
    keyCustomers,
    loadCollections,
    setFlag,
    setLimit,
    type CollectionRules,
    type CustomerCollections,
} from "./collections";
