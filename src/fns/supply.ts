import { createServerFn } from "@tanstack/react-start";
import { z } from "zod";

import { hasPermission } from "@/server/core/auth";
import { getHubDb } from "@/server/core/db";
import { translator } from "@/server/core/i18n";
import { loadSettings } from "@/server/core/settings";
import { getCashOutlook, PERMISSION as FINANCE_PERMISSION } from "@/server/modules/finance";
import { currentOrder, isShipmentStage, kpi, latestRun, loadProfile, loadRules, notesText, orderLines, productDetail, productMonths, ruleParams, setStage, statusTotals, supplyOverview, transitSummary } from "@/server/modules/reorder";

import { requireSession } from "./session";

export const getSupplyPage = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .handler(async ({ context }) => {
    const db = await getHubDb(loadSettings().databasePath);
    const t = translator(context.session.locale);
    const rules = loadRules();
    const lines = orderLines(db).map((l) => ({
      code: l.code,
      name: l.name,
      status: l.status,
      stock: l.stock,
      inTransit: l.inTransit,
      transit: l.inTransitDetail.map((p) => ({ stage: p.stage, qty: p.qty, eta: p.eta, note: p.note, source: p.source })),
      arrival: l.arrival,
      maxMonth: l.maxMonth,
      coverDays: l.coverDays,
      orderQty: l.orderQty,
      orderAmount: l.orderAmount,
      stockoutDate: l.stockoutDate,
      orderDeadline: l.orderDeadline,
      packSize: l.packSize,
      note: notesText(t, l.notes),
    }));
    const totals = statusTotals(db);
    const count = (s: string) => totals.find((x) => x.status === s)?.products ?? 0;
    const run = latestRun(db);
    const tr = transitSummary(db, rules.inTransitStaleDays);
    return {
      overview: supplyOverview(db, rules, loadProfile(rules)),
      lines,
      totals,
      kpi: { ...kpi(db), late: count("KECHIKKAN"), now: count("HOZIR_BUYURTMA") },
      run: run ? { asOf: run.asOf, months: run.months } : null,
      rules: ruleParams(rules),
      transit: {
        at: tr.import?.at ?? null,
        file: tr.import?.file ?? null,
        user: tr.import?.user ?? null,
        products: tr.import?.products ?? 0,
        total: tr.import?.total ?? 0,
        ageDays: tr.import?.ageDays ?? null,
        stale: tr.import?.stale ?? false,
        staleDays: tr.staleDays,
        stages: tr.stages,
        csvRows: tr.csvRows,
        orderRows: tr.orderRows,
      },
      canUpload: hasPermission(context.session, "reorder.transit"),
      order: currentOrder(db, context.session),
      cash: hasPermission(context.session, FINANCE_PERMISSION) ? await cashImpact() : null,
    };
  });

export const getSupplyDetail = createServerFn({ method: "GET" })
  .middleware([requireSession])
  .validator(z.string().min(1).max(100))
  .handler(async ({ data }) => {
    const db = await getHubDb(loadSettings().databasePath);
    const d = productDetail(db, data);
    const history = productMonths(db, data, loadProfile());
    return d ? { months: d.months, targetQty: d.targetQty, netNeed: d.netNeed, dailyRate: d.dailyRate, asOf: d.asOf, history } : null;
  });

async function cashImpact() {
  try {
    const o = await getCashOutlook(30);
    return o.monthsAveraged.length ? { cashNow: o.cashNow, projected: o.projectedCash, months: o.monthsAveraged } : null;
  } catch {
    return null;
  }
}

export const moveShipment = createServerFn({ method: "POST" })
  .middleware([requireSession])
  .validator(z.object({ id: z.number().int().positive(), stage: z.string().max(16) }))
  .handler(async ({ data, context }) => {
    if (!hasPermission(context.session, "reorder.transit")) return { ok: false as const, code: "forbidden" };
    if (!isShipmentStage(data.stage)) return { ok: false as const, code: "bad_stage" };
    setStage(await getHubDb(loadSettings().databasePath), data.id, data.stage, context.session.login);
    return { ok: true as const };
  });
