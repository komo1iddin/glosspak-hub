import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { getHubDb } from "@/server/core/db";
import { translator } from "@/server/core/i18n";
import { loadSettings } from "@/server/core/settings";
import { categorySales, productAbc, productCard, productTops, productTrend, resolveFilters, salesKpi } from "@/server/modules/analytics";
import { notesText, STATUSES, type ReorderNote } from "@/server/modules/reorder";

import { contextSearchSchema } from "@/lib/context-search";
import { requireSession } from "./session";

export const PRODUCT_VIEWS = ["all", "abc", "trend", "lowMargin"] as const;
export type ProductView = (typeof PRODUCT_VIEWS)[number];

export const productsSearchSchema = contextSearchSchema.extend({
  kesim: z.enum(["mahsulot", "kategoriya"]).optional().catch(undefined),
  v: z.enum(PRODUCT_VIEWS).optional().catch(undefined),
  kategoriya: z.string().trim().min(1).max(200).optional().catch(undefined),
});

type Abc = "A" | "B" | "C";
type AbcSrc = { kod: string; nomi: string; kategoriya: string; summa: number; foyda: number; marja?: number | null; ostatka?: number; zaxiraOy?: number | null; sinf: Abc; ulush: number; kumulyativ: number };

export type ProductRow = {
  code: string;
  name: string;
  category: string;
  abc: Abc | null;
  sales: number;
  share: number | null;
  cumulative: number | null;
  prev: number | null;
  change: number | null;
  diff: number | null;
  profit: number | null;
  margin: number | null;
  stock: number | null;
  cover: number | null;
};

export const getProductsPage = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .validator(productsSearchSchema)
  .handler(async ({ data }) => {
    const slice = data.kesim ?? "mahsulot";
    const view = slice === "mahsulot" ? (data.v ?? "all") : "all";
    const kategoriya = data.kategoriya ?? null;
    const db = await getHubDb(loadSettings().databasePath);
    const f = resolveFilters(db, data);
    const opts = { kategoriya };
    const abc = productAbc(db, f, opts);
    const trend = productTrend(db, f, opts).trend;
    const tops = productTops(db, f, opts);
    const k = salesKpi(db, f, kategoriya ? { kategoriya } : {});

    const trendBy = new Map(trend.map((r) => [r.kod, r]));
    const abcRows = abc.abc as AbcSrc[];
    const fromAbc = (r: AbcSrc): ProductRow => {
      const tr = trendBy.get(r.kod);
      return {
        code: r.kod, name: r.nomi, category: r.kategoriya, abc: r.sinf, sales: r.summa, share: r.ulush, cumulative: r.kumulyativ,
        prev: tr ? tr.birinchi : null, change: tr ? tr.ozgarish : null, diff: tr ? tr.farq : null,
        profit: r.foyda, margin: r.marja ?? (r.summa ? r.foyda / r.summa : null), stock: r.ostatka ?? null, cover: r.zaxiraOy ?? null,
      };
    };
    const abcBy = new Map(abcRows.map((r) => [r.kod, r]));
    const all: ProductRow[] = [
      ...abcRows.map(fromAbc),
      ...trend.filter((r) => !abcBy.has(r.kod)).map<ProductRow>((r) => ({
        code: r.kod, name: r.nomi, category: r.kategoriya, abc: null, sales: r.oxirgi, share: null, cumulative: null,
        prev: r.birinchi, change: r.ozgarish, diff: r.farq, profit: null, margin: null, stock: null, cover: null,
      })),
    ];
    const allBy = new Map(all.map((r) => [r.code, r]));
    const rowsFor: Record<ProductView, () => ProductRow[]> = {
      all: () => all,
      abc: () => abcRows.map(fromAbc),
      trend: () => trend.map((r) => allBy.get(r.kod)!).filter(Boolean),
      lowMargin: () => (tops.lowMargin as { kod: string }[]).map((r) => allBy.get(r.kod)!).filter(Boolean),
    };
    const falling = trend.filter((r) => r.farq < 0);
    const cats = slice === "kategoriya" ? categorySales(db, f, opts).categories : [];
    return {
      slice,
      view,
      kategoriya,
      period: { dan: k.period.dan, gacha: k.period.gacha, prevDan: k.period.prevDan, prevGacha: k.period.prevGacha },
      kpi: k.kpi ? { sales: k.kpi.sales, profit: k.kpi.profit, margin: k.kpi.margin, products: k.kpi.products } : null,
      counts: { all: all.length, abc: abcRows.length, trend: trend.length, lowMargin: tops.lowMargin.length } as Record<ProductView, number>,
      abcSummary: abc.abcSummary as { sinf: Abc; products: number; sales: number; share: number; margin: number | null }[],
      falling: { count: falling.length, amount: -falling.reduce((s, r) => s + r.farq, 0) },
      losing: abcRows.filter((r) => (r.marja ?? (r.summa ? r.foyda / r.summa : 0)) < 0).length,
      products: slice === "mahsulot" ? rowsFor[view]() : [],
      categories: cats.map((c) => ({
        name: c.kategoriya, products: c.products, sold: c.sold, sales: c.sales, share: c.share, prev: c.prevSales, change: c.delta,
        profit: c.profit, margin: c.margin, stockValue: c.stockValue, cover: c.stockMonths,
      })),
    };
  });

