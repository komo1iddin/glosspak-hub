import "server-only";

import type { Db } from "@/server/core/db";
import { NO_GROUP, UNKNOWN, UNSPECIFIED } from "@/server/core/names";
import { one, rows } from "@/server/core/sql";

const lit = (s: string) => `'${s.replaceAll("'", "''")}'`;
export const NO_GROUP_SQL = lit(NO_GROUP);
export const CATEGORY = `COALESCE(NULLIF(p.category, ''), ${NO_GROUP_SQL})`;
const EMPTY_GUID = "00000000-0000-0000-0000-000000000000";

export function refName(key: string, name: string): string {
    return `CASE WHEN ${key} = '${EMPTY_GUID}' THEN ${lit(UNSPECIFIED)} ELSE COALESCE(${name}, ${lit(UNKNOWN)}) END`;
}

export const POS_STOCK = "CASE WHEN s.qty > 0 THEN s.qty ELSE 0 END";
export const ORG_NAME = "COALESCE(o.name, '')";

export const IRAN = "CASE WHEN rp.product_key IS NULL THEN 0 ELSE 1 END";
export const IRAN_JOIN = "LEFT JOIN reorder_products rp ON rp.product_key = p.key";

export function productTotals(orgCond = ""): string {
    return `
    SELECT product_key, SUM(qty) AS q, SUM(amount) AS a, SUM(cost) AS k,
           CASE WHEN SUM(qty) > 0 THEN SUM(cost) / SUM(qty) END AS unit_cost
    FROM monthly_consumption WHERE 1=1${orgCond} GROUP BY product_key
`;
}

export function views(): Record<string, string> {
    return {
        v_consumption_monthly: `
            SELECT p.code AS kod, p.name AS nomi, ${CATEGORY} AS kategoriya, ${IRAN} AS eron,
                   c.month AS oy, c.qty AS rasxod,
                   c.amount AS summa, c.cost AS tannarx, c.amount - c.cost AS foyda,
                   c.org_key, ${ORG_NAME} AS organizatsiya
            FROM monthly_consumption c JOIN products p ON p.key = c.product_key
            ${IRAN_JOIN}
            LEFT JOIN organizations o ON o.key = c.org_key
        `,
        v_stock_latest: `
            SELECT p.code AS kod, p.name AS nomi, ${CATEGORY} AS kategoriya, ${IRAN} AS eron,
                   s.as_of AS sana, s.qty AS ostatka, s.cost AS qiymat, s.org_key, ${ORG_NAME} AS organizatsiya
            FROM stock_snapshots s JOIN products p ON p.key = s.product_key
            ${IRAN_JOIN}
            LEFT JOIN organizations o ON o.key = s.org_key
            WHERE s.as_of = (SELECT MAX(as_of) FROM stock_snapshots)
        `,
    };
}

export function meta(db: Db): Record<string, unknown> {
    return {
        months: rows<{ oy: string }>(db, "SELECT DISTINCT oy FROM v_consumption_monthly ORDER BY oy").map((r) =>
            String(r.oy).slice(0, 10),
        ),
    };
}

export function status(db: Db): Record<string, unknown> {
    return { products: one<number>(db, "SELECT COUNT(*) FROM products") };
}
