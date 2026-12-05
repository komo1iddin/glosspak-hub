import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { findUser } from "@/server/core/auth";
import { addDays, today } from "@/server/core/dates";
import { getHubDb, type Db } from "@/server/core/db";
import { HubError } from "@/server/core/errors";
import { periodChange } from "@/server/core/metrics/insights";
import { catalogue, MetricError, runMetric, shiftMonth, visible } from "@/server/core/metrics/query";
import type { MetricScope } from "@/server/core/metrics/types";
import { lastClosedMonth } from "@/server/core/metrics/tool";
import { load } from "@/server/core/registry";
import { loadSettings } from "@/server/core/settings";
import { rows, type Params } from "@/server/core/sql";
import { resolveFilters } from "@/server/modules/analytics";
import { addCustomerNote, customerNotes, removeCustomerNote } from "@/server/modules/base";

import { contextSearchSchema } from "@/lib/context-search";
import { requireSession } from "./session";

const MONTHS = 12;
const DAYS = 90;
export const SEGMENTS = ["aktiv", "uxlagan", "qarzdor", "yangi", "hammasi"] as const;
export type Segment = (typeof SEGMENTS)[number];

function attempt<T>(fn: () => T): T | null {
  try {
    return fn();
  } catch (e) {
    if (e instanceof MetricError) return null;
    throw e;
  }
}

type Session = { grants: string[]; scope: string | null; login: string };

async function setup(data: { org?: string[]; tkat?: string; tkod?: string }, session: Session) {
  const db = await getHubDb(loadSettings().databasePath);
  const f = resolveFilters(db, { org: data.org, tkat: data.tkat, tkod: data.tkod });
  const perms = new Set(session.grants);
  const defs = visible(catalogue(await load()), perms, session.scope !== null);
  const scope: MetricScope = { orgs: f.orgs, goods: f.goods ?? null, perms, customersOf: session.scope };
  const to = lastClosedMonth();
  return { db, f, defs, scope, to, from: shiftMonth(to, -(MONTHS - 1)) };
}

function saleDates(db: Db, customers: string[] | null, orgs: string[] | null): Map<string, string[]> {
  const p: Params = { since: addDays(today(), -400) };
  let cond = "";
  if (customers) (cond += " AND partner_key IN :c"), (p.c = customers);
  if (orgs) (cond += " AND org_key IN :o"), (p.o = orgs);
  const out = new Map<string, string[]>();
  try {
    for (const r of rows<{ k: string; d: string }>(db, `SELECT partner_key AS k, substr(date, 1, 10) AS d FROM documents_headers WHERE kind = 'sale' AND posted = 1 AND deleted = 0 AND substr(date, 1, 10) >= :since${cond} ORDER BY d`, p)) {
      const list = out.get(r.k) ?? [];
      if (list.at(-1) !== r.d) list.push(r.d);
      out.set(r.k, list);
    }
  } catch {
  }
  return out;
}

const daysBetween = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 86_400_000);

export const customerListSchema = contextSearchSchema.extend({ seg: z.enum(SEGMENTS).optional().catch(undefined) });

