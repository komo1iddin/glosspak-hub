import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { getHubDb } from "@/server/core/db";
import { loadSettings } from "@/server/core/settings";
import { categoryMonthly, categorySales, resolveFilters, salesBreakdown, salesChange, salesExplore, salesKpi, salesMonthly, scopedToPeriod } from "@/server/modules/analytics";

import { contextSearchSchema } from "@/lib/context-search";
import { requireSession } from "./session";

export type InsightFactor = { kind: "lost" | "new" | "grown" | "declined" | "category" | "oneOff"; name: string | null; change: number; count: number | null };

export const getSalesInsight = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .validator(contextSearchSchema)
  .handler(async ({ data }) => {
    const db = await getHubDb(loadSettings().databasePath);
    const f = resolveFilters(db, data);
    const per = salesKpi(db, f).period;
    const month = (d: string | null | undefined) => (d ? d.slice(0, 7) : null);
    const r = salesChange(db, f, { mode: "months", aDan: month(per.dan), aGacha: month(per.gacha), bDan: month(per.prevDan), bGacha: month(per.prevGacha), top: 3 });
    if ("error" in r) return null;
    const byCustomer: InsightFactor[] = [];
    for (const g of ["lost", "new", "grown", "declined"] as const) {
      const x = r.recurringByCustomer[g];
      if (x && x.change) byCustomer.push({ kind: g, name: x.top[0]?.mijoz ?? null, change: x.change, count: x.customers });
    }
    if (r.oneOff.change) byCustomer.push({ kind: "oneOff", name: null, change: r.oneOff.change, count: null });
    const byCategory: InsightFactor[] = r.recurringByCategory.filter((c) => c.change).map((c) => ({ kind: "category" as const, name: c.kategoriya, change: c.change, count: null }));
    const top3 = (list: InsightFactor[]) => [...list].sort((x, y) => Math.abs(y.change) - Math.abs(x.change)).slice(0, 3);
    return { total: { a: r.total.a, b: r.total.b, change: r.total.change, pct: r.total.pct }, byCustomer: top3(byCustomer), byCategory: top3(byCategory) };
  });

export type SalesInsight = Awaited<ReturnType<typeof getSalesInsight>>;

export const SALES_SLICES = ["kategoriya", "mahsulot", "mijoz", "xodim", "guruh", "bolim"] as const;
export const EXPLORE_VIEWS = ["all", "up", "down", "new", "lost"] as const;
export type SalesSlice = (typeof SALES_SLICES)[number];
export type SalesView = (typeof EXPLORE_VIEWS)[number];
const drillText = z.string().trim().min(1).max(200).optional().catch(undefined);

export const salesAnalysisSearchSchema = contextSearchSchema.extend({
  kesim: z.enum(SALES_SLICES).optional().catch(undefined),
  v: z.enum(EXPLORE_VIEWS).optional().catch(undefined),
  kategoriya: drillText,
  xodim: drillText,
  guruh: drillText,
  bolim: drillText,
  mijoz: drillText,
  kod: drillText,
});

const DRILL_KEYS = ["kategoriya", "xodim", "guruh", "bolim", "mijoz", "kod"] as const;
export type SalesDrillKey = (typeof DRILL_KEYS)[number];

