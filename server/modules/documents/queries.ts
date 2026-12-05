import "server-only";

import type { DocumentKind } from "@/server/connectors/protocol";
import type { IsoDate } from "@/server/core/dates";
import type { Db } from "@/server/core/db";
import { rows } from "@/server/core/sql";

export type DocumentRow = { key: string; kind: DocumentKind; number: string; date: string; partnerKey: string; partner: string; employee: string; amount: number; amountCur: number; currencyKey: string };
export type DocumentFilter = { kinds?: readonly DocumentKind[]; partnerKey?: string; employeeKey?: string; productKey?: string; from?: IsoDate; to?: IsoDate; limit?: number };

export const MAX_ROWS = 500;

export function listDocuments(db: Db, f: DocumentFilter = {}): DocumentRow[] {
    const where = ["d.posted = 1", "d.deleted = 0"];
    const p: Record<string, unknown> = { limit: Math.min(f.limit ?? 200, MAX_ROWS) };
    if (f.kinds?.length) {
        where.push(`d.kind IN (${f.kinds.map((_, i) => `:k${i}`).join(", ")})`);
        f.kinds.forEach((k, i) => (p[`k${i}`] = k));
    }
    if (f.partnerKey) (where.push("d.partner_key = :partner"), (p.partner = f.partnerKey));
    if (f.employeeKey) (where.push("d.employee_key = :employee"), (p.employee = f.employeeKey));
    if (f.productKey) (where.push("EXISTS (SELECT 1 FROM documents_lines l WHERE l.doc_key = d.key AND l.product_key = :product)"), (p.product = f.productKey));
    if (f.from) (where.push("d.date >= :from"), (p.from = f.from));
    if (f.to) (where.push("d.date < date(:to, '+1 day')"), (p.to = f.to));
    return rows<DocumentRow>(
        db,
        `SELECT d.key, d.kind, d.number, d.date, d.partner_key AS partnerKey, COALESCE(c.name, '') AS partner,
                COALESCE(e.name, '') AS employee, d.amount_acc AS amount, d.amount AS amountCur, d.currency_key AS currencyKey
           FROM documents_headers d
           LEFT JOIN customers c ON c.key = d.partner_key
           LEFT JOIN employees e ON e.key = d.employee_key
          WHERE ${where.join(" AND ")}
          ORDER BY d.date DESC, d.number DESC
          LIMIT :limit`,
        p,
    );
}

export type DocumentLineRow = { lineNo: number; productKey: string; code: string; name: string; qty: number; amount: number };

export function documentLines(db: Db, key: string): DocumentLineRow[] {
    return rows<DocumentLineRow>(
        db,
        `SELECT l.line_no AS lineNo, l.product_key AS productKey, COALESCE(p.code, '') AS code, COALESCE(p.name, '') AS name, l.qty, l.amount * d.rate AS amount
           FROM documents_lines l JOIN documents_headers d ON d.key = l.doc_key LEFT JOIN products p ON p.key = l.product_key
          WHERE l.doc_key = :k ORDER BY l.line_no`,
        { k: key },
    );
}

export type WeekdayRow = { weekday: number; amount: number; orders: number };

export function salesByWeekday(db: Db, f: { from: IsoDate; to: IsoDate; orgs: string[] | null; customers?: string[] | null }): WeekdayRow[] {
    const p: Record<string, unknown> = { from: f.from, to: f.to };
    let cond = "";
    if (f.orgs) (cond += " AND d.org_key IN :orgs"), (p.orgs = f.orgs);
    if (f.customers) (cond += " AND d.partner_key IN :customers"), (p.customers = f.customers);
    const got = new Map(
        rows<{ wd: string; amount: number; orders: number }>(
            db,
            `SELECT strftime('%w', substr(d.date, 1, 10)) AS wd, SUM(d.amount_acc) AS amount, COUNT(*) AS orders FROM documents_headers d
             WHERE d.kind = 'sale' AND d.posted = 1 AND d.deleted = 0 AND substr(d.date, 1, 10) BETWEEN :from AND :to${cond}
             GROUP BY wd`,
            p,
        ).map((r) => [Number(r.wd) === 0 ? 7 : Number(r.wd), r]),
    );
    return [1, 2, 3, 4, 5, 6, 7].map((weekday) => ({ weekday, amount: got.get(weekday)?.amount ?? 0, orders: got.get(weekday)?.orders ?? 0 }));
}

export function weeklySales(db: Db, f: { before: IsoDate; weeks: number; orgs: string[] | null }): { week: IsoDate; amount: number }[] {
    const day = new Date(`${f.before}T00:00:00Z`);
    const monday = new Date(day.getTime() - (((day.getUTCDay() + 6) % 7) * 86_400_000));
    const starts = Array.from({ length: f.weeks }, (_v, i) => new Date(monday.getTime() - (f.weeks - i) * 7 * 86_400_000).toISOString().slice(0, 10));
    const p: Record<string, unknown> = { from: starts[0], to: monday.toISOString().slice(0, 10) };
    let cond = "";
    if (f.orgs) (cond += " AND d.org_key IN :orgs"), (p.orgs = f.orgs);
    const got = new Map(
        rows<{ week: string; amount: number }>(
            db,
            `SELECT date(substr(d.date, 1, 10), '-' || ((CAST(strftime('%w', substr(d.date, 1, 10)) AS INTEGER) + 6) % 7) || ' days') AS week, SUM(d.amount_acc) AS amount
             FROM documents_headers d
             WHERE d.kind = 'sale' AND d.posted = 1 AND d.deleted = 0 AND substr(d.date, 1, 10) >= :from AND substr(d.date, 1, 10) < :to${cond}
             GROUP BY week`,
            p,
        ).map((r) => [r.week, r.amount]),
    );
    return starts.map((week) => ({ week, amount: got.get(week) ?? 0 }));
}
