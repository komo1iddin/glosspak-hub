import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { getHubDb } from "@/server/core/db";
import { loadSettings } from "@/server/core/settings";
import { productCard, resolveFilters, stockAll, stockHealth } from "@/server/modules/analytics";
import { orderLines } from "@/server/modules/reorder";

import { contextSearchSchema } from "@/lib/context-search";
import { requireSession } from "./session";

export const STOCK_VIEWS = ["outOfStock", "dead", "excess", "negative"] as const;
export type StockView = (typeof STOCK_VIEWS)[number];
export const SUPPLY_STATUSES = ["KECHIKKAN", "HOZIR_BUYURTMA", "REJADA", "YETARLI", "SOTUV_YOQ"] as const;
export type SupplyStatus = (typeof SUPPLY_STATUSES)[number];

export const stockSearchSchema = contextSearchSchema.extend({
  v: z.enum(STOCK_VIEWS).optional().catch(undefined),
  kategoriya: z.string().max(200).optional().catch(undefined),
  sinf: z.enum(["A", "B", "C"]).optional().catch(undefined),
});

export const getStockPage = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .validator(contextSearchSchema)
  .handler(async ({ data }) => {
    const db = await getHubDb(loadSettings().databasePath);
    const f = resolveFilters(db, { org: data.org, tkat: data.tkat, tkod: data.tkod });
    const all = stockAll(db, f);
    const excessMonths = stockHealth(db, f).kpi.excessMonths;
    let orders = new Map<string, { status: SupplyStatus; qty: number; deadline: string | null }>();
    try {
      orders = new Map(orderLines(db).map((l) => [l.code, { status: l.status as SupplyStatus, qty: l.orderQty, deadline: l.orderDeadline }]));
    } catch {
    }
    return {
      asOf: all.asOf,
      months: all.months,
      excessMonths,
      rows: all.rows.map((r) => ({
        code: r.kod, name: r.nomi, category: r.kategoriya, koala: r.eron, abc: r.sinf, lists: r.lists as StockView[],
        stock: r.ostatka, value: r.ostatkaQiymati, monthlyQty: r.oylikRasxod, monthlySales: r.oylikSumma, cover: r.zaxiraOy,
        order: orders.get(r.kod) ?? null,
      })),
    };
  });

export type StockPage = Awaited<ReturnType<typeof getStockPage>>;

export const getStockMonths = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .validator(contextSearchSchema.extend({ code: z.string().min(1).max(100) }))
  .handler(async ({ data }) => {
    const db = await getHubDb(loadSettings().databasePath);
    const c = productCard(db, data.code, resolveFilters(db, { org: data.org }));
    if (!c) return [];
    const qty = new Map(c.monthly.map((m) => [m.oy, m.qty]));
    return c.stock.slice(-6).map((s) => ({ month: String(s.oy).slice(0, 7), stock: s.ostatka, sold: qty.get(s.oy) ?? 0 }));
  });
