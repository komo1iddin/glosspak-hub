import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { hasPermission } from "@/server/core/auth";
import { getHubDb } from "@/server/core/db";
import { loadSettings } from "@/server/core/settings";
import { employeeCard, employeeList, resolveFilters, salesBreakdownWithDropped, salesKpi, salesMonthly, scopedToPeriod, type OpenMonth, type SellerBasis } from "@/server/modules/analytics";
import { getOverdueByCustomer } from "@/server/modules/finance";

import { contextSearchSchema } from "@/lib/context-search";
import { requireSession } from "./session";

async function overdue(session: Parameters<typeof hasPermission>[0], org?: string[]): Promise<Record<string, number> | null> {
  if (!hasPermission(session, "finance")) return null;
  try {
    return await getOverdueByCustomer({ org });
  } catch {
    return null;
  }
}

export const employeesSearchSchema = contextSearchSchema.extend({ asos: z.literal("xodim").optional().catch(undefined) });
export const openRange = (open: OpenMonth | null) => (open ? { dan: open.dan, gacha: open.gacha, prevDan: open.prevDan, prevGacha: open.prevGacha } : null);
const basisOf = (asos: "xodim" | undefined): SellerBasis => (asos === "xodim" ? "xodim" : "masul");

export const getEmployees = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .validator(employeesSearchSchema)
  .handler(async ({ data, context }) => {
    const raw = await getHubDb(loadSettings().databasePath);
    const { db, f, open } = scopedToPeriod(raw, resolveFilters(raw, data));
    const by = basisOf(data.asos);
    const list = employeeList(db, f, by);
    const k = salesKpi(db, f);
    const debt = await overdue(context.session, data.org);
    const byEmployee = new Map<string, number>();
    if (debt) for (const [customer, employee] of Object.entries(list.egalari)) if (debt[customer]) byEmployee.set(employee, (byEmployee.get(employee) ?? 0) + debt[customer]);
    return {
      basis: by,
      open: openRange(open),
      period: { dan: list.period.dan, gacha: list.period.gacha, prevDan: list.period.prevDan, prevGacha: list.period.prevGacha },
      kpi: k.kpi,
      hasPlan: list.hasPlan,
      finance: debt !== null,
      rows: list.rows.map((r) => ({
        key: r.key, name: r.nomi ?? r.key, sales: r.sotuv ?? 0, share: r.ulush, prev: r.oldingi, change: r.ozgarish, profit: r.foyda, margin: r.marja,
        customers: r.mijozlar, products: r.mahsulotlar, plan: r.reja, achieved: r.bajarildi, overdue: debt ? byEmployee.get(r.key) ?? 0 : null,
      })),
    };
  });

export type EmployeesData = Awaited<ReturnType<typeof getEmployees>>;

const keySchema = employeesSearchSchema.extend({ key: z.string().min(1).max(200) });

export const getEmployeeMonths = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .validator(keySchema)
  .handler(async ({ data }) => {
    const db = await getHubDb(loadSettings().databasePath);
    return salesMonthly(db, resolveFilters(db, data), { [basisOf(data.asos)]: data.key })
      .slice(-6)
      .map((m) => ({ month: String(m.oy).slice(0, 7), sales: m.sales }));
  });

export const getEmployeeCard = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .validator(keySchema)
  .handler(async ({ data, context }) => {
    const raw = await getHubDb(loadSettings().databasePath);
    const { db, f, open } = scopedToPeriod(raw, resolveFilters(raw, data));
    const by = basisOf(data.asos);
    const c = employeeCard(db, data.key, f, by);
    if (!c) return null;
    const debt = await overdue(context.session, data.org);
    const customers = salesBreakdownWithDropped(db, f, "mijoz", { [by]: data.key }).rows;
    return {
      basis: by,
      open: openRange(open),
      key: c.key,
      name: c.nomi,
      period: { dan: c.period.dan, gacha: c.period.gacha, prevDan: c.period.prevDan, prevGacha: c.period.prevGacha },
      kpi: c.kpi,
      finance: debt !== null,
      monthly: c.monthly.map((m) => ({ month: String(m.oy).slice(0, 7), sales: m.sales, margin: m.margin })),
      categories: (c.kategoriyalar ?? []).map((r) => ({ key: r.key, name: r.name ?? r.key, sales: r.sales ?? 0 })),
      products: c.mahsulotlar.map((r) => ({ key: r.key, name: r.name ?? r.key, sales: r.sales ?? 0, share: r.share })),
      customers: customers.map((r) => ({ key: r.key, name: r.name ?? r.key, sales: r.sales ?? 0, share: r.share, prev: r.prevSales, diff: (r.sales ?? 0) - (r.prevSales ?? 0), change: r.delta, profit: r.profit, margin: r.margin, overdue: debt ? debt[r.key] ?? 0 : null })),
    };
  });

export type EmployeeCardData = NonNullable<Awaited<ReturnType<typeof getEmployeeCard>>>;
