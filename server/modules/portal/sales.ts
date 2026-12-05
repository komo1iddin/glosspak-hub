import "server-only";

import { lastMonths, today } from "@/server/core/dates";
import type { Db } from "@/server/core/db";
import { defaultOrgNames } from "@/server/core/settings";
import { orgFilter, rows, type Orgs } from "@/server/core/sql";
import { orgKeys } from "@/server/core/system";
import { SALES_SOURCE } from "./salesSource";

export const DEFAULT_MONTHS = 3;
export const MAX_ROWS = 10_000;

export type PortalSale = {
    month: string;
    customerKey: string;
    customer: string | null;
    code: string;
    product: string;
    category: string;
    qty: number;
    amount: number;
};

export type PortalSales = { dan: string; gacha: string; truncated: boolean; rows: PortalSale[] };

const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

export function resolvePeriod(dan?: string | null, gacha?: string | null, months = DEFAULT_MONTHS): [string, string] {
    if (dan && gacha && MONTH.test(dan) && MONTH.test(gacha)) return dan <= gacha ? [dan, gacha] : [gacha, dan];
    const m = lastMonths(today(), months, true);
    return [m[0][0].slice(0, 7), m[m.length - 1][0].slice(0, 7)];
}

export function portalSales(db: Db, scope: readonly string[], p: { dan?: string | null; gacha?: string | null } = {}, orgs: Orgs = orgKeys(db, defaultOrgNames())): PortalSales {
    const [dan, gacha] = resolvePeriod(p.dan, p.gacha);
    if (!scope.length) return { dan, gacha, truncated: false, rows: [] };
    const [oc, op] = orgFilter(orgs, "f.org_key");
    const raw = rows<{ month: string; customer_key: string; customer: string | null; code: string; product: string; category: string; qty: number; amount: number }>(
        db,
        `SELECT substr(f.month, 1, 7) AS month, f.customer_key, c.name AS customer, p.code, p.name AS product, p.category,
                SUM(f.qty) AS qty, SUM(f.amount) AS amount
         FROM ${SALES_SOURCE} f
         JOIN products p ON p.key = f.product_key
         LEFT JOIN customers c ON c.key = f.customer_key
         WHERE p.category IN :cats AND substr(f.month, 1, 7) >= :dan AND substr(f.month, 1, 7) <= :gacha${oc}
         GROUP BY substr(f.month, 1, 7), f.customer_key, p.key
         HAVING SUM(f.amount) <> 0 OR SUM(f.qty) <> 0
         ORDER BY ABS(SUM(f.amount)) DESC, month DESC
         LIMIT :lim`,
        { cats: [...scope], dan, gacha, lim: MAX_ROWS + 1, ...op },
    );
    const truncated = raw.length > MAX_ROWS;
    return {
        dan,
        gacha,
        truncated,
        rows: raw.slice(0, MAX_ROWS).map((r) => ({ month: r.month, customerKey: r.customer_key, customer: r.customer, code: r.code, product: r.product, category: r.category, qty: r.qty, amount: r.amount })),
    };
}
