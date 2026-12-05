import "server-only";

import type { IsoDate } from "@/server/core/dates";

import { financeContext, profitContext, receivablesContext, type FinanceFilters } from "./access";
import { cashOutlook } from "./aiTools";
import { cashflowPage, cashflowSources } from "./cashflow";
import { exportTable, isExportTable } from "./export";
import { balanceHistory, workingCapitalHistory, type BalancePoint, type WorkingCapitalPoint } from "./history";
import { home, overdueByCustomer, partner } from "./home";
import { pnlPage } from "./pnl";
import { purchasesPage } from "./purchases";
import { expenseGroupOf } from "./rules";
import { overview, type AgeBucket, type CashRow, type DebtRow } from "./queries";

export async function getCashBalance(f?: FinanceFilters): Promise<{ asOf: IsoDate | null; total: number; naqd: number; bank: number; accounts: CashRow[] }> {
    const c = await financeContext(f);
    const o = overview(c.db, c.orgs, c.rules);
    return { asOf: o.asOf, total: o.kpi.cash, naqd: o.kpi.cashNaqd, bank: o.kpi.cashBank, accounts: o.cash };
}

export async function getReceivables(f?: FinanceFilters): Promise<{
    asOf: IsoDate | null;
    overdueDays: number;
    debt: number;
    debtors: number;
    overdue: number;
    overdueShare: number | null;
    advance: number;
    advanceCount: number;
    ages: AgeBucket[];
    rows: DebtRow[];
}> {
    const c = await receivablesContext(f);
    const o = overview(c.db, c.orgs, c.rules);
    const k = o.kpi;
    return {
        asOf: o.asOf,
        overdueDays: c.rules.overdueDays,
        debt: k.debt,
        debtors: k.debtors,
        overdue: k.overdue,
        overdueShare: k.overdueShare,
        advance: k.advance,
        advanceCount: k.advanceCount,
        ages: o.ages,
        rows: o.rows,
    };
}

export async function getOverdueReceivables(f?: FinanceFilters): Promise<{ asOf: IsoDate | null; overdueDays: number; amount: number; count: number; share: number | null; top: DebtRow[] }> {
    const c = await financeContext(f);
    const o = overview(c.db, c.orgs, c.rules);
    const late = o.rows.filter((r) => r.muddatiOtgan > 0).sort((a, b) => b.muddatiOtgan - a.muddatiOtgan);
    return { asOf: o.asOf, overdueDays: c.rules.overdueDays, amount: o.kpi.overdue, count: o.kpi.overdueCount, share: o.kpi.overdueShare, top: late.slice(0, c.rules.topN) };
}

export async function getPayables(f?: FinanceFilters): Promise<{
    asOf: IsoDate | null;
    overdueDays: number;
    payable: number;
    suppliers: number;
    payableOverdue: number;
    prepaid: number;
    prepaidCount: number;
    rows: DebtRow[];
}> {
    const c = await financeContext(f);
    const o = overview(c.db, c.orgs, c.rules);
    const k = o.kpi;
    return { asOf: o.asOf, overdueDays: c.rules.overdueDays, payable: k.payable, suppliers: k.suppliers, payableOverdue: k.payableOverdue, prepaid: k.prepaid, prepaidCount: k.prepaidCount, rows: o.suppliers };
}

export async function getNetPosition(f?: FinanceFilters): Promise<{ asOf: IsoDate | null; net: number; cash: number; debt: number; prepaid: number; payable: number; advance: number }> {
    const c = await financeContext(f);
    const o = overview(c.db, c.orgs, c.rules);
    const k = o.kpi;
    return { asOf: o.asOf, net: k.net, cash: k.cash, debt: k.debt, prepaid: k.prepaid, payable: k.payable, advance: k.advance };
}

export async function getCustomerDebt(key: string, f?: FinanceFilters) {
    const c = await financeContext(f);
    return partner(c.db, key, c.orgs, c.rules);
}

