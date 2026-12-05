import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { getHubDb } from "@/server/core/db";
import { loadSettings } from "@/server/core/settings";
import { categoryCard, categoryProducts, resolveFilters, salesExplore } from "@/server/modules/analytics";

import { contextSearchSchema } from "@/lib/context-search";
import { requireSession } from "./session";

export const getCategoryCard = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .validator(contextSearchSchema.extend({ name: z.string().min(1).max(200) }))
  .handler(async ({ data }) => {
    const db = await getHubDb(loadSettings().databasePath);
    const f = resolveFilters(db, { org: data.org, dan: data.dan, gacha: data.gacha, sol: data.sol });
    const c = categoryCard(db, data.name, f);
    if (!c) return null;
    const products = categoryProducts(db, f, data.name) ?? [];
    const drill = { kategoriya: data.name };
    const cut = (dim: "mijoz" | "xodim") =>
      salesExplore(db, f, dim, { drill }).rows.map((r) => ({ key: r.key, name: r.name, sales: r.sales, share: r.share, prev: r.prevSales, change: r.delta, margin: r.margin, products: r.products, customers: r.customers }));
    return {
      name: c.name,
      period: { dan: c.period.dan, gacha: c.period.gacha, prevDan: c.period.prevDan, prevGacha: c.period.prevGacha },
      kpi: c.kpi ? { sales: c.kpi.sales, profit: c.kpi.profit, margin: c.kpi.margin, customers: c.kpi.customers } : null,
      monthly: c.monthly.map((m) => ({ month: String(m.oy).slice(0, 7), sales: m.sales, margin: m.margin })),
      share: c.share,
      stockValue: c.stockValue,
      products: products.map((p) => ({
        code: p.kod, name: p.nomi, abc: p.sinf, sales: p.sales, prev: p.prevSales, change: p.delta,
        sales3: p.summa, profit3: p.foyda, margin3: p.marja, stock: p.ostatka, cover: p.zaxiraOy, stockValue: p.ostatkaQiymati,
      })),
      customers: cut("mijoz"),
      employees: cut("xodim"),
    };
  });

export type CategoryCardData = NonNullable<Awaited<ReturnType<typeof getCategoryCard>>>;
