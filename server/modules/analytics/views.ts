import "server-only";

import { CATEGORY, IRAN, IRAN_JOIN, NO_GROUP_SQL, ORG_NAME, POS_STOCK, productTotals, refName } from "@/server/modules/base";

import { loadAnalytics } from "./config";

export function oneOffSql(categories: readonly string[]): string {
    if (!categories.length) return "0";
    const names = categories.map((c) => `'${c.replaceAll("'", "''")}'`).join(", ");
    return `CASE WHEN ${CATEGORY} IN (${names}) THEN 1 ELSE 0 END`;
}

export function productStatsSql(orgCond = ""): string {
    return `
            SELECT p.code AS kod, p.name AS nomi, ${CATEGORY} AS kategoriya, ${IRAN} AS eron,
                   COALESCE(t.q, 0) AS rasxod, COALESCE(t.a, 0) AS summa, COALESCE(t.k, 0) AS tannarx,
                   COALESCE(t.a, 0) - COALESCE(t.k, 0) AS foyda,
                   COALESCE(s.qty, 0) AS ostatka, t.unit_cost AS birlik_tannarx,
                   s.cost AS ostatka_qiymati,
                   CASE WHEN t.q > 0 THEN ${POS_STOCK} * n.n / t.q END AS zaxira_oy
            FROM products p
            ${IRAN_JOIN}
            LEFT JOIN (${productTotals(orgCond)}) t ON t.product_key = p.key
            LEFT JOIN (SELECT product_key, SUM(qty) AS qty, SUM(cost) AS cost FROM stock_snapshots
                       WHERE as_of = (SELECT MAX(as_of) FROM stock_snapshots)${orgCond}
                       GROUP BY product_key) s ON s.product_key = p.key
            CROSS JOIN (SELECT COUNT(DISTINCT month) AS n FROM monthly_consumption) n
        `;
}

const EMPTY_GUID = "00000000-0000-0000-0000-000000000000";
function managerKey(notSellers: readonly string[]): string {
    const base = `COALESCE(NULLIF(c.manager_key, ''), '${EMPTY_GUID}')`;
    if (!notSellers.length) return base;
    const keys = notSellers.map((k) => `'${k.replaceAll("'", "''")}'`).join(", ");
    return `CASE WHEN c.manager_key IN (${keys}) THEN '${EMPTY_GUID}' ELSE ${base} END`;
}

