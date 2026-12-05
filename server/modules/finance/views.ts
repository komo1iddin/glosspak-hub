import "server-only";

import { CATEGORY, ORG_NAME, refName } from "@/server/modules/base";

export const KIND_LABEL: Record<string, string> = {
    revenue: "Sotuv",
    cost: "Tannarx",
    expense: "Rasxod",
    other_income: "Boshqa daromad",
    other_expense: "Boshqa rasxod",
};

function min(a: string, b: string): string {
    return `CASE WHEN ${a} < ${b} THEN ${a} ELSE ${b} END`;
}

function pos(a: string): string {
    return `CASE WHEN ${a} > 0 THEN ${a} ELSE 0 END`;
}

const PARTNER: Record<string, string> = { customer_key: "mijoz", supplier_key: "yetkazuvchi" };

export function debtsSql(table: string, partner: string): string {
    const s1 = `SELECT t.*, ${min(pos("t.debt"), pos("t.advance"))} AS off FROM ${table} t`;
    const s2 = `SELECT s1.*, ${min("age_3", "off")} AS t3, off - ${min("age_3", "off")} AS r3 FROM (${s1}) s1`;
    const s3 = `SELECT s2.*, ${min("age_2", "r3")} AS t2, r3 - ${min("age_2", "r3")} AS r2 FROM (${s2}) s2`;
    const s4 = `SELECT s3.*, ${min("age_1", "r2")} AS t1, r2 - ${min("age_1", "r2")} AS r1 FROM (${s3}) s3`;
    return `
        SELECT d.as_of AS sana, d.${partner} AS ${PARTNER[partner]}_key,
               ${refName(`d.${partner}`, "c.name")} AS ${PARTNER[partner]},
               d.debt - d.off AS qarz, d.advance - d.off AS avans,
               d.age_0 - ${min("d.age_0", "d.r1")} AS qarz_yosh_1, d.age_1 - d.t1 AS qarz_yosh_2,
               d.age_2 - d.t2 AS qarz_yosh_3, d.age_3 - d.t3 AS qarz_yosh_4,
               d.org_key, ${ORG_NAME} AS organizatsiya
        FROM (${s4}) d
        LEFT JOIN customers c ON c.key = d.${partner}
        LEFT JOIN organizations o ON o.key = d.org_key
    `;
}

function kindLabel(): string {
    const whens = Object.entries(KIND_LABEL)
        .map(([k, v]) => `WHEN '${k}' THEN '${v.replaceAll("'", "''")}'`)
        .join(" ");
    return `CASE p.kind ${whens} END`;
}

export function views(): Record<string, string> {
    return {
        v_finance_cash: `
            SELECT c.as_of AS sana, c.account AS hisob, c.kind AS tur, c.currency AS valyuta,
                   c.amount AS summa, c.amount_cur AS summa_valyutada, c.org_key, ${ORG_NAME} AS organizatsiya
            FROM finance_cash c LEFT JOIN organizations o ON o.key = c.org_key
        `,
        v_finance_receivables: debtsSql("finance_receivables", "customer_key"),
        v_finance_payables: debtsSql("finance_payables", "supplier_key"),
        v_finance_pnl: `
            SELECT p.month AS oy, p.kind AS tur_kod, ${kindLabel()} AS tur, p.account AS modda, p.amount AS summa,
                   p.org_key, ${ORG_NAME} AS organizatsiya
            FROM finance_pnl p LEFT JOIN organizations o ON o.key = p.org_key
            WHERE p.kind <> 'empty'
        `,
        v_finance_cashflow: `
            SELECT f.month AS oy, f.item AS modda, f.inflow AS kirim, f.outflow AS chiqim,
                   f.org_key, ${ORG_NAME} AS organizatsiya
            FROM finance_cashflow f LEFT JOIN organizations o ON o.key = f.org_key
            WHERE f.org_key <> ''
        `,
        v_finance_purchases: `
            SELECT f.month AS oy, COALESCE(p.code, '') AS kod, ${refName("f.product_key", "p.name")} AS nomi,
                   ${CATEGORY} AS kategoriya,
                   f.qty AS miqdor, f.amount AS summa, f.org_key, ${ORG_NAME} AS organizatsiya
            FROM finance_purchases f LEFT JOIN products p ON p.key = f.product_key
            LEFT JOIN organizations o ON o.key = f.org_key
            WHERE f.org_key <> ''
        `,
    };
}
