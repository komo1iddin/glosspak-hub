import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { hasPermission } from "@/server/core/auth";
import { today as localToday } from "@/server/core/dates";
import { getHubDb } from "@/server/core/db";
import { loadSettings } from "@/server/core/settings";
import { thisMonth, planEmployees, planLog, planOrgFacts, planPage, resolveFilters } from "@/server/modules/analytics";

import { contextSearchSchema } from "@/lib/context-search";
import { requireSession } from "./session";

export const PLAN_STATUSES = ["bajarildi", "bajarilmadi", "joriy", "kelasi", "rejasiz"] as const;
export type PlanStatus = (typeof PLAN_STATUSES)[number];

export const planSearchSchema = contextSearchSchema.extend({
  yil: z.coerce.number().int().min(2000).max(2100).optional().catch(undefined),
  holat: z.enum(PLAN_STATUSES).optional().catch(undefined),
  edit: z.literal("1").optional().catch(undefined),
});

export const getPlanPage = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .validator(planSearchSchema)
  .handler(async ({ data, context }) => {
    const db = await getHubDb(loadSettings().databasePath);
    const f = resolveFilters(db, { org: data.org });
    const canEdit = hasPermission(context.session, "analytics.plan");
    const page = planPage(db, f, { canEdit, year: data.yil ?? null });
    const now = thisMonth(db, f);
    const log = planLog(db, f, page.yil);
    return {
      today: localToday() as string,
      year: page.yil,
      canEdit,
      rows: page.rows.map((r) => ({ month: r.oy, plan: r.reja, fact: r.fakt, diff: r.farq, achieved: r.bajarildi, status: r.holat as PlanStatus, forecast: r.prognoz, forecastToPlan: r.prognozBajarish })),
      total: page.jami,
      orgs: page.orgs,
      cells: page.cells,
      employeePlans: canEdit ? planEmployees(db, { year: page.yil }) : null,
      orgFacts: planOrgFacts(db, f, { year: page.yil }),
      scope: f.orgs ? [...f.orgs] : null,
      stamps: log.cells,
      last: log.last,
      current: now.reja
        ? { plan: now.reja.reja, achieved: now.reja.bajarildi, expected: now.reja.kutilgan, perDay: now.reja.kerakKunlik, forecastToPlan: now.reja.prognozBajarish, days: now.kunlar, totalDays: now.jamiKunlar, avg: now.kunlikOrtacha, sales: now.sotuv }
        : null,
    };
  });

export type PlanData = Awaited<ReturnType<typeof getPlanPage>>;
