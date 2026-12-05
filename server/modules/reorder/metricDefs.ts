import "server-only";

import { addDays, today } from "@/server/core/dates";
import { monthLastDay } from "@/server/core/metrics/scope";
import type { MetricContext, MetricDef, MetricPart } from "@/server/core/metrics/types";

import { loadProfile, loadRules } from "./config";
import { dailyDemand } from "./demand";
import { dailyHistory } from "./history";

function demandPart(ctx: MetricContext): MetricPart {
    const rules = loadRules();
    const profile = loadProfile(rules);
    const yesterday = addDays(today(), -1);
    const end = monthLastDay(ctx.to) < yesterday ? monthLastDay(ctx.to) : yesterday;
    const h = dailyHistory(ctx.db, rules, profile, end);
    const code = ctx.filter.mahsulot;
    const list = h.products
        .filter((p) => !code || p.code === code)
        .map((p) => ({ key: p.code, name: p.name, value: dailyDemand(p.series, h.dates.length, profile, { seasonal: p.seasonal }).rate }));
    const total = list.reduce((a, r) => a + r.value, 0);
    return ctx.by === "mahsulot" ? { total, rows: list.filter((r) => r.value > 0) } : { total };
}

export function metricDefs(): MetricDef[] {
    return [
        {
            id: "daily_demand",
            unit: "qty",
            definition:
                "Units per day the reorder (Koala) products sell, at the end of the window: average of the last 3 months (supplier profile) over days the product was in stock, a lone large order counted as a usual day, times the growth coefficient from the trend (1.0 to 1.2). Source: 1C sale and return documents.",
            dims: ["mahsulot"],
            additive: true,
            pointInTime: true,
            compute: demandPart,
        },
    ];
}
