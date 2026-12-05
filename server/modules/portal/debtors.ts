import "server-only";

import { lastMonths, today, type IsoDate } from "@/server/core/dates";
import type { Db } from "@/server/core/db";
import { defaultOrgNames } from "@/server/core/settings";
import { orgFilter, rows, type Orgs } from "@/server/core/sql";
import { orgKeys } from "@/server/core/system";
import { receivableRows } from "@/server/modules/finance";
import { SALES_SOURCE } from "./salesSource";

export const SALES_MONTHS = 12;

export type PortalDebtor = {
    key: string;
    name: string | null;
    debt: number;
    overdue: number;
    sales: number;
    lastSale: string;
};

export type PortalDebtors = { asOf: IsoDate | null; overdueDays: number; from: IsoDate; rows: PortalDebtor[] };

export function portalDebtors(db: Db, scope: readonly string[], orgs: Orgs = orgKeys(db, defaultOrgNames())): PortalDebtors {
    const { asOf, overdueDays, rows: debt } = receivableRows(db, orgs);
    const from = lastMonths(today(), SALES_MONTHS, true)[0][0];
    if (!scope.length) return { asOf, overdueDays, from, rows: [] };
    const [oc, op] = orgFilter(orgs, "f.org_key");
    const sales = new Map(
        rows<{ customer: string; amount: number; last: string }>(
            db,
            `SELECT f.customer_key AS customer, SUM(f.amount) AS amount, MAX(f.month) AS last
             FROM ${SALES_SOURCE} f JOIN products p ON p.key = f.product_key
             WHERE p.category IN :cats AND f.month >= :from${oc}
             GROUP BY f.customer_key`,
            { cats: [...scope], from, ...op },
        ).map((r) => [r.customer, r]),
    );
    const out: PortalDebtor[] = [];
    for (const d of debt) {
        const s = sales.get(d.key);
        if (d.qarz > 0 && s) out.push({ key: d.key, name: d.nomi, debt: d.qarz, overdue: d.muddatiOtgan, sales: s.amount, lastSale: s.last });
    }
    return { asOf, overdueDays, from, rows: out };
}
