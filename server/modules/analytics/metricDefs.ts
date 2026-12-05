import "server-only";

import { MARGIN_GRANT } from "@/server/core/auth/margin";
import { orgsOf } from "@/server/core/metrics/scope";
import type { DimId, MetricContext, MetricDef, MetricPart } from "@/server/core/metrics/types";
import { rows } from "@/server/core/sql";

import { DIMS, where, type Dim, type Slice } from "./cube";
import { firstDay } from "./periods";

const SALES_DIMS: readonly DimId[] = ["org", "kategoriya", "mahsulot", "mijoz", "guruh", "xodim", "masul", "bolim"];

const CUBE: Partial<Record<DimId, { dim: Dim | "org"; slice?: keyof Slice }>> = {
    org: { dim: "org" },
    kategoriya: { dim: "kategoriya", slice: "kategoriya" },
    mahsulot: { dim: "mahsulot", slice: "kod" },
    mijoz: { dim: "mijoz", slice: "mijoz" },
    guruh: { dim: "guruh", slice: "guruh" },
    xodim: { dim: "xodim", slice: "xodim" },
    masul: { dim: "masul", slice: "masul" },
    bolim: { dim: "bolim", slice: "bolim" },
};

function slice(ctx: MetricContext): Slice {
    const sl: Slice = { orgs: orgsOf(ctx), goods: ctx.scope.goods };
    for (const [d, v] of Object.entries(ctx.filter) as [DimId, string][]) {
        const f = CUBE[d]?.slice;
        if (f) (sl as Record<string, unknown>)[f] = v;
    }
    return sl;
}

function salesAgg(agg: string, ctx: MetricContext): MetricPart {
    const [cond, p] = where(slice(ctx));
    const params = { dan: firstDay(ctx.from), gacha: firstDay(ctx.to), ...p };
    const base = `FROM v_sales WHERE oy >= :dan AND oy <= :gacha${cond}`;
    const total = rows<{ v: number | null }>(ctx.db, `SELECT ${agg} AS v ${base}`, params)[0]?.v ?? null;
    if (!ctx.by) return { total };
    const d = CUBE[ctx.by]!.dim;
    const [key, name] = d === "org" ? ["org_key", "organizatsiya"] : DIMS[d];
    const list = rows<{ key: string; name: string | null; value: number | null }>(ctx.db, `SELECT ${key} AS key, MAX(${name}) AS name, ${agg} AS value ${base} GROUP BY ${key}`, params);
    return { total, rows: list };
}

function marginPart(ctx: MetricContext): MetricPart {
    const s = salesAgg("SUM(summa)", ctx);
    const f = salesAgg("SUM(foyda)", ctx);
    const r = (a: number | null | undefined, b: number | null | undefined) => (a != null && b ? a / b : null);
    if (!ctx.by) return { total: r(f.total, s.total) };
    const profit = new Map((f.rows ?? []).map((x) => [x.key, x.value]));
    return { total: r(f.total, s.total), rows: (s.rows ?? []).map((x) => ({ key: x.key, name: x.name, value: r(profit.get(x.key), x.value) })) };
}

export function metricDefs(): MetricDef[] {
    return [
        {
            id: "sales",
            unit: "sum",
            definition: "Net sales in so'm (returns subtracted) from 1C's sales register, by closed month. Includes one-off goods.",
            dims: SALES_DIMS,
            additive: true,
            compute: (ctx) => salesAgg("COALESCE(SUM(summa), 0)", ctx),
        },
        {
            id: "profit",
            unit: "sum",
            definition: "Gross profit in so'm: net sales minus their cost (1C sales register, cost at the time of sale).",
            dims: SALES_DIMS,
            additive: true,
            permission: MARGIN_GRANT,
            compute: (ctx) => salesAgg("COALESCE(SUM(foyda), 0)", ctx),
        },
        {
            id: "margin",
            unit: "ratio",
            definition: "Gross margin: profit / sales for the same window and slice (0.25 = 25%). Never an average of margins.",
            dims: SALES_DIMS,
            additive: false,
            permission: MARGIN_GRANT,
            compute: marginPart,
        },
        {
            id: "sales_qty",
            unit: "qty",
            definition: "Quantity sold, net of returns, in each product's own unit (1C sales register). Adding different products' units is meaningless: break down by product.",
            dims: SALES_DIMS,
            additive: true,
            compute: (ctx) => salesAgg("COALESCE(SUM(rasxod), 0)", ctx),
        },
        {
            id: "buyers",
            unit: "count",
            definition: "Customers who bought in the window: distinct customers with net sales in the 1C sales register (any amount).",
            dims: SALES_DIMS,
            additive: false,
            compute: (ctx) => salesAgg("COUNT(DISTINCT mijoz_key)", ctx),
        },
        {
            id: "products_sold",
            unit: "count",
            definition: "Distinct products sold in the window (1C sales register).",
            dims: SALES_DIMS,
            additive: false,
            compute: (ctx) => salesAgg("COUNT(DISTINCT kod)", ctx),
        },
    ];
}
