import "server-only";

import { addDays, monthStart, today } from "@/server/core/dates";
import type { AgentTool, ToolContext } from "@/server/core/registry/types";

import { anomalies, concentration, contributors, periodChange, trendChange } from "./insights";
import { MetricError, runMetric, visible } from "./query";
import type { DimId, MetricDef, MetricQuery } from "./types";

const DIMS: DimId[] = ["org", "kategoriya", "mahsulot", "mijoz", "guruh", "xodim", "masul", "bolim"];

export const DIM_NOTES: Record<DimId, string> = {
    org: "1C organisation key",
    kategoriya: "product category name",
    mahsulot: "product code",
    mijoz: "customer key",
    guruh: "customer group name (1C folder)",
    xodim: "employee responsible on the sale document",
    masul: "employee responsible for the customer (1C customer card)",
    bolim: "department key",
};

const nullable = (schema: Record<string, unknown>) => ({ anyOf: [schema, { type: "null" }] });
const MONTH = nullable({ type: "string", description: "YYYY-MM" });

export function lastClosedMonth(asOf = today()): string {
    return addDays(monthStart(asOf), -1).slice(0, 7);
}

function catalogueTool(defs: readonly MetricDef[]): AgentTool {
    return {
        kind: "tool",
        name: "metric_catalog",
        description:
            "The company's metric catalogue: every metric with its one definition, unit and the dimensions it can be broken " +
            "down and filtered by. Call it first for any figure question, then metric_query. A figure that is not in the " +
            "catalogue cannot be computed: say so and name who can define it (the Hub administrator).",
        parameters: { type: "object", properties: {}, required: [], additionalProperties: false },
        run: (ctx: ToolContext) => ({
            metrics: visible(defs, ctx.perms, ctx.scope != null).map((d) => ({ id: d.id, unit: d.unit, definition: d.definition, dims: d.dims, point_in_time: !!d.pointInTime })),
            dimensions: DIM_NOTES,
            periods: "months YYYY-MM; a point-in-time metric is read at the end of `to`",
        }),
    };
}

function queryTool(defs: readonly MetricDef[]): AgentTool {
    return {
        kind: "tool",
        name: "metric_query",
        description:
            "One metric from the catalogue for a window of months, optionally broken down by one dimension, filtered by " +
            "dimension keys and compared with the window before (prev) or a year earlier (yoy). Returns the total with its " +
            "comparison and, with `by`, rows biggest first (value, previous value, change, share of the total for additive " +
            "metrics). from/to null = the last closed month. Units: sum in so'm, ratio 0.25 = 25%, days. An error " +
            "`cannot_compute` means the catalogue cannot answer it: say so, do not estimate.",
        parameters: {
            type: "object",
            properties: {
                metric: { type: "string" },
                by: nullable({ type: "string", enum: DIMS }),
                filter: nullable({
                    type: "object",
                    properties: Object.fromEntries(DIMS.map((d) => [d, nullable({ type: "string" })])),
                    required: DIMS,
                    additionalProperties: false,
                }),
                from: MONTH,
                to: MONTH,
                compare: nullable({ type: "string", enum: ["prev", "yoy"] }),
                limit: nullable({ type: "integer" }),
            },
            required: ["metric", "by", "filter", "from", "to", "compare", "limit"],
            additionalProperties: false,
        },
        run: (ctx: ToolContext, args: Record<string, unknown>) => {
            const to = (args.to as string | null) ?? lastClosedMonth();
            const q: MetricQuery = {
                metric: String(args.metric ?? ""),
                by: (args.by as DimId | null) ?? null,
                filter: (args.filter as MetricQuery["filter"]) ?? null,
                from: (args.from as string | null) ?? to,
                to,
                compare: (args.compare as MetricQuery["compare"]) ?? null,
                limit: (args.limit as number | null) ?? 20,
            };
            try {
                return runMetric(ctx.db, visible(defs, ctx.perms, ctx.scope != null), { orgs: ctx.orgs, goods: ctx.goods, perms: ctx.perms, customersOf: ctx.scope ?? null }, q);
            } catch (e) {
                if (e instanceof MetricError) return { error: "cannot_compute", reason: e.code, message: e.message, ...e.params };
                throw e;
            }
        },
    };
}

const INSIGHTS = ["period_change", "contributors", "concentration", "anomalies", "trend_change"] as const;

function insightTool(defs: readonly MetricDef[]): AgentTool {
    return {
        kind: "tool",
        name: "metric_insight",
        description:
            "Ready facts about a catalogue metric, computed by code (v2 insight functions); explain them, do not recompute. " +
            "kind: period_change = the window against the window before and the same months a year earlier; contributors = " +
            "which keys of `by` grew and fell most and how much of the change each made (sums to the total change); " +
            "concentration = how many keys of `by` give 80% of the total; anomalies = months (and, with `by`, keys in the " +
            "month `to`) far outside their usual range; trend_change = did the direction of the last 3 months differ from " +
            "the 3 before. contributors and concentration need `by` and an additive metric. from/to null = the last closed " +
            "month (anomalies and trend_change look back from `to`). An error `cannot_compute`: say so, do not estimate.",
        parameters: {
            type: "object",
            properties: {
                kind: { type: "string", enum: INSIGHTS },
                metric: { type: "string" },
                by: nullable({ type: "string", enum: DIMS }),
                filter: nullable({ type: "object", properties: Object.fromEntries(DIMS.map((d) => [d, nullable({ type: "string" })])), required: DIMS, additionalProperties: false }),
                from: MONTH,
                to: MONTH,
                compare: nullable({ type: "string", enum: ["prev", "yoy"] }),
                top: nullable({ type: "integer" }),
            },
            required: ["kind", "metric", "by", "filter", "from", "to", "compare", "top"],
            additionalProperties: false,
        },
        run: (ctx: ToolContext, args: Record<string, unknown>) => {
            const run = { db: ctx.db, defs: visible(defs, ctx.perms, ctx.scope != null), scope: { orgs: ctx.orgs, goods: ctx.goods, perms: ctx.perms, customersOf: ctx.scope ?? null } };
            const to = (args.to as string | null) ?? lastClosedMonth();
            const q = { metric: String(args.metric ?? ""), filter: (args.filter as MetricQuery["filter"]) ?? null, from: (args.from as string | null) ?? to, to };
            const by = (args.by as DimId | null) ?? null;
            const top = (args.top as number | null) ?? 5;
            try {
                switch (args.kind) {
                    case "period_change": return periodChange(run, q);
                    case "contributors": return contributors(run, { ...q, by: need(by), compare: (args.compare as "prev" | "yoy" | null) ?? "prev", top });
                    case "concentration": return concentration(run, { ...q, by: need(by) });
                    case "anomalies": return anomalies(run, { ...q, by, top });
                    case "trend_change": return trendChange(run, q);
                    default: return { error: "cannot_compute", reason: "unknown_insight", known: INSIGHTS };
                }
            } catch (e) {
                if (e instanceof MetricError) return { error: "cannot_compute", reason: e.code, message: e.message, ...e.params };
                throw e;
            }
        },
    };
}

function need(by: DimId | null): DimId {
    if (!by) throw new MetricError("this insight needs `by` (the dimension to split by)", "dim_not_allowed");
    return by;
}

export function metricTools(defs: readonly MetricDef[]): AgentTool[] {
    return defs.length ? [catalogueTool(defs), queryTool(defs), insightTool(defs)] : [];
}