export const getCustomerSegments = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .validator(customerListSchema)
  .handler(async ({ data, context }) => {
    const { db, f, defs, scope, to, from } = await setup(data, context.session);
    const own = context.session.scope;
    const base = rows<{ key: string; name: string; group: string; managerKey: string; manager: string | null }>(
      db,
      `SELECT c.key, c.name, c.group_name AS "group", c.manager_key AS managerKey, e.name AS manager FROM customers c LEFT JOIN employees e ON e.key = c.manager_key${own !== null ? " WHERE c.manager_key = :m" : ""}`,
      { m: own || "(none)" },
    );
    const months = Array.from({ length: MONTHS }, (_v, i) => shiftMonth(from, i));
    const series = new Map<string, number[]>();
    months.forEach((m, i) => {
      for (const r of attempt(() => runMetric(db, defs, scope, { metric: "sales", from: m, to: m, by: "mijoz" }))?.rows ?? []) {
        const v = series.get(r.key) ?? new Array<number>(MONTHS).fill(0);
        v[i] = r.value ?? 0;
        series.set(r.key, v);
      }
    });
    const first = new Map(rows<{ k: string; m: string }>(db, "SELECT customer_key AS k, MIN(month) AS m FROM sales_facts GROUP BY customer_key").map((r) => [r.k, r.m.slice(0, 7)]));
    const lastMonth = new Map(rows<{ k: string; m: string }>(db, "SELECT customer_key AS k, MAX(month) AS m FROM sales_facts GROUP BY customer_key").map((r) => [r.k, r.m.slice(0, 7)]));
    const dates = saleDates(db, own !== null ? base.map((b) => b.key) : null, f.orgs);
    const now = today();
    const cutoff = addDays(now, -(DAYS - 1));
    const debtOf = (metric: string) => new Map((attempt(() => runMetric(db, defs, scope, { metric, from: now.slice(0, 7), to: now.slice(0, 7), by: "mijoz" }))?.rows ?? []).map((r) => [r.key, r.value ?? 0]));
    const debt = defs.some((d) => d.id === "receivables") ? debtOf("receivables") : null;
    const overdue = debt ? debtOf("overdue_receivables") : null;

    const list = base
      .map((b) => {
        const spark = series.get(b.key) ?? new Array<number>(MONTHS).fill(0);
        const lastSale = dates.get(b.key)?.at(-1) ?? (lastMonth.get(b.key) ? `${lastMonth.get(b.key)}-01` : null);
        const firstMonth = first.get(b.key) ?? null;
        return {
          ...b,
          spark,
          sales: spark.reduce((s, v) => s + v, 0),
          lastSale,
          firstMonth,
          debt: debt ? (debt.get(b.key) ?? 0) : null,
          overdue: overdue ? (overdue.get(b.key) ?? 0) : null,
        };
      })
      .filter((r) => r.firstMonth !== null || (r.debt ?? 0) > 0);
    const isActive = (r: (typeof list)[number]) => r.lastSale !== null && r.lastSale >= cutoff;
    const of: Record<Segment, (r: (typeof list)[number]) => boolean> = {
      aktiv: isActive,
      uxlagan: (r) => r.firstMonth !== null && !isActive(r),
      qarzdor: (r) => (r.overdue ?? 0) > 0,
      yangi: (r) => r.firstMonth !== null && r.firstMonth >= cutoff.slice(0, 7),
      hammasi: () => true,
    };
    const seg: Segment = data.seg ?? "aktiv";
    const counts = Object.fromEntries(SEGMENTS.map((s) => [s, list.filter(of[s]).length])) as Record<Segment, number>;
    return {
      seg,
      months,
      counts,
      debts: debt !== null,
      rows: list.filter(of[seg]).sort((a, b) => b.sales - a.sales || a.name.localeCompare(b.name)),
    };
  });

export type CustomerSegments = Awaited<ReturnType<typeof getCustomerSegments>>;

export function customerOf(db: Db, key: string, own: string | null) {
  const c = rows<{ key: string; code: string; name: string; group: string; managerKey: string; manager: string | null }>(
    db,
    `SELECT c.key, c.code, c.name, c.group_name AS "group", c.manager_key AS managerKey, e.name AS manager FROM customers c LEFT JOIN employees e ON e.key = c.manager_key WHERE c.key = :k`,
    { k: key },
  )[0];
  if (!c) return null;
  if (own !== null && c.managerKey !== own) return null;
  return c;
}

