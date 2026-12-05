import "server-only";

import type { Db } from "@/server/core/db";
import { orgFilter, rows } from "@/server/core/sql";

import type { Filters } from "../filters";

export type PlanStamp = { by: string; at: string };

export type PlanLog = {
    last: PlanStamp | null;
    cells: Record<string, Record<string, PlanStamp>>;
};

const iso = (v: string) => v.replace(" ", "T");

export function planLog(db: Db, f: Pick<Filters, "orgs">, year: number): PlanLog {
    const [oc, op] = orgFilter(f.orgs);
    const cells: PlanLog["cells"] = {};
    let last: PlanStamp | null = null;
    for (const r of rows<{ org_key: string; month: string; updated_by: string; updated_at: string }>(
        db,
        `SELECT org_key, month, updated_by, COALESCE(datetime(updated_at, 'localtime'), updated_at) AS updated_at FROM analytics_sales_plan
         WHERE employee_key = '' AND month >= :a AND month <= :b${oc} ORDER BY updated_at, month`,
        { a: `${year}-01-01`, b: `${year}-12-01`, ...op },
    )) {
        const stamp = { by: r.updated_by, at: iso(r.updated_at) };
        (cells[r.org_key] ??= {})[r.month.slice(0, 7)] = stamp;
        last = stamp;
    }
    return { last, cells };
}
