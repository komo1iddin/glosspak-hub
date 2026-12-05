import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { getHubDb } from "@/server/core/db";
import { loadSettings } from "@/server/core/settings";
import { resolveFilters, salesMonthly, stockHealth } from "@/server/modules/analytics";
import { getCashBalance, getCashFlowItemHistory, getCashFlowItems, getCashFlowMonthly, getCashFlowSources, getCashFlowSummary, getBalanceHistory, getCashOutlook, getHomeFinance, getPayables, getProfitItemHistory, getProfitItems, getProfitMonthly, getProfitSteps, getProfitSummary, getPurchaseHistory, getWorkingCapitalHistory, daysOf, getPurchases, getPurchasesSummary, getReceivables, advisorView, PERMISSION as FINANCE_PERMISSION } from "@/server/modules/finance";
import { hasPermission } from "@/server/core/auth";

import { contextSearchSchema } from "@/lib/context-search";
import { requireSession } from "./session";

const period = (p: { dan: string | null; gacha: string | null; prevDan?: string | null; prevGacha?: string | null }) => ({ dan: p.dan, gacha: p.gacha, prevDan: p.prevDan ?? null, prevGacha: p.prevGacha ?? null });

export const getFinanceOverview = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .validator(contextSearchSchema)
  .handler(async ({ data, context }) => {
    const f = { org: data.org, dan: data.dan, gacha: data.gacha, sol: data.sol };
    const [cash, recv, pay, home, outlook, flow, steps, cfMonthly, cfSummary, history] = await Promise.all([getCashBalance(f), getReceivables(f), getPayables(f), getHomeFinance(f), getCashOutlook(30, f), getCashFlowSources(f), getProfitSteps(f), getCashFlowMonthly(f), getCashFlowSummary(f), getBalanceHistory({ org: f.org })]);
    const cashEnd = new Map(history.map((h) => [String(h.day).slice(0, 7), h.cash]));
    const late = recv.rows.filter((r) => r.muddatiOtgan > 0).sort((a, b) => b.muddatiOtgan - a.muddatiOtgan);
    return {
      live: Boolean(cash.asOf || recv.asOf),
      asOf: cash.asOf ?? recv.asOf,
      overdueDays: recv.overdueDays,
      cash: { total: cash.total, naqd: cash.naqd, bank: cash.bank },
      receivables: { debt: recv.debt, debtors: recv.debtors, overdue: recv.overdue, overdueCount: late.length, overdueShare: recv.overdueShare, ages: recv.ages.map((a) => ({ index: a.index, from: a.from, to: a.to, amount: a.amount })) },
      topOverdue: late.slice(0, 10).map((r) => ({ key: r.key, name: r.nomi, amount: r.muddatiOtgan })),
      payables: { payable: pay.payable, suppliers: pay.suppliers, overdue: pay.payableOverdue },
      net: home.kpi.net,
      netAdvances: home.kpi.prepaid - home.kpi.advance,
      profit: home.profit ? { month: home.profit.oy, value: home.profit.sof.value, prev: home.profit.sof.prev, delta: home.profit.sof.delta, margin: home.profit.sofMarja } : null,
      outlook: outlook.monthsAveraged.length ? { days: outlook.days, enough: outlook.enough, lasts: outlook.daysCashLasts, projected: outlook.projectedCash, avgIn: outlook.avgMonthIn, avgOut: outlook.avgMonthOut, avgNet: outlook.avgMonthNet, months: outlook.monthsAveraged, cashNow: outlook.cashNow, nets: cfMonthly.monthly.filter((m) => outlook.monthsAveraged.includes(String(m.oy).slice(0, 7)) || outlook.monthsAveraged.includes(String(m.oy))).map((m) => m.sof) } : null,
      flow: { period: period(flow.period), in: flow.kirim, out: flow.chiqim, net: flow.sof, sources: flow.sources.map((n) => ({ key: n.key, name: n.nomi, amount: n.amount })), targets: flow.targets.map((n) => ({ key: n.key, name: n.nomi, amount: n.amount })) },
      flowKpi: cfSummary.kpi,
      cashMonthly: cfMonthly.monthly.slice(-12).map((m) => ({ month: String(m.oy).slice(0, 7), in: m.kirim, out: m.chiqim, net: m.sof, balance: cashEnd.get(String(m.oy).slice(0, 7)) ?? null })),
      steps: steps.steps.map((s) => ({ key: s.key, amount: s.amount, sign: s.sign, total: s.total })),
      advisor: hasPermission(context.session, FINANCE_PERMISSION) ? advisorView(await getHubDb(loadSettings().databasePath), context.session.locale, context.session.login) : null,
    };
  });

