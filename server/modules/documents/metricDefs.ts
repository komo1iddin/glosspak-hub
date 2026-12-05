import "server-only";

import { addDays } from "@/server/core/dates";
import { monthLastDay, orgsOf } from "@/server/core/metrics/scope";
import type { DimId, MetricContext, MetricDef, MetricPart } from "@/server/core/metrics/types";
import { one, orgFilter, rows, type Params } from "@/server/core/sql";

const DOC_DIMS: readonly DimId[] = ["org", "mijoz", "guruh", "xodim", "masul"];

const COLS: Partial<Record<DimId, [string, string]>> = {
    org: ["d.org_key", "o.name"],
    mijoz: ["d.partner_key", "c.name"],
    guruh: ["COALESCE(c.group_name, '')", "COALESCE(c.group_name, '')"],
    xodim: ["d.employee_key", "e.name"],
    masul: ["COALESCE(c.manager_key, '')", "m.name"],
};

const FROM = `FROM documents_headers d
    LEFT JOIN customers c ON c.key = d.partner_key
    LEFT JOIN employees e ON e.key = d.employee_key
    LEFT JOIN employees m ON m.key = c.manager_key
    LEFT JOIN organizations o ON o.key = d.org_key`;

function saleDocs(ctx: MetricContext, start: string, end: string): [string, Params] {
    let cond = " WHERE d.kind = 'sale' AND d.posted = 1 AND d.deleted = 0 AND substr(d.date, 1, 10) BETWEEN :start AND :end";
    const params: Params = { start, end };
    for (const [dim, v] of Object.entries(ctx.filter) as [DimId, string][]) {
        if (dim === "org") continue;
        cond += ` AND ${COLS[dim]![0]} = :f_${dim}`;
        params[`f_${dim}`] = v;
    }
    const [oc, op] = orgFilter(orgsOf(ctx), "d.org_key");
    return [`${FROM}${cond}${oc}`, { ...params, ...op }];
}

function agg(ctx: MetricContext, expr: string, start: string, end: string): MetricPart {
    const [from, params] = saleDocs(ctx, start, end);
    const total = rows<{ v: number | null }>(ctx.db, `SELECT ${expr} AS v ${from}`, params)[0]?.v ?? null;
    if (!ctx.by) return { total };
    const [key, name] = COLS[ctx.by]!;
    return { total, rows: rows(ctx.db, `SELECT ${key} AS key, MAX(${name}) AS name, ${expr} AS value ${from} GROUP BY ${key}`, params) };
}

const windowDays = (ctx: MetricContext): [string, string] => [`${ctx.from}-01`, monthLastDay(ctx.to)];

export const ACTIVE_DAYS = 90;

function activeCustomers(ctx: MetricContext): MetricPart {
    const end = monthLastDay(ctx.to);
    const start = addDays(end, -(ACTIVE_DAYS - 1));
    const first = one<string>(ctx.db, "SELECT MIN(month) FROM documents_headers WHERE kind = 'sale'");
    if (!first || first > start) return { total: null, rows: ctx.by ? [] : undefined };
    return agg(ctx, "COUNT(DISTINCT d.partner_key)", start, end);
}

export function metricDefs(): MetricDef[] {
    return [
        {
            id: "orders",
            unit: "count",
            definition: "Sale documents (1C РасходнаяНакладная, operation ПродажаПокупателю), posted and not marked for deletion, dated in the window. Returns are not subtracted.",
            dims: DOC_DIMS,
            additive: true,
            compute: (ctx) => agg(ctx, "COUNT(*)", ...windowDays(ctx)),
        },
        {
            id: "avg_order",
            unit: "sum",
            definition: "Average sale document in so'm: total of the sale documents / their number, same window and slice. Dollar documents at their own rate, so it is approximate when they are present.",
            dims: DOC_DIMS,
            additive: false,
            compute: (ctx) => agg(ctx, "AVG(d.amount_acc)", ...windowDays(ctx)),
        },
        {
            id: "active_customers",
            unit: "count",
            definition: `Active customers at the end of the window: customers with at least one posted sale document in the last ${ACTIVE_DAYS} days up to the last day of the window. Empty when those days reach before the kept document history.`,
            dims: DOC_DIMS,
            additive: false,
            pointInTime: true,
            compute: activeCustomers,
        },
    ];
}
