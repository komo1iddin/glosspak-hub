import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { agentsFor } from "@/server/core/agents";
import { hasPermission } from "@/server/core/auth";
import { dmy } from "@/server/core/format";
import { getHubDb } from "@/server/core/db";
import { loadSettings, staleHours } from "@/server/core/settings";
import { freshness, getMeta } from "@/server/core/system";
import { loadSchedule } from "@/server/core/jobs/schedule";
import { employeeList, homeAlerts, resolveFilters, search } from "@/server/modules/analytics";
import { getOverdueReceivables } from "@/server/modules/finance";
import { load } from "@/server/core/registry";
import { currentOrder, lateSplit, statusTotals } from "@/server/modules/reorder";

import { contextSearchSchema } from "@/lib/context-search";
import { requireSession } from "./session";

export const searchHub = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .validator(contextSearchSchema.pick({ org: true }).extend({ q: z.string().trim().min(2).max(100) }))
  .handler(async ({ data, context }) => {
    if (context.session.scope !== null) return { products: [], categories: [], customers: [], employees: [] };
    const db = await getHubDb(loadSettings().databasePath);
    const f = resolveFilters(db, { org: data.org });
    const r = search(db, data.q, f, 6);
    const q = data.q.toLocaleLowerCase();
    const employees = employeeList(db, f, "masul")
      .rows.filter((e) => (e.nomi ?? "").toLocaleLowerCase().includes(q))
      .slice(0, 4)
      .map((e) => ({ key: e.key, name: e.nomi ?? e.key, sales: e.sotuv }));
    return {
      products: r.products.map((p) => ({ code: p.kod, name: p.nomi, category: p.kategoriya, sales: p.summa })),
      categories: r.categories,
      customers: r.customers.map((c) => ({ key: c.key, name: c.nomi, group: c.guruh, sales: c.summa })),
      employees,
    };
  });

export type AlertKind = "syncStale" | "koalaLate" | "koalaLateStale" | "koalaOrderNow" | "koalaOrderReview" | "koalaOrderApprove" | "agentFailed" | "aStockout" | "customerStopped" | "customersDeclining" | "negativeStock" | "overdueDebt";
export type HubAlert = { kind: AlertKind; level: "red" | "amber" | "gray"; params: Record<string, string | number> };

const LEVEL = { red: 0, amber: 1, gray: 2 } as const;

export const getAlerts = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .validator(contextSearchSchema.pick({ org: true, tkat: true, tkod: true }))
  .handler(async ({ data, context }) => {
    if (context.session.scope !== null) return [] as HubAlert[];
    const db = await getHubDb(loadSettings().databasePath);
    const { modules } = await getMeta();
    const out: HubAlert[] = [];
    const fr = freshness(db, staleHours(), new Date(), loadSchedule());
    if (fr.stale || fr.failed) out.push({ kind: "syncStale", level: fr.failed ? "red" : "amber", params: { count: 1, id: fr.last_sync ?? "never", when: fr.last_sync ? `${dmy(fr.last_sync)} ${fr.last_sync.slice(11, 16)}` : "-" } });
    if (modules.includes("reorder")) {
      const totals = new Map(statusTotals(db).map((s) => [s.status, s]));
      const now = totals.get("HOZIR_BUYURTMA");
      const split = lateSplit(db);
      if (split.fresh.products) out.push({ kind: "koalaLate", level: "red", params: { count: split.fresh.products, amount: split.fresh.orderAmount } });
      if (split.stale.products) out.push({ kind: "koalaLateStale", level: "gray", params: { count: split.stale.products, amount: split.stale.orderAmount, days: split.staleDays } });
      if (now?.products) out.push({ kind: "koalaOrderNow", level: "red", params: { count: now.products, amount: now.orderAmount } });
      const order = currentOrder(db, context.session);
      const op = order ? { id: order.id, count: order.lines.length, amount: order.totalAmount } : null;
      if (order && op && order.can.review) out.push({ kind: "koalaOrderReview", level: "amber", params: op });
      if (order && op && order.can.approve) out.push({ kind: "koalaOrderApprove", level: "amber", params: op });
    }
    const failed = agentsFor(db, context.session, await load()).filter((a) => a.runs[0]?.status === "error");
    if (failed.length) out.push({ kind: "agentFailed", level: "amber", params: { count: failed.length, id: failed[0].runs[0].id } });
    if (modules.includes("analytics")) {
      const f = resolveFilters(db, { org: data.org, tkat: data.tkat, tkod: data.tkod });
      for (const a of homeAlerts(db, f)) {
        if (a.code === "a_class_out") out.push({ kind: "aStockout", level: "red", params: { count: a.count, names: (a.items ?? []).slice(0, 5).map((i) => i.nomi).join(", ") } });
        else if (a.code === "customers_lost") out.push({ kind: "customerStopped", level: "amber", params: { count: a.count, amount: a.amount ?? 0 } });
        else if (a.code === "customers_declining") out.push({ kind: "customersDeclining", level: "amber", params: { count: a.count, amount: a.amount ?? 0 } });
        else if (a.code === "negative_stock") out.push({ kind: "negativeStock", level: "gray", params: { count: a.count } });
      }
    }
    if (modules.includes("finance") && hasPermission(context.session, "finance")) {
      try {
        const o = await getOverdueReceivables({ org: data.org });
        if (o.count) out.push({ kind: "overdueDebt", level: "red", params: { count: o.count, amount: o.amount, days: o.overdueDays, names: o.top.slice(0, 5).map((r) => r.nomi ?? "").filter(Boolean).join(", ") } });
      } catch {
      }
    }
    return out.filter((a) => Number(a.params.count) > 0).sort((a, b) => LEVEL[a.level] - LEVEL[b.level]);
  });
