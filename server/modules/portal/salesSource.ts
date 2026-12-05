import "server-only";

export const SALES_SOURCE = `(
    SELECT month, product_key, customer_key, org_key, qty, amount FROM sales_facts
    UNION ALL
    SELECT substr(start, 1, 7) || '-01' AS month, product_key, customer_key, org_key, qty, amount FROM analytics_sales_window
    WHERE period = 'joriy' AND substr(start, 1, 7) || '-01' NOT IN (SELECT DISTINCT month FROM sales_facts)
)`;