export async function getOverdueByCustomer(f?: FinanceFilters): Promise<Record<string, number>> {
    const c = await receivablesContext(f);
    return overdueByCustomer(c.db, c.orgs, c.rules);
}

export async function getHomeFinance(f?: FinanceFilters) {
    const c = await financeContext(f);
    return home(c.db, c.orgs, c.rules, c.today);
}

export async function getWorkingCapitalHistory(f?: FinanceFilters): Promise<WorkingCapitalPoint[]> {
    const c = await financeContext(f);
    return workingCapitalHistory(c.db, c.orgs, c.rules);
}

export async function getBalanceHistory(f?: FinanceFilters): Promise<BalancePoint[]> {
    const c = await financeContext(f);
    return balanceHistory(c.db, c.orgs, c.rules);
}

export async function getProfitSummary(f?: FinanceFilters) {
    const c = await profitContext(f);
    const p = pnlPage(c.db, c.orgs, c.dan, c.gacha, c.today, c.compare);
    return { period: p.period, kpi: p.kpi };
}

export async function getProfitSteps(f?: FinanceFilters) {
    const c = await profitContext(f);
    const p = pnlPage(c.db, c.orgs, c.dan, c.gacha, c.today, c.compare);
    return { period: p.period, steps: p.steps };
}

export async function getProfitItems(f?: FinanceFilters) {
    const c = await profitContext(f);
    const p = pnlPage(c.db, c.orgs, c.dan, c.gacha, c.today, c.compare);
    return { period: p.period, items: p.items.map((it) => ({ ...it, guruh: it.tur === "expense" ? expenseGroupOf(c.rules, it.nomi) : null })) };
}

export async function getProfitMonthly(f?: FinanceFilters) {
    const c = await profitContext(f);
    const p = pnlPage(c.db, c.orgs, c.dan, c.gacha, c.today, c.compare);
    return { period: p.period, monthly: p.monthly };
}

export async function getCashFlowSummary(f?: FinanceFilters) {
    const c = await financeContext(f);
    const p = cashflowPage(c.db, c.orgs, c.dan, c.gacha, c.today, c.compare);
    return { period: p.period, kpi: p.kpi };
}

export async function getCashFlowItems(f?: FinanceFilters) {
    const c = await financeContext(f);
    const p = cashflowPage(c.db, c.orgs, c.dan, c.gacha, c.today, c.compare);
    return { period: p.period, items: p.items };
}

export async function getCashFlowMonthly(f?: FinanceFilters) {
    const c = await financeContext(f);
    const p = cashflowPage(c.db, c.orgs, c.dan, c.gacha, c.today, c.compare);
    return { period: p.period, monthly: p.monthly };
}

export async function getCashFlowSources(f?: FinanceFilters) {
    const c = await financeContext(f);
    return cashflowSources(cashflowPage(c.db, c.orgs, c.dan, c.gacha, c.today, c.compare));
}

export async function getPurchasesSummary(f?: FinanceFilters) {
    const c = await financeContext(f);
    const p = purchasesPage(c.db, c.orgs, c.dan, c.gacha, c.today, c.compare);
    return { period: p.period, kpi: p.kpi, monthly: p.monthly };
}

export async function getPurchases(f?: FinanceFilters) {
    const c = await financeContext(f);
    const p = purchasesPage(c.db, c.orgs, c.dan, c.gacha, c.today, c.compare);
    return { period: p.period, rows: p.rows };
}

export async function getCashOutlook(days?: number | null, f?: FinanceFilters) {
    const c = await financeContext(f);
    return cashOutlook(c.db, c.orgs, c.rules, days, c.today);
}

export async function exportFinance(table: string, f?: FinanceFilters): Promise<Response | null> {
    const c = await financeContext(f);
    return isExportTable(table) ? exportTable(c, table, c.session.locale) : null;
}