async function workingCapital(org: string[] | undefined, ar: number, ap: number) {
  try {
    const base = await getProfitSummary({ org });
    const k = base.kpi;
    const months = base.period.months;
    if (!k || !months.length || !(k.sotuv.value > 0)) return null;
    const days = months.reduce((n, m) => n + new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)), 0)).getUTCDate(), 0);
    const revenue = k.sotuv.value;
    const cogs = k.sotuv.value - k.yalpi.value;
    const db = await getHubDb(loadSettings().databasePath);
    let inventory: number | null = null;
    try {
      inventory = stockHealth(db, resolveFilters(db, { org })).kpi.stockValue;
    } catch {
      inventory = null;
    }
    const dso = daysOf(ar, revenue, days);
    const dpo = cogs > 0 ? daysOf(ap, cogs, days) : null;
    const dio = cogs > 0 && inventory !== null ? daysOf(inventory, cogs, days) : null;
    let trend: Awaited<ReturnType<typeof getWorkingCapitalHistory>> = [];
    try {
      trend = await getWorkingCapitalHistory({ org });
    } catch {
      trend = [];
    }
    return {
      dan: base.period.dan, gacha: base.period.gacha, days, revenue, cogs, ar, ap, inventory,
      dso, dpo, dio, ccc: dpo !== null && dio !== null ? dso + dio - dpo : null,
      trend,
    };
  } catch {
    return null;
  }
}

export type FinanceOverview = Awaited<ReturnType<typeof getFinanceOverview>>;

export const DEBT_VIEWS = ["receivables", "payables", "advances", "prepaid"] as const;
export type DebtView = (typeof DEBT_VIEWS)[number];

export const getDebtsPage = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .validator(contextSearchSchema)
  .handler(async ({ data, context }) => {
    const f = { org: data.org };
    const full = context.session.grants.includes("finance");
    const empty = { asOf: null, payable: 0, rows: [] as Awaited<ReturnType<typeof getPayables>>["rows"] };
    const [recv, pay, history] = await Promise.all([getReceivables(f), full ? getPayables(f) : Promise.resolve(empty), full ? getBalanceHistory(f) : Promise.resolve([])]);
    const wc = full ? await workingCapital(data.org, recv.debt, pay.payable) : null;
    const party = (r: (typeof recv.rows)[number]) => ({ key: r.key, name: r.nomi, group: r.guruh, debt: r.qarz, a0: r.yosh0, a1: r.yosh1, a2: r.yosh2, a3: r.yosh3, overdue: r.muddatiOtgan, advance: r.avans });
    return {
      asOf: recv.asOf ?? pay.asOf,
      overdueDays: recv.overdueDays,
      ages: recv.ages.map((a) => ({ index: a.index, from: a.from, to: a.to })),
      customers: recv.rows.map(party),
      suppliers: pay.rows.map(party),
      history: history.map((h) => ({ day: h.day, receivables: h.receivables, overdue: h.overdue, payables: h.payables, payablesOverdue: h.payablesOverdue })),
      workingCapital: wc,
    };
  });

export type DebtsPage = Awaited<ReturnType<typeof getDebtsPage>>;

export const getCashPage = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .validator(contextSearchSchema)
  .handler(async ({ data }) => {
    const [cash, history] = await Promise.all([getCashBalance({ org: data.org }), getBalanceHistory({ org: data.org })]);
    return {
      history: history.map((h) => ({ day: h.day, cash: h.cash })),
      asOf: cash.asOf,
      accounts: cash.accounts.map((a) => ({ key: a.key, account: a.hisob, org: a.org, kind: a.tur, currency: a.valyuta, amountCur: a.summaVal, amount: a.summa })),
      total: cash.total,
    };
  });

export type CashPage = Awaited<ReturnType<typeof getCashPage>>;

export const PNL_KINDS = ["cost", "expense", "other_income", "other_expense"] as const;
export const EXPENSE_GROUPS = ["staff", "selling", "logistics", "admin", "production", "taxes", "depreciation"] as const;
export type PnlKind = (typeof PNL_KINDS)[number];

