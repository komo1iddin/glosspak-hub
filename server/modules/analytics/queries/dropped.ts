import "server-only";

import type { Db } from "@/server/core/db";

import { breakdown, period, type BreakdownRow, type Dim } from "../cube";
import { sliceOf, type Drill, type Filters } from "../filters";
import { delta } from "../metrics";
import type { Period } from "../periods";

export function salesBreakdownWithDropped(db: Db, f: Filters, dim: Dim, drill: Drill = {}): { period: Period; rows: BreakdownRow[] } {
    const per = period(db, f.dan, f.gacha, 3, f.compare);
    if (!per.months.length) return { period: per, rows: [] };
    const sl = sliceOf(f, drill);
    const cur = breakdown(db, sl, per, dim);
    const seen = new Set(cur.map((r) => r.key));
    const prevOnly: Period = { ...per, dan: per.prevDan, gacha: per.prevGacha };
    const dropped = breakdown(db, sl, prevOnly, dim)
        .filter((r) => !seen.has(r.key) && (r.sales || 0) !== 0)
        .map<BreakdownRow>((r) => ({ key: r.key, name: r.name, sales: 0, profit: 0, margin: null, share: 0, prevSales: r.sales, delta: delta(0, r.sales) }));
    return { period: per, rows: [...cur, ...dropped] };
}