export const getCustomerPage = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .validator(contextSearchSchema.extend({ key: z.string().min(1).max(64) }))
  .handler(async ({ data, context }) => {
    const { db, f, defs, scope, to, from } = await setup(data, context.session);
    const c = customerOf(db, data.key, context.session.scope);
    if (!c) return null;
    const filter = { mijoz: c.key };
    const run = (metric: string, extra: Record<string, unknown> = {}) => attempt(() => runMetric(db, defs, scope, { metric, filter, from, to, ...extra }));
    const sales = run("sales", { compare: "prev" });
    const months = Array.from({ length: MONTHS }, (_v, i) => shiftMonth(from, i));
    const monthly = months.map((m) => ({ month: m, value: run("sales", { from: m, to: m })?.total.value ?? 0, lastYear: run("sales", { from: shiftMonth(m, -12), to: shiftMonth(m, -12) })?.total.value ?? 0 }));
    const products = (run("sales", { by: "mahsulot", limit: 10 })?.rows ?? []).map((p) => ({ key: p.key, name: p.name ?? p.key, values: months.map(() => 0) }));
    months.forEach((m, i) => {
      const byKey = new Map((run("sales", { from: m, to: m, by: "mahsulot" })?.rows ?? []).map((r) => [r.key, r.value ?? 0]));
      for (const p of products) p.values[i] = byKey.get(p.key) ?? 0;
    });
    const stopped = products.filter((p) => p.values.slice(0, MONTHS - 3).some((v) => v > 0) && p.values.slice(MONTHS - 3).every((v) => v <= 0)).slice(0, 3).map((p) => p.name);
    const dates = saleDates(db, [c.key], f.orgs).get(c.key) ?? [];
    const recent = dates.filter((d) => d >= `${from}-01`);
    const gaps = recent.slice(1).map((d, i) => daysBetween(recent[i], d));
    const now = today();
    const debt = defs.some((d) => d.id === "receivables") ? { debt: run("receivables", { from: now.slice(0, 7), to: now.slice(0, 7) })?.total.value ?? 0, overdue: run("overdue_receivables", { from: now.slice(0, 7), to: now.slice(0, 7) })?.total.value ?? 0 } : null;
    const q3 = attempt(() => periodChange({ db, defs, scope }, { metric: "sales", filter, from: shiftMonth(to, -2), to }));
    return {
      customer: c,
      window: { from, to },
      kpi: {
        sales: sales?.total ?? null,
        lastOrder: dates.at(-1) ?? null,
        lastOrderDays: dates.length ? daysBetween(dates.at(-1)!, now) : null,
        interval: gaps.length ? Math.round(gaps.reduce((s, g) => s + g, 0) / gaps.length) : null,
        orders: recent.length,
        debt,
      },
      monthly,
      heatmap: { months, products },
      summary: { last3: q3?.value ?? null, prev3Delta: q3?.prev.delta ?? null, yoyDelta: q3?.yoy.delta ?? null, stopped },
      finance: debt !== null,
    };
  });

export type CustomerPage = NonNullable<Awaited<ReturnType<typeof getCustomerPage>>>;

export const getCustomerDocs = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .validator(z.object({ key: z.string().min(1).max(64), kind: z.enum(["orders", "payments"]) }))
  .handler(async ({ data, context }) => {
    const db = await getHubDb(loadSettings().databasePath);
    if (!customerOf(db, data.key, context.session.scope)) return [];
    const g = new Set(context.session.grants);
    if (data.kind === "payments" && context.session.scope === null && !g.has("finance") && !g.has("finance.receivables")) return [];
    const { listDocuments } = await import("@/server/modules/documents");
    try {
      return listDocuments(db, { kinds: data.kind === "orders" ? ["sale", "customer_return"] : ["customer_payment"], partnerKey: data.key, from: addDays(today(), -365), limit: 200 });
    } catch {
      return [];
    }
  });

export const getCustomerNotes = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .validator(z.object({ key: z.string().min(1).max(64) }))
  .handler(async ({ data, context }) => {
    const db = await getHubDb(loadSettings().databasePath);
    if (!customerOf(db, data.key, context.session.scope)) return [];
    return customerNotes(db, data.key, findUser(db, context.session.login)?.id ?? 0);
  });

export const saveCustomerNote = createServerFn({ method: "POST" })
  .middleware([requireSession])
  .validator(z.object({ key: z.string().min(1).max(64), text: z.string().max(4000).optional(), remove: z.number().int().positive().optional() }))
  .handler(async ({ data, context }) => {
    const db = await getHubDb(loadSettings().databasePath);
    if (!customerOf(db, data.key, context.session.scope)) return { ok: false as const, code: "not_found" };
    const me = findUser(db, context.session.login)?.id ?? 0;
    try {
      if (data.remove) removeCustomerNote(db, data.remove, me, context.session.grants.includes("users.admin"));
      else addCustomerNote(db, data.key, me, data.text ?? "");
      return { ok: true as const };
    } catch (e) {
      if (e instanceof HubError) return { ok: false as const, code: e.code };
      throw e;
    }
  });
