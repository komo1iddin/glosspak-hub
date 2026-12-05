import "server-only";

import type { Db } from "@/server/core/db";
import { rows } from "@/server/core/sql";

import { where } from "../cube";
import type { Filters } from "../filters";

export type FilterOption = { key: string; name: string; sales: number };

export type FilterOptions = { categories: FilterOption[]; employees: FilterOption[] };

export function filterOptions(db: Db, f: Filters): FilterOptions {
    const [cond, p] = where({ orgs: f.orgs, goods: f.goods });
    const of = (key: string, name: string) =>
        rows<{ key: string | null; name: string | null; sales: number | null }>(
            db,
            `SELECT ${key} AS key, MAX(${name}) AS name, SUM(summa) AS sales FROM v_sales WHERE 1=1${cond} GROUP BY ${key}`,
            p,
        )
            .filter((r) => r.key)
            .map((r) => ({ key: r.key!, name: r.name || r.key!, sales: r.sales || 0 }))
            .sort((a, b) => b.sales - a.sales || a.name.localeCompare(b.name));
    return { categories: of("kategoriya", "kategoriya"), employees: of("masul_key", "masul") };
}
