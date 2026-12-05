import { createServerFn } from "@tanstack/react-start";

import { getHomeLayout, hasPermission, resolveRequestSession, setHomeLayout } from "@/server/core/auth";
import { z } from "zod";
import { getHubDb } from "@/server/core/db";
import { loadSettings } from "@/server/core/settings";
import { dailyAmounts, homeAlerts, homeKpi, latestHomeBrief, resolveFilters, salesMonthly, thisMonth } from "@/server/modules/analytics";
import { addDays, today } from "@/server/core/dates";
import { agentsFor } from "@/server/core/agents";
import { briefSections } from "@/server/core/digest";
import { load } from "@/server/core/registry";
import { getBalanceHistory, getCashOutlook, getHomeFinance, getProfitMonthly } from "@/server/modules/finance";

import { contextSearchSchema } from "@/lib/context-search";
import { requireSession } from "./session";

const TREND = 12;
const DAYS = 30;
const FEED = 6;

function salesDays(amounts: Record<string, number>, yesterday: string) {
  const day = (n: number) => addDays(yesterday, n);
  return Array.from({ length: DAYS }, (_v, i) => {
    const d = day(i - DAYS + 1);
    return { day: d, sales: amounts[d] ?? 0, prev: amounts[day(i - 2 * DAYS + 1)] ?? 0 };
  });
}

export const getHomePage = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .validator(contextSearchSchema)
  .handler(async ({ data, context }) => {
    const db = await getHubDb(loadSettings().databasePath);
    const f = resolveFilters(db, { org: data.org, tkat: data.tkat, tkod: data.tkod });
    const m = thisMonth(db, f);
    const last = homeKpi(db, f);
    const end = last.month;
    const salesTrend = salesMonthly(db, f)
      .map((r) => ({ month: String(r.oy).slice(0, 7), sales: r.sales, margin: r.margin }))
      .filter((r) => !end || r.month <= end.slice(0, 7))
      .slice(-TREND);
    let finance: Awaited<ReturnType<typeof getHomeFinance>> | null = null;
    let profitTrend: { month: string; net: number }[] = [];
    let balances: Awaited<ReturnType<typeof getBalanceHistory>> = [];
    let cashLasts: { days: number | null; avgNet: number } | null = null;
    if (hasPermission(context.session, "finance")) {
      try {
        finance = await getHomeFinance({ org: data.org });
        const pm = await getProfitMonthly({ org: data.org }).catch(() => ({ monthly: [] as { oy: string; sof: number }[] }));
        const doneBefore = finance.profit?.oy ?? null;
        profitTrend = pm.monthly.filter((r) => !doneBefore || r.oy.slice(0, 7) <= doneBefore.slice(0, 7)).slice(-TREND).map((r) => ({ month: r.oy.slice(0, 7), net: r.sof }));
        balances = (await getBalanceHistory({ org: data.org })).slice(-(TREND + 1));
        const o = await getCashOutlook(30, { org: data.org });
        cashLasts = o.monthsAveraged.length ? { days: o.daysCashLasts, avgNet: o.avgMonthNet } : null;
      } catch {
        finance = null;
      }
    }
    const alerts = homeAlerts(db, f);
    const countOf = (code: string) => alerts.find((a) => a.code === code)?.count ?? 0;
    const stock = { urgent: countOf("koala_order"), aOut: countOf("a_class_out") };
    let feed: { agent: string; runId: number; at: string; status: string; summary: string | null }[] = [];
    try {
      feed = agentsFor(db, context.session, await load())
        .flatMap((a) => a.runs.map((r) => ({ agent: a.id, runId: r.id, at: r.startedAt, status: r.status, summary: r.summary?.split("\n").find(Boolean) ?? null })))
        .sort((a, b) => b.at.localeCompare(a.at))
        .slice(0, FEED);
    } catch {
      feed = [];
    }
    const me = await resolveRequestSession();
    const facts = await briefSections(await load(), { db, asOf: today(), locale: context.session.locale, orgs: f.orgs, perms: new Set(context.session.grants), scope: context.session.scope });
    return {
      facts,
      days: salesDays(dailyAmounts(db, f.orgs, f.goods), addDays(today(), -1)),
      stock,
      feed,
      name: context.session.name,
      layout: me ? getHomeLayout(db, me.userId) : null,
      brief: context.session.grants.includes("assistant") ? latestHomeBrief(db, context.session.locale, context.session.login, today()) : null,
      advisor: hasPermission(context.session, "finance") ? await advisorNote(db, context.session) : null,
      month: {
        month: m.oy,
        prevMonth: m.oldingiOy,
        passed: m.kunlar,
        workdays: m.jamiKunlar,
        days: m.oyKunlari,
        sales: m.sotuv,
        prevSame: m.oldingiShuDavr,
        change: m.ozgarish,
        forecast: m.prognoz,
        forecastChange: m.prognozOzgarish,
        prevTotal: m.oldingiOyJami,
        avg: m.kunlikOrtacha,
        lastSale: m.oxirgiSotuv,
        synced: m.synced,
        goods: Boolean(data.tkat || data.tkod),
        plan: m.reja ? { plan: m.reja.reja, achieved: m.reja.bajarildi, expected: m.reja.kutilgan, ahead: m.reja.farq, forecastPct: m.reja.prognozBajarish, reaches: m.reja.yetadi, perDay: m.reja.kerakKunlik } : null,
        series: m.series.map((r) => ({ day: r.kun, current: r.joriy, prev: r.oldingi, daily: r.kunlik })),
      },
      last: { month: last.month, hasYoy: last.hasYoy, kpi: last.kpi },
      salesTrend,
      finance: finance ? { asOf: finance.asOf, kpi: finance.kpi, profit: finance.profit ? { month: finance.profit.oy, value: finance.profit.sof.value, delta: finance.profit.sof.delta, margin: finance.profit.sofMarja } : null, profitTrend, balances, cashLasts } : null,
    };
  });

export type HomePage = Awaited<ReturnType<typeof getHomePage>>;

const ADVISOR = "finance_advisor";
const ADVISOR_LINES = 4;
async function advisorNote(db: Awaited<ReturnType<typeof getHubDb>>, session: Parameters<typeof agentsFor>[1]) {
  try {
    const agent = agentsFor(db, session, await load()).find((a) => a.id === ADVISOR);
    const since = addDays(today(), -8);
    const run = agent?.runs.find((r) => r.summary && r.startedAt.slice(0, 10) >= since);
    if (!run?.summary) return null;
    return { id: ADVISOR, runId: run.id, at: run.startedAt, text: run.summary.split("\n").filter(Boolean).slice(0, ADVISOR_LINES).join("\n"), rating: run.rating };
  } catch {
    return null;
  }
}

export const saveHomeLayout = createServerFn({ method: "POST" })
  .middleware([requireSession])
  .validator(z.object({ ids: z.array(z.string().min(1).max(32)).max(24).nullable() }))
  .handler(async ({ data }) => {
    const me = await resolveRequestSession();
    if (!me) return { ok: false };
    setHomeLayout(await getHubDb(loadSettings().databasePath), me.userId, data.ids);
    return { ok: true };
  });
