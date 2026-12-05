import "server-only";

import type { IsoDate } from "@/server/core/dates";
import type { Db } from "@/server/core/db";
import type { Orgs } from "@/server/core/sql";

import { loadRules } from "./jobs";
import { debts, type DebtRow } from "./queries";

export function receivableRows(db: Db, orgs: Orgs): { asOf: IsoDate | null; overdueDays: number; rows: DebtRow[] } {
    const rules = loadRules();
    const [asOf, rows] = debts(db, "finance_receivables", orgs, rules);
    return { asOf, overdueDays: rules.overdueDays, rows };
}
