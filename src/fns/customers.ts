import { createServerFn } from "@tanstack/react-start";

import { getHubDb } from "@/server/core/db";
import { loadSettings } from "@/server/core/settings";
import { customerFlow, customerList, customerRetention, customerStatuses, resolveFilters } from "@/server/modules/analytics";

import { contextSearchSchema } from "@/lib/context-search";
import { requireSession } from "./session";

export const CUSTOMER_STATUSES = ["YANGI", "OSMOQDA", "FAOL", "PASAYMOQDA", "YOQOLGAN", "BIR_MARTALIK"] as const;
export type CustomerStatus = (typeof CUSTOMER_STATUSES)[number];

const noPeriod = (d: { org?: string[]; tkat?: string; tkod?: string }) => ({ org: d.org, tkat: d.tkat, tkod: d.tkod });

export const getCustomersOverview = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .validator(contextSearchSchema)
  .handler(async ({ data }) => {
    const db = await getHubDb(loadSettings().databasePath);
    const f = resolveFilters(db, noPeriod(data));
    const st = customerStatuses(db, f);
    const ret = customerRetention(db, f);
    const flow = customerFlow(db, f);
    const all = customerList(db, f).rows;
    const risk = (status: "PASAYMOQDA" | "YOQOLGAN") => {
      const rows = all.filter((r) => r.status === status && r.prev3 > r.last3).sort((a, b) => b.prev3 - b.last3 - (a.prev3 - a.last3));
      return { total: rows.reduce((n, r) => n + (r.prev3 - r.last3), 0), items: rows.slice(0, 10).map((r) => ({ key: r.key, name: r.nomi ?? r.key, lost: r.prev3 - r.last3, trend: r.trend })) };
    };
    return {
      lastMonth: st.lastMonth,
      rules: st.rules,
      summary: st.summary.map((s) => ({ status: s.status as CustomerStatus, customers: s.customers, sales: s.sales, last3: s.last3, prev3: s.prev3 })),
      cohorts: ret.cohorts.map((c) => ({ cohort: c.cohort, size: c.size, censored: c.censored, cells: c.cells.map((x) => ({ k: x.k, customers: x.customers, pct: x.pct })) })),
      average: ret.cohortAverage.map((a) => ({ k: a.k, pct: a.pct, cohorts: a.cohorts })),
      flow: flow.map((r) => ({ month: r.oy, added: r.yangi, returned: r.qaytgan })),
      risk: { declining: risk("PASAYMOQDA"), lost: risk("YOQOLGAN") },
    };
  });

export type CustomersOverview = Awaited<ReturnType<typeof getCustomersOverview>>;
