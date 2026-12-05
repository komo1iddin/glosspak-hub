import { redirect } from "@tanstack/react-router";
import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { getHubDb } from "@/server/core/db";
import { loadSettings } from "@/server/core/settings";
import { HubError } from "@/server/core/errors";
import { applyAction, createOrder, portalDashboard, getOrder, listOrders, logAudit, MAX_LINES, narrow, NEW_CUSTOMER_MAX, NOTE_MAX, orderOptions, portalDebtors, portalSales, portalStats, portalStock, scopeOf } from "@/server/modules/portal";

import { requirePortalSession } from "./session";

type Ctx = { session: { grants: string[] }; userId: number };

function need(context: Ctx, permission: string): void {
  if (!context.session.grants.includes(permission)) throw redirect({ to: "/portal" });
}

export const getPortalHome = createServerFn({ method: "GET" })
  .middleware([requirePortalSession])
  .handler(async ({ context }) => {
    const db = await getHubDb(loadSettings().databasePath);
    logAudit(db, context.userId, "view:home");
    const scope = scopeOf(db, context.userId);
    const dashboard = scope.length && context.session.grants.includes("portal.sales") ? portalDashboard(db, context.userId, scope) : null;
    return { scope, dashboard };
  });

export const getPortalDebtors = createServerFn({ method: "GET" })
  .middleware([requirePortalSession])
  .handler(async ({ context }) => {
    need(context, "portal.debtors");
    const db = await getHubDb(loadSettings().databasePath);
    logAudit(db, context.userId, "view:debtors");
    const scope = narrow(scopeOf(db, context.userId), null);
    return { scope, ...portalDebtors(db, scope) };
  });

export type PortalDebtorsData = Awaited<ReturnType<typeof getPortalDebtors>>;

export const getPortalStock = createServerFn({ method: "GET" })
  .middleware([requirePortalSession])
  .handler(async ({ context }) => {
    need(context, "portal.stock");
    const db = await getHubDb(loadSettings().databasePath);
    logAudit(db, context.userId, "view:stock");
    const scope = narrow(scopeOf(db, context.userId), null);
    return { scope, ...portalStock(db, scope) };
  });

export type PortalStockData = Awaited<ReturnType<typeof getPortalStock>>;

export const getPortalSales = createServerFn({ method: "GET" })
  .middleware([requirePortalSession])
  .validator(z.object({ dan: z.string().max(7).optional(), gacha: z.string().max(7).optional() }))
  .handler(async ({ context, data }) => {
    need(context, "portal.sales");
    const db = await getHubDb(loadSettings().databasePath);
    logAudit(db, context.userId, "view:sales");
    const scope = narrow(scopeOf(db, context.userId), null);
    return { scope, ...portalSales(db, scope, data) };
  });

export type PortalSalesData = Awaited<ReturnType<typeof getPortalSales>>;

export const getPortalStats = createServerFn({ method: "GET" })
  .middleware([requirePortalSession])
  .validator(z.object({ dan: z.string().max(7).optional(), gacha: z.string().max(7).optional() }))
  .handler(async ({ context, data }) => {
    need(context, "portal.sales");
    const db = await getHubDb(loadSettings().databasePath);
    logAudit(db, context.userId, "view:stats");
    const scope = narrow(scopeOf(db, context.userId), null);
    return { scope, ...portalStats(db, scope, data) };
  });

export type PortalStatsData = Awaited<ReturnType<typeof getPortalStats>>;

const FULFIL = "portal.fulfil";
const ORDERS = "portal.orders";
const viewerOf = (c: Ctx & { userId: number }) => ({ id: c.userId, fulfil: c.session.grants.includes(FULFIL) });
function needOrders(c: Ctx): void {
  if (!c.session.grants.includes(ORDERS) && !c.session.grants.includes(FULFIL)) throw redirect({ to: "/portal" });
}
function failure(e: unknown): { ok: false; code: string } {
  if (e instanceof HubError) return { ok: false, code: e.code };
  throw e;
}

export const getPortalOrders = createServerFn({ method: "GET" })
  .middleware([requirePortalSession])
  .handler(async ({ context }) => {
    needOrders(context);
    const db = await getHubDb(loadSettings().databasePath);
    logAudit(db, context.userId, "view:orders");
    const v = viewerOf(context);
    return { fulfil: v.fulfil, canCreate: context.session.grants.includes(ORDERS), rows: listOrders(db, v) };
  });

export type PortalOrdersData = Awaited<ReturnType<typeof getPortalOrders>>;

export const getPortalOrder = createServerFn({ method: "GET" })
  .middleware([requirePortalSession])
  .validator(z.object({ id: z.coerce.number().int().positive() }))
  .handler(async ({ context, data }) => {
    needOrders(context);
    const db = await getHubDb(loadSettings().databasePath);
    const v = viewerOf(context);
    return { fulfil: v.fulfil, order: getOrder(db, v, data.id) };
  });

export type PortalOrderData = Awaited<ReturnType<typeof getPortalOrder>>;

export const getPortalOrderOptions = createServerFn({ method: "GET" })
  .middleware([requirePortalSession])
  .handler(async ({ context }) => {
    need(context, ORDERS);
    const db = await getHubDb(loadSettings().databasePath);
    const scope = narrow(scopeOf(db, context.userId), null);
    return { scope, ...orderOptions(db, scope) };
  });

export type PortalOrderOptions = Awaited<ReturnType<typeof getPortalOrderOptions>>;

const orderInput = z.object({
  customerKey: z.string().max(36).optional(),
  newCustomer: z.string().max(NEW_CUSTOMER_MAX * 2).optional(),
  note: z.string().max(NOTE_MAX).optional(),
  lines: z.array(z.object({ productKey: z.string().min(1).max(36), qty: z.number().finite() })).min(1).max(MAX_LINES),
});

export const createPortalOrder = createServerFn({ method: "POST" })
  .middleware([requirePortalSession])
  .validator(orderInput)
  .handler(async ({ context, data }) => {
    need(context, ORDERS);
    const db = await getHubDb(loadSettings().databasePath);
    try {
      const scope = narrow(scopeOf(db, context.userId), null);
      return { ok: true as const, id: createOrder(db, context.userId, scope, data) };
    } catch (e) {
      return failure(e);
    }
  });

export const actOnPortalOrder = createServerFn({ method: "POST" })
  .middleware([requirePortalSession])
  .validator(z.object({ id: z.number().int().positive(), action: z.enum(["accept", "enter", "reject", "cancel"]), reason: z.string().max(NOTE_MAX).optional() }))
  .handler(async ({ context, data }) => {
    needOrders(context);
    const db = await getHubDb(loadSettings().databasePath);
    try {
      return { ok: true as const, status: applyAction(db, viewerOf(context), data.id, data.action, data.reason) };
    } catch (e) {
      return failure(e);
    }
  });