export function views(): Record<string, string> {
    const rules = loadAnalytics();
    const oneOff = oneOffSql(rules.oneOffCategories);
    const MANAGER_KEY = managerKey(rules.nonSellerEmployees);
    return {
        v_product_stats: productStatsSql(),
        v_sales: `
            SELECT f.month AS oy, p.code AS kod, p.name AS nomi, ${CATEGORY} AS kategoriya, ${IRAN} AS eron,
                   f.customer_key AS mijoz_key, ${refName("f.customer_key", "c.name")} AS mijoz,
                   COALESCE(NULLIF(c.group_name, ''), ${NO_GROUP_SQL}) AS mijoz_guruh,
                   f.employee_key AS xodim_key, ${refName("f.employee_key", "e.name")} AS xodim,
                   ${MANAGER_KEY} AS masul_key, ${refName(MANAGER_KEY, "m.name")} AS masul,
                   f.department_key AS bolim_key, ${refName("f.department_key", "d.name")} AS bolim,
                   f.qty AS rasxod, f.amount AS summa, f.cost AS tannarx, f.amount - f.cost AS foyda,
                   f.org_key, ${ORG_NAME} AS organizatsiya, ${oneOff} AS bir_martalik
            FROM sales_facts f
            JOIN products p ON p.key = f.product_key
            ${IRAN_JOIN}
            LEFT JOIN organizations o ON o.key = f.org_key
            LEFT JOIN customers c ON c.key = f.customer_key
            LEFT JOIN employees e ON e.key = f.employee_key
            LEFT JOIN employees m ON m.key = c.manager_key
            LEFT JOIN departments d ON d.key = f.department_key
        `,
        v_analytics_sales_open: `
            SELECT w.start AS oy, p.code AS kod, p.name AS nomi, ${CATEGORY} AS kategoriya, ${IRAN} AS eron,
                   w.customer_key AS mijoz_key, ${refName("w.customer_key", "c.name")} AS mijoz,
                   COALESCE(NULLIF(c.group_name, ''), ${NO_GROUP_SQL}) AS mijoz_guruh,
                   w.employee_key AS xodim_key, ${refName("w.employee_key", "e.name")} AS xodim,
                   ${MANAGER_KEY} AS masul_key, ${refName(MANAGER_KEY, "m.name")} AS masul,
                   w.department_key AS bolim_key, ${refName("w.department_key", "d.name")} AS bolim,
                   w.qty AS rasxod, w.amount AS summa, w.cost AS tannarx, w.amount - w.cost AS foyda,
                   w.org_key, ${ORG_NAME} AS organizatsiya, ${oneOff} AS bir_martalik
            FROM analytics_sales_window w
            JOIN products p ON p.key = w.product_key
            ${IRAN_JOIN}
            LEFT JOIN organizations o ON o.key = w.org_key
            LEFT JOIN customers c ON c.key = w.customer_key
            LEFT JOIN employees e ON e.key = w.employee_key
            LEFT JOIN employees m ON m.key = c.manager_key
            LEFT JOIN departments d ON d.key = w.department_key
        `,
        v_analytics_daily_sales: `
            SELECT d.day AS kun, p.code AS kod, p.name AS nomi, ${CATEGORY} AS kategoriya, ${IRAN} AS eron,
                   d.amount AS summa, d.cost AS tannarx, d.amount - d.cost AS foyda,
                   d.org_key, ${ORG_NAME} AS organizatsiya, ${oneOff} AS bir_martalik
            FROM analytics_daily_sales d
            JOIN products p ON p.key = d.product_key
            ${IRAN_JOIN}
            LEFT JOIN organizations o ON o.key = d.org_key
        `,
        v_analytics_sales_window: `
            SELECT w.period AS davr, w.start AS dan, w."end" AS gacha,
                   p.code AS kod, p.name AS nomi, ${CATEGORY} AS kategoriya, ${IRAN} AS eron,
                   w.customer_key AS mijoz_key, ${refName("w.customer_key", "c.name")} AS mijoz,
                   COALESCE(NULLIF(c.group_name, ''), ${NO_GROUP_SQL}) AS mijoz_guruh,
                   w.employee_key AS xodim_key, ${refName("w.employee_key", "e.name")} AS xodim,
                   ${MANAGER_KEY} AS masul_key, ${refName(MANAGER_KEY, "m.name")} AS masul,
                   w.department_key AS bolim_key, ${refName("w.department_key", "d.name")} AS bolim,
                   w.qty AS rasxod, w.amount AS summa, w.cost AS tannarx, w.amount - w.cost AS foyda,
                   w.org_key, ${ORG_NAME} AS organizatsiya, ${oneOff} AS bir_martalik
            FROM analytics_sales_window w
            JOIN products p ON p.key = w.product_key
            ${IRAN_JOIN}
            LEFT JOIN organizations o ON o.key = w.org_key
            LEFT JOIN customers c ON c.key = w.customer_key
            LEFT JOIN employees e ON e.key = w.employee_key
            LEFT JOIN employees m ON m.key = c.manager_key
            LEFT JOIN departments d ON d.key = w.department_key
        `,
        v_stock_monthly: `
            SELECT p.code AS kod, s.month AS oy, s.qty AS ostatka, s.org_key, ${ORG_NAME} AS organizatsiya
            FROM stock_monthly s JOIN products p ON p.key = s.product_key
            LEFT JOIN organizations o ON o.key = s.org_key
        `,
    };
}
