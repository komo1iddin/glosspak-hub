import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { getHubDb } from "@/server/core/db";
import { concentration, contributors, monthlySeries, periodChange, type Contribution } from "@/server/core/metrics/insights";
import { catalogue, MetricError, runMetric, shiftMonth, visible } from "@/server/core/metrics/query";
import { monthLastDay } from "@/server/core/metrics/scope";
import type { DimId, MetricQuery } from "@/server/core/metrics/types";
import { load } from "@/server/core/registry";
import { loadSettings } from "@/server/core/settings";
import { rows } from "@/server/core/sql";
import { canSeeMargin } from "@/server/core/auth";
import { resolveFilters, salesBreakdown, salesKpi, salesPeriod } from "@/server/modules/analytics";
import { salesByWeekday } from "@/server/modules/documents";

import { salesAnalysisSearchSchema, type SalesSlice } from "./sales";
import { requireSession } from "./session";

export const SALES_TABS = ["trend", "tarkib", "kim", "qachon"] as const;
export const SALES_KPIS = ["sales", "avg_order", "active_customers"] as const;
export type SalesTab = (typeof SALES_TABS)[number];
export type SalesKpi = (typeof SALES_KPIS)[number];

export const salesPageSearchSchema = salesAnalysisSearchSchema.extend({
  t: z.enum(SALES_TABS).optional().catch(undefined),
  ko: z.enum(SALES_KPIS).optional().catch(undefined),
});

const DIM: Record<SalesSlice, DimId> = { kategoriya: "kategoriya", mahsulot: "mahsulot", mijoz: "mijoz", xodim: "masul", guruh: "guruh", bolim: "bolim" };
const DRILL: Record<"kategoriya" | "xodim" | "guruh" | "bolim" | "mijoz" | "kod", DimId> = { kategoriya: "kategoriya", xodim: "masul", guruh: "guruh", bolim: "bolim", mijoz: "mijoz", kod: "mahsulot" };
const MONTHS = 12;
const HEAT_ROWS = 10;
const PARETO = 30;

function attempt<T>(fn: () => T): T | null {
  try {
    return fn();
  } catch (e) {
    if (e instanceof MetricError) return null;
    throw e;
  }
}

const named = (c: Contribution) => ({ key: c.key, name: c.name ?? c.key, value: c.value, prev: c.prev, change: c.change });