export const getProfitPage = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .validator(contextSearchSchema)
  .handler(async ({ data }) => {
    const f = { org: data.org, dan: data.dan, gacha: data.gacha, sol: data.sol };
    const [sum, steps, items, monthly] = await Promise.all([getProfitSummary(f), getProfitSteps(f), getProfitItems(f), getProfitMonthly(f)]);
    return {
      period: period(sum.period),
      kpi: sum.kpi,
      salesRegister: await salesRegisterTotal(data.org, sum.period.dan, sum.period.gacha),
      steps: steps.steps.map((s) => ({ key: s.key, amount: s.amount, sign: s.sign, total: s.total })),
      monthly: monthly.monthly.slice(-12).map((m) => ({ month: m.oy.slice(0, 7), net: m.sof, margin: m.sofMarja })),
      items: items.items.map((i) => ({ key: i.key, kind: i.tur as PnlKind, name: i.nomi, amount: i.summa, prev: i.oldingi, diff: i.summa - i.oldingi, change: i.ozgarish, share: i.ulush, group: i.guruh })),
    };
  });

export type ProfitPage = Awaited<ReturnType<typeof getProfitPage>>;

async function salesRegisterTotal(org: string | string[] | undefined, dan: string | null, gacha: string | null): Promise<number | null> {
  if (!dan || !gacha) return null;
  try {
    const db = await getHubDb(loadSettings().databasePath);
    const lo = dan.slice(0, 7), hi = gacha.slice(0, 7);
    const rows = salesMonthly(db, resolveFilters(db, { org, dan: lo, gacha: hi })).filter((r) => {
      const m = String(r.oy).slice(0, 7);
      return lo <= m && m <= hi;
    });
    return rows.length ? rows.reduce((s, r) => s + r.sales, 0) : null;
  } catch {
    return null;
  }
}

export const getProfitItemMonths = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .validator(contextSearchSchema.extend({ key: z.string().min(1).max(300) }))
  .handler(async ({ data }) => {
    const h = await getProfitItemHistory(data.key, { org: data.org });
    return (h?.monthly ?? []).slice(-12).map((m) => ({ month: m.oy.slice(0, 7), amount: m.summa }));
  });

export const getCashFlowPage = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .validator(contextSearchSchema)
  .handler(async ({ data }) => {
    const f = { org: data.org, dan: data.dan, gacha: data.gacha, sol: data.sol };
    const [sum, items, monthly] = await Promise.all([getCashFlowSummary(f), getCashFlowItems(f), getCashFlowMonthly(f)]);
    return {
      period: period(sum.period),
      kpi: sum.kpi,
      monthly: monthly.monthly.slice(-12).map((m) => ({ month: m.oy.slice(0, 7), in: m.kirim, out: m.chiqim, net: m.sof })),
      items: items.items.map((i) => ({ key: i.key, name: i.nomi, in: i.kirim, out: i.chiqim, net: i.sof, prevNet: i.oldingiSof, change: i.ozgarish })),
    };
  });

export type CashFlowPage = Awaited<ReturnType<typeof getCashFlowPage>>;

export const getCashFlowItemMonths = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .validator(contextSearchSchema.extend({ key: z.string().min(1).max(300) }))
  .handler(async ({ data }) => {
    const h = await getCashFlowItemHistory(data.key, { org: data.org });
    return (h?.monthly ?? []).slice(-12).map((m) => ({ month: m.oy.slice(0, 7), in: m.kirim, out: m.chiqim }));
  });

export const getPurchasesPage = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .validator(contextSearchSchema)
  .handler(async ({ data }) => {
    const f = { org: data.org, dan: data.dan, gacha: data.gacha, sol: data.sol };
    const [sum, list] = await Promise.all([getPurchasesSummary(f), getPurchases(f)]);
    const months = sum.monthly.slice(-13);
    return {
      period: period(sum.period),
      kpi: sum.kpi ? { amount: sum.kpi.summa, products: sum.kpi.mahsulotlar, effect: sum.kpi.narxTasiri, effectShare: sum.kpi.narxTasiriUlush } : null,
      monthly: months.slice(-12).map((m, i, a) => {
        const prev = i > 0 ? a[i - 1].summa : months.length > 12 ? months[0].summa : null;
        return { month: m.oy.slice(0, 7), amount: m.summa, change: prev ? (m.summa - prev) / Math.abs(prev) : null };
      }),
      rows: list.rows.map((r) => ({ key: r.key, code: r.kod || null, name: r.nomi, category: r.kategoriya, qty: r.miqdor, amount: r.summa, price: r.narx, prevPrice: r.oldingiNarx, priceChange: r.narxOzgarish, effect: r.tasir })),
    };
  });

export type PurchasesPageData = Awaited<ReturnType<typeof getPurchasesPage>>;

export const getPurchaseMonths = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .validator(contextSearchSchema.extend({ key: z.string().min(1).max(300) }))
  .handler(async ({ data }) => {
    const h = await getPurchaseHistory(data.key, { org: data.org });
    return (h?.monthly ?? []).slice(-12).map((m) => ({ month: m.oy.slice(0, 7), amount: m.summa, price: m.narx }));
  });
