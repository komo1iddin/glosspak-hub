import "server-only";

import { ORG_NAME } from "@/server/modules/base";

export function views(): Record<string, string> {
    return {
        v_documents_list: `
            SELECT d.key AS hujjat_key, d.kind AS tur, d.number AS raqam, d.date AS sana, d.month AS oy,
                   d.partner_key AS kontragent_key, COALESCE(c.name, '') AS kontragent,
                   d.org_key, ${ORG_NAME} AS organizatsiya,
                   d.employee_key AS xodim_key, COALESCE(e.name, '') AS xodim,
                   d.amount_acc AS summa, d.amount AS summa_valyutada, d.currency_key AS valyuta_key, d.rate AS kurs
            FROM documents_headers d
            LEFT JOIN customers c ON c.key = d.partner_key
            LEFT JOIN organizations o ON o.key = d.org_key
            LEFT JOIN employees e ON e.key = d.employee_key
            WHERE d.posted = 1 AND d.deleted = 0 AND d.kind <> 'customer_payment'
        `,
        v_documents_payments: `
            SELECT d.key AS hujjat_key, d.number AS raqam, d.date AS sana, d.month AS oy,
                   d.partner_key AS mijoz_key, COALESCE(c.name, '') AS mijoz,
                   d.org_key, ${ORG_NAME} AS organizatsiya,
                   d.amount_acc AS summa, d.amount AS summa_valyutada, d.currency_key AS valyuta_key, d.rate AS kurs, d.entity AS hujjat_turi
            FROM documents_headers d
            LEFT JOIN customers c ON c.key = d.partner_key
            LEFT JOIN organizations o ON o.key = d.org_key
            WHERE d.posted = 1 AND d.deleted = 0 AND d.kind = 'customer_payment'
        `,
        v_documents_lines: `
            SELECT d.key AS hujjat_key, d.kind AS tur, d.number AS raqam, d.date AS sana, d.month AS oy,
                   d.partner_key AS kontragent_key, COALESCE(c.name, '') AS kontragent,
                   l.line_no AS qator, l.product_key AS mahsulot_key, COALESCE(p.code, '') AS kod, COALESCE(p.name, '') AS nomi,
                   l.qty AS miqdor, l.amount * d.rate AS summa, l.amount AS summa_valyutada
            FROM documents_lines l
            JOIN documents_headers d ON d.key = l.doc_key
            LEFT JOIN customers c ON c.key = d.partner_key
            LEFT JOIN products p ON p.key = l.product_key
            WHERE d.posted = 1 AND d.deleted = 0
        `,
    };
}
