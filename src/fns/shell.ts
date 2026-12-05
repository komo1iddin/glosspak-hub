import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { getHubDb } from "@/server/core/db";
import { loadSettings } from "@/server/core/settings";
import { getMeta } from "@/server/core/system";
import { categorySales, goodsOfCategory, openMonth, resolveFilters, salesMonthly, salesPeriod } from "@/server/modules/analytics";

import { contextSearchSchema } from "@/lib/context-search";
import { requireSession } from "./session";

export const getShellData = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .validator(contextSearchSchema)
  .handler(async ({ data }) => {
    const meta = await getMeta();
    const db = await getHubDb(loadSettings().databasePath);
    const f = resolveFilters(db, data);
    const p = salesPeriod(db, f);
    const m = (s: string | null) => (s ? s.slice(0, 7) : null);
    return {
      modules: meta.modules,
      organizations: meta.organizations,
      freshness: meta.freshness,
      check: meta.check,
      period: { dan: m(p.dan), gacha: m(p.gacha), prevDan: m(p.prevDan), prevGacha: m(p.prevGacha) },
      months: p.available.map((x) => x.slice(0, 7)),
      openMonth: openMonth(db),
      yoyHasData: data.sol === "yil" && p.prevDan && p.prevGacha
        ? salesMonthly(db, f).some((r) => {
            const m = String(r.oy).slice(0, 7);
            return m >= p.prevDan!.slice(0, 7) && m <= p.prevGacha!.slice(0, 7) && r.sales > 0;
          })
        : null,
    };
  });

export const getGoodsOptions = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .validator(contextSearchSchema.extend({ kategoriya: z.string().max(200).optional() }))
  .handler(async ({ data }) => {
    const db = await getHubDb(loadSettings().databasePath);
    const f = resolveFilters(db, { org: data.org, dan: data.dan, gacha: data.gacha });
    const categories = categorySales(db, f).categories.map((c) => ({ name: c.kategoriya, sales: c.sales }));
    const products = data.kategoriya ? goodsOfCategory(db, data.kategoriya).map((g) => ({ code: g.kod, name: g.nomi, sales: g.summa })) : [];
    return { categories, products };
  });