export type ProductsPage = Awaited<ReturnType<typeof getProductsPage>>;

export const getProductMonths = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .validator(contextSearchSchema.extend({ code: z.string().min(1).max(100) }))
  .handler(async ({ data }) => {
    const db = await getHubDb(loadSettings().databasePath);
    const c = productCard(db, data.code, resolveFilters(db, { org: data.org, dan: data.dan, gacha: data.gacha, sol: data.sol }));
    return (c?.monthly ?? []).slice(-6).map((m) => ({ month: String(m.oy).slice(0, 7), sales: m.sales }));
  });

export const getProductCard = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .validator(contextSearchSchema.extend({ code: z.string().min(1).max(100) }))
  .handler(async ({ data, context }) => {
    const db = await getHubDb(loadSettings().databasePath);
    const c = productCard(db, data.code, resolveFilters(db, { org: data.org, dan: data.dan, gacha: data.gacha, sol: data.sol }));
    if (!c) return null;
    const qtyBy = new Map(c.monthly.map((m) => [m.oy, m.qty]));
    const r = c.reorder as Record<string, unknown> | null;
    let note = "";
    if (r?.izoh) {
      try {
        note = notesText(translator(context.session.locale), JSON.parse(String(r.izoh)) as ReorderNote[]);
      } catch {
        note = "";
      }
    }
    return {
      code: c.info.kod,
      name: c.info.nomi,
      category: c.info.kategoriya,
      koala: Boolean(c.info.eron),
      abc: c.info.abc as Abc | null,
      period: { dan: c.period.dan, gacha: c.period.gacha, prevDan: c.period.prevDan, prevGacha: c.period.prevGacha },
      kpi: c.kpi ? { sales: c.kpi.sales, profit: c.kpi.profit, margin: c.kpi.margin, customers: c.kpi.customers } : null,
      monthly: c.monthly.map((m) => ({ month: String(m.oy).slice(0, 7), sales: m.sales, profit: m.profit, qty: m.qty, margin: m.margin })),
      stock: {
        now: c.info.ostatka,
        value: c.info.ostatkaQiymati,
        cover: c.info.zaxiraOy,
        unitCost: c.info.birlikTannarx,
        history: c.stock.map((s) => ({ month: String(s.oy).slice(0, 7), stock: s.ostatka, qty: qtyBy.get(s.oy) ?? 0 })),
      },
      customers: c.customers.map((x) => ({ key: x.key, name: x.name ?? x.key, sales: x.sales ?? 0, share: x.share, prev: x.prevSales, change: x.delta, margin: x.margin })),
      employees: c.employees.map((x) => ({ key: x.key, name: x.name ?? x.key, sales: x.sales ?? 0, share: x.share, change: x.delta })),
      reorder: r
        ? {
            status: STATUSES[Number(r.holatTartib) - 1] ?? "REJADA",
            orderQty: Number(r.buyurtma ?? 0),
            orderAmount: r.buyurtmaSumma === null || r.buyurtmaSumma === undefined ? null : Number(r.buyurtmaSumma),
            cover: r.zaxiraKun === null || r.zaxiraKun === undefined ? null : Number(r.zaxiraKun),
            stockout: (r.tugashSanasi as string | null) ?? null,
            deadline: (r.buyurtmaMuddati as string | null) ?? null,
            note,
          }
        : null,
    };
  });

export type ProductCardData = NonNullable<Awaited<ReturnType<typeof getProductCard>>>;
