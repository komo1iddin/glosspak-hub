import "server-only";

import type { IsoDate } from "@/server/core/dates";
import type { Db } from "@/server/core/db";
import { pySum } from "@/server/core/round";
import { one, orgFilter, rows, type Orgs } from "@/server/core/sql";

import { ageRanges, netDebt } from "./engine";
import { AGE_PARTS, overdueFrom, type FinanceRules } from "./rules";

export type DebtTable = "finance_receivables" | "finance_payables";

export type DebtRow = {
    key: string;
    nomi: string | null;
    guruh: string;
    qarz: number;
    avans: number;
    yosh0: number;
    yosh1: number;
    yosh2: number;
    yosh3: number;
    muddatiOtgan: number;
};

const PARTNER: Record<DebtTable, string> = { finance_receivables: "customer_key", finance_payables: "supplier_key" };

type DebtDbRow = { partner: string; debt: number; advance: number; age_0: number; age_1: number; age_2: number; age_3: number };

export function debts(db: Db, table: DebtTable, orgs: Orgs, rules: FinanceRules, at?: IsoDate): [IsoDate | null, DebtRow[]] {
    const day = at ?? one<string>(db, `SELECT MAX(as_of) FROM ${table}`);
    if (!day) return [null, []];
    const [cond, params] = orgFilter(orgs);
    const acc = new Map<string, number[]>();
    const sql = `SELECT ${PARTNER[table]} AS partner, debt, advance, age_0, age_1, age_2, age_3 FROM ${table} WHERE as_of = :day${cond}`;
    for (const r of rows<DebtDbRow>(db, sql, { day, ...params })) {
        const [debt, advance, parts] = netDebt(r.debt, r.advance, [r.age_0, r.age_1, r.age_2, r.age_3]);
        let a = acc.get(r.partner);
        if (!a) acc.set(r.partner, (a = new Array<number>(2 + AGE_PARTS).fill(0)));
        a[0] += debt;
        a[1] += advance;
        parts.forEach((p, i) => (a[2 + i] += p));
    }
    const names = new Map<string, { name: string; group_name: string }>();
    if (acc.size) {
        for (const c of rows<{ key: string; name: string; group_name: string }>(db, "SELECT key, name, group_name FROM customers WHERE key IN :keys", { keys: [...acc.keys()] })) {
            names.set(c.key, c);
        }
    }
    const from = overdueFrom(rules);
    const out: DebtRow[] = [];
    for (const [key, [debt, advance, ...parts]] of acc) {
        const c = names.get(key);
        out.push({
            key,
            nomi: c ? c.name : null,
            guruh: c ? c.group_name || "" : "",
            qarz: debt,
            avans: advance,
            yosh0: parts[0],
            yosh1: parts[1],
            yosh2: parts[2],
            yosh3: parts[3],
            muddatiOtgan: pySum(parts.slice(from)),
        });
    }
    out.sort((x, y) => y.qarz - x.qarz || y.avans - x.avans);
    return [day, out];
}

export function ageOf(r: DebtRow, i: number): number {
    return [r.yosh0, r.yosh1, r.yosh2, r.yosh3][i];
}

export type DebtTotals = { debt: number; count: number; overdue: number; overdueCount: number; overdueShare: number | null; advance: number; advanceCount: number };

export function totals(list: DebtRow[]): DebtTotals {
    const debt = pySum(list.map((r) => r.qarz));
    const overdue = pySum(list.map((r) => r.muddatiOtgan));
    return {
        debt,
        count: list.filter((r) => r.qarz > 0).length,
        overdue,
        overdueCount: list.filter((r) => r.muddatiOtgan > 0).length,
        overdueShare: debt ? overdue / debt : null,
        advance: pySum(list.map((r) => r.avans)),
        advanceCount: list.filter((r) => r.avans > 0).length,
    };
}

export type CashRow = {
    key: string;
    org: string;
    hisob: string;
    tur: "naqd" | "bank";
    valyuta: string;
    summa: number;
    summaVal: number;
};

export function cashRows(db: Db, orgs: Orgs): [IsoDate | null, CashRow[]] {
    const day = one<string>(db, "SELECT MAX(as_of) FROM finance_cash");
    if (!day) return [null, []];
    const orgNames = new Map(rows<{ key: string; name: string }>(db, "SELECT key, name FROM organizations").map((o) => [o.key, o.name]));
    const [cond, params] = orgFilter(orgs);
    type R = { org_key: string; account_key: string; currency: string; account: string; kind: string; amount: number; amount_cur: number };
    const list = rows<R>(db, `SELECT org_key, account_key, currency, account, kind, amount, amount_cur FROM finance_cash WHERE as_of = :day${cond} ORDER BY amount DESC`, { day, ...params });
    return [
        day,
        list.map((c) => ({
            key: `${c.org_key}|${c.account_key}|${c.currency}`,
            org: orgNames.get(c.org_key) ?? "",
            hisob: c.account,
            tur: c.kind === "naqd" ? "naqd" : "bank",
            valyuta: c.currency,
            summa: c.amount,
            summaVal: c.amount_cur,
        })),
    ];
}

export type AgeBucket = { index: number; from: number; to: number | null; overdue: boolean; amount: number };

export type Overview = {
    asOf: IsoDate | null;
    rules: { overdueDays: number; topN: number };
    kpi: {
        cash: number;
        cashNaqd: number;
        cashBank: number;
        debt: number;
        debtors: number;
        overdue: number;
        overdueCount: number;
        overdueShare: number | null;
        advance: number;
        advanceCount: number;
        payable: number;
        suppliers: number;
        payableOverdue: number;
        prepaid: number;
        prepaidCount: number;
        net: number;
    };
    ages: AgeBucket[];
    cash: CashRow[];
    rows: DebtRow[];
    suppliers: DebtRow[];
};

export function overview(db: Db, orgs: Orgs, rules: FinanceRules): Overview {
    const [cashDay, cash] = cashRows(db, orgs);
    const [debtDay, list] = debts(db, "finance_receivables", orgs, rules);
    const [payDay, suppliers] = debts(db, "finance_payables", orgs, rules);
    const days = [cashDay, debtDay, payDay].filter((d): d is string => Boolean(d));
    const naqd = pySum(cash.filter((c) => c.tur === "naqd").map((c) => c.summa));
    const totalCash = pySum(cash.map((c) => c.summa));
    const mine = totals(list);
    const theirs = totals(suppliers);
    const from = overdueFrom(rules);
    const ranges = ageRanges(rules.ageDays);
    return {
        asOf: days.length ? days.reduce((a, b) => (a >= b ? a : b)) : null,
        rules: { overdueDays: rules.overdueDays, topN: rules.topN },
        kpi: {
            cash: totalCash,
            cashNaqd: naqd,
            cashBank: totalCash - naqd,
            debt: mine.debt,
            debtors: mine.count,
            overdue: mine.overdue,
            overdueCount: mine.overdueCount,
            overdueShare: mine.overdueShare,
            advance: mine.advance,
            advanceCount: mine.advanceCount,
            payable: theirs.debt,
            suppliers: theirs.count,
            payableOverdue: theirs.overdue,
            prepaid: theirs.advance,
            prepaidCount: theirs.advanceCount,
            net: totalCash + mine.debt + theirs.advance - theirs.debt - mine.advance,
        },
        ages: ranges.map((r, i) => ({ index: i, ...r, overdue: i >= from, amount: pySum(list.map((x) => ageOf(x, i))) })),
        cash,
        rows: list,
        suppliers,
    };
}