export const getSalesAnalysis = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .validator(salesAnalysisSearchSchema)
  .handler(async ({ data }) => {
    const raw = await getHubDb(loadSettings().databasePath);
    const { db, f, open } = scopedToPeriod(raw, resolveFilters(raw, data));
    const slice: SalesSlice = data.kesim ?? "kategoriya";
    const drill = Object.fromEntries(DRILL_KEYS.filter((k) => data[k]).map((k) => [k, data[k]])) as Partial<Record<SalesDrillKey, string>>;
    const { xodim, ...rest } = drill;
    const serverDrill = xodim ? { ...rest, masul: xodim } : rest;
    const serverSlice = slice === "xodim" ? "masul" : slice;
    const k = salesKpi(db, f, serverDrill);
    const ex = salesExplore(db, f, serverSlice, { drill: serverDrill, view: data.v ?? "all" });
    const monthly = salesMonthly(db, f, serverDrill).map((m) => ({ month: String(m.oy).slice(0, 7), sales: m.sales, profit: m.profit, margin: m.margin }));
    const options = (dim: "kategoriya" | "masul" | "guruh" | "bolim") => salesBreakdown(db, f, dim, { limit: 0 }).rows.map((r) => ({ value: r.key, label: r.name ?? r.key }));
    const bolimlar = options("bolim");
    const stock = slice === "kategoriya" ? new Map(categorySales(db, f, {}).categories.map((c) => [c.kategoriya, c.stockValue as number | null])) : null;
    let bridge: { prev: number; price: number; volume: number; appeared: number; disappeared: number; oneOff: number; cur: number } | null = null;
    if (!Object.keys(drill).length && k.period.dan && k.period.prevDan) {
      const m = (d: string | null) => (d ? d.slice(0, 7) : null);
      const r = salesChange(db, f, { mode: "months", aDan: m(k.period.dan), aGacha: m(k.period.gacha), bDan: m(k.period.prevDan), bGacha: m(k.period.prevGacha), top: 0 });
      if (!("error" in r)) {
        const cat = r.recurringByCategory;
        const sum = (key: "price" | "volume" | "appeared" | "disappeared") => cat.reduce((acc, c) => acc + c[key], 0);
        bridge = { prev: r.total.b, price: sum("price"), volume: sum("volume"), appeared: sum("appeared"), disappeared: sum("disappeared"), oneOff: r.oneOff.change, cur: r.total.a };
      }
    }
    let categoryMonths: { months: string[]; series: { name: string; values: number[] }[] } | null = null;
    if (slice === "kategoriya" && !Object.keys(drill).length && !open) {
      const cm = categoryMonthly(db, f);
      const end = k.period.gacha ? k.period.gacha.slice(0, 7) : null;
      const months = [...new Set(cm.monthly.map((r) => String(r.oy).slice(0, 7)))].sort().filter((m) => !end || m <= end);
      const value = new Map(cm.monthly.map((r) => [`${String(r.oy).slice(0, 7)}|${r.kategoriya}`, r.sales]));
      categoryMonths = months.length ? { months, series: cm.series.map((name) => ({ name, values: months.map((m) => value.get(`${m}|${name}`) ?? 0) })) } : null;
    }
    return {
      open: open ? { dan: open.dan, gacha: open.gacha, prevDan: open.prevDan, prevGacha: open.prevGacha } : null,
      bridge,
      categoryMonths,
      slice,
      view: (data.v ?? "all") as SalesView,
      drill,
      labels: (({ masul, ...other }) => (masul ? { ...other, xodim: masul } : other))(k.labels as Record<string, string | undefined>) as Partial<Record<SalesDrillKey, string>>,
      period: { dan: k.period.dan, gacha: k.period.gacha, prevDan: k.period.prevDan, prevGacha: k.period.prevGacha },
      kpi: k.kpi,
      rows: ex.rows,
      counts: ex.counts as Record<SalesView, number>,
      total: ex.total,
      monthly,
      matrix: stock ? ex.rows.filter((r) => r.sales > 0).map((r) => ({ key: r.key, label: r.name, sales: r.sales, margin: r.margin, stock: stock.get(r.key) ?? null })) : null,
      showBolim: bolimlar.length > 1 || slice === "bolim" || Boolean(drill.bolim),
      options: { kategoriya: options("kategoriya"), xodim: options("masul"), guruh: options("guruh"), bolim: bolimlar },
    };
  });

export type SalesAnalysis = Awaited<ReturnType<typeof getSalesAnalysis>>;

export const getSalesRowMonths = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .validator(salesAnalysisSearchSchema.extend({ rowKey: z.string().min(1).max(200), rowSlice: z.enum(SALES_SLICES) }))
  .handler(async ({ data }) => {
    const db = await getHubDb(loadSettings().databasePath);
    const f = resolveFilters(db, data);
    const drill = Object.fromEntries(DRILL_KEYS.filter((k) => data[k]).map((k) => [k, data[k]])) as Record<string, string>;
    const key = data.rowSlice === "mahsulot" ? "kod" : data.rowSlice;
    return salesMonthly(db, f, { ...drill, [key]: data.rowKey })
      .slice(-12)
      .map((m) => ({ month: String(m.oy).slice(0, 7), sales: m.sales, margin: m.margin }));
  });