export const getSalesPage = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .validator(salesPageSearchSchema)
  .handler(async ({ data, context }) => {
    const db = await getHubDb(loadSettings().databasePath);
    const f = resolveFilters(db, data);
    const per = salesPeriod(db, f);
    const slice: SalesSlice = data.kesim ?? "kategoriya";
    const tab: SalesTab = data.t ?? "trend";
    const ko: SalesKpi = data.ko ?? "sales";
    const session = context.session;
    const perms = new Set(session.grants);
    const defs = visible(catalogue(await load()), perms, session.scope !== null);
    const scope = { orgs: f.orgs, goods: f.goods ?? null, perms, customersOf: session.scope };
    const r = { db, defs, scope };
    const filter: MetricQuery["filter"] = Object.fromEntries(Object.entries(DRILL).filter(([k]) => data[k as keyof typeof DRILL]).map(([k, d]) => [d, data[k as keyof typeof DRILL]!]));
    const drill = Object.fromEntries(Object.keys(DRILL).filter((k) => data[k as keyof typeof DRILL]).map((k) => [k, data[k as keyof typeof DRILL]!])) as Record<string, string>;
    const labels = salesKpi(db, f, drill.xodim ? { ...drill, masul: drill.xodim, xodim: undefined } : drill).labels as Record<string, string | undefined>;
    const options = (dim: "kategoriya" | "masul" | "guruh" | "bolim") => salesBreakdown(db, f, dim, { limit: 0 }).rows.map((x) => ({ value: x.key, label: x.name ?? x.key }));
    const base = { slice, tab, ko, drill, labels: { ...labels, xodim: labels.masul }, options: { kategoriya: options("kategoriya"), xodim: options("masul"), guruh: options("guruh"), bolim: options("bolim") }, margin: canSeeMargin(session.grants) };
    if (!per.dan || !per.gacha) return { ...base, period: null, kpi: [], trend: null, ranking: [], tarkib: null, kim: null, qachon: null, nega: null, table: [] };

    const window = { from: per.dan, to: per.gacha };
    const compare = f.compare ?? "prev";
    const run = (metric: string, extra: Partial<MetricQuery> = {}) => attempt(() => runMetric(db, defs, scope, { metric, filter, ...window, compare, ...extra }));
    const series = (metric: string, to: string) => attempt(() => monthlySeries(r, { metric, filter, to }, MONTHS)) ?? [];

    const sales = run("sales");
    const kpi = SALES_KPIS.map((id) => ({ id, total: id === "sales" ? (sales?.total ?? null) : (run(id)?.total ?? null), spark: series(id, per.gacha!) }));

    const cur = series(ko, per.gacha);
    const ly = series(ko, shiftMonth(per.gacha, -MONTHS));
    const trend = { metric: ko, points: cur.map((p, i) => ({ month: p.month, value: p.value, lastYear: ly[i]?.value ?? null })) };
    const ranking = (run("sales", { by: DIM[slice], limit: 8, compare: null })?.rows ?? []).map((x) => ({ key: x.key, name: x.name ?? x.key, value: x.value ?? 0, share: x.share }));

    let tarkib = null;
    if (tab === "tarkib") {
      const parts = run("sales", { by: "kategoriya", compare: null })?.rows ?? [];
      const top = parts.slice(0, 4).map((x) => ({ key: x.key, name: x.name ?? x.key, value: x.value ?? 0 }));
      const rest = parts.slice(4).reduce((s, x) => s + (x.value ?? 0), 0);
      const products = (run("sales", { by: "mahsulot", limit: HEAT_ROWS, compare: null })?.rows ?? []).map((x) => ({ key: x.key, name: x.name ?? x.key }));
      const months = Array.from({ length: MONTHS }, (_v, i) => shiftMonth(per.gacha!, i - MONTHS + 1));
      const cells = months.map((m) => new Map((run("sales", { by: "mahsulot", from: m, to: m, compare: null })?.rows ?? []).map((x) => [x.key, x.value ?? 0])));
      tarkib = { parts: rest > 0 ? [...top, { key: "", name: "", value: rest }] : top, months, products: products.map((p) => ({ ...p, values: cells.map((c) => c.get(p.key) ?? 0) })) };
    }

    let kim = null;
    if (tab === "kim") {
      const managers = (run("sales", { by: "masul" })?.rows ?? []).map((x) => ({ key: x.key, name: x.name ?? x.key, value: x.value ?? 0, prev: x.prev }));
      const c = attempt(() => concentration(r, { metric: "sales", filter, ...window, by: "mijoz", share: 0.8 }));
      const all = (run("sales", { by: "mijoz", compare: null })?.rows ?? []).filter((x) => (x.value ?? 0) > 0);
      const sum = all.reduce((s, x) => s + (x.value ?? 0), 0);
      let acc = 0;
      const pareto = all.slice(0, PARETO).map((x) => ((acc += x.value ?? 0), { key: x.key, name: x.name ?? x.key, value: x.value ?? 0, cumulative: sum ? acc / sum : 0 }));
      kim = { managers, pareto, count80: c?.count ?? null, customers: c?.objects ?? all.length };
    }

    let qachon = null;
    if (tab === "qachon") {
      try {
        const own = session.scope !== null ? rows<{ key: string }>(db, "SELECT key FROM customers WHERE manager_key = :m", { m: session.scope || "(none)" }).map((x) => x.key) : null;
        qachon = salesByWeekday(db, { from: `${per.dan}-01`, to: monthLastDay(per.gacha), orgs: f.orgs, customers: own });
      } catch {
        qachon = null;
      }
    }

    const pc = attempt(() => periodChange(r, { metric: "sales", filter, ...window }));
    const byCustomer = attempt(() => contributors(r, { metric: "sales", filter, ...window, by: "mijoz", compare, top: 5 }));
    const byProduct = attempt(() => contributors(r, { metric: "sales", filter, ...window, by: "mahsulot", compare, top: 5 }));
    const nega = pc && byCustomer
      ? {
          change: byCustomer.total.change,
          prevDelta: pc.prev.delta,
          yoyDelta: pc.yoy.delta,
          customers: { up: byCustomer.up.map(named), down: byCustomer.down.map(named) },
          products: byProduct ? { up: byProduct.up.map(named), down: byProduct.down.map(named) } : { up: [], down: [] },
        }
      : null;

    const tableRows = run("sales", { by: DIM[slice] })?.rows ?? [];
    const profit = base.margin ? new Map((run("profit", { by: DIM[slice], compare: null })?.rows ?? []).map((x) => [x.key, x.value])) : null;
    const table = tableRows.map((x) => ({ key: x.key, name: x.name ?? x.key, sales: x.value ?? 0, prev: x.prev, delta: x.delta, share: x.share, profit: profit?.get(x.key) ?? null, margin: profit && x.value ? (profit.get(x.key) ?? 0) / x.value : null }));

    return { ...base, period: { dan: per.dan, gacha: per.gacha, prevDan: per.prevDan, prevGacha: per.prevGacha, compare }, kpi, trend, ranking, tarkib, kim, qachon, nega, table };
  });

export type SalesPage = Awaited<ReturnType<typeof getSalesPage>>;

export const getSalesDocuments = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .validator(z.object({ dan: z.string().regex(/^\d{4}-\d{2}$/), gacha: z.string().regex(/^\d{4}-\d{2}$/), mijoz: z.string().max(64).optional(), kod: z.string().max(64).optional() }))
  .handler(async ({ data, context }) => {
    const db = await getHubDb(loadSettings().databasePath);
    const { listDocuments } = await import("@/server/modules/documents");
    const productKey = data.kod ? (rows<{ key: string }>(db, "SELECT key FROM products WHERE code = :c", { c: data.kod })[0]?.key ?? "-") : undefined;
    if (context.session.scope !== null && data.mijoz) {
      const owner = rows<{ m: string }>(db, "SELECT manager_key AS m FROM customers WHERE key = :k", { k: data.mijoz })[0]?.m ?? "";
      if (owner !== context.session.scope) return [];
    }
    if (context.session.scope !== null && !data.mijoz) return [];
    try {
      return listDocuments(db, { kinds: ["sale", "customer_return"], partnerKey: data.mijoz, productKey, from: `${data.dan}-01`, to: monthLastDay(data.gacha), limit: 100 });
    } catch {
      return [];
    }
  });
