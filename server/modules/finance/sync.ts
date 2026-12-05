import "server-only";

import type { CashFlowRecord, DebtRecord, PnlRecord, QtyRecord, Source } from "@/server/connectors/protocol";
import { lastMonths, monthStart, type IsoDate, type MonthRange } from "@/server/core/dates";
import { transaction, type Db } from "@/server/core/db";
import { exec, one, rows } from "@/server/core/sql";

import { ageParts } from "./engine";
import type { FinanceRules } from "./rules";

export type FinanceResult = {
    cash_rows: number;
    receivable_rows: number;
    payable_rows: number;
    pnl_rows: number;
    pnl_months: number;
    cashflow_rows: number;
    purchase_rows: number;
};

type CashRow = { orgKey: string; accountKey: string; currency: string; account: string; kind: string; amount: number; amountCur: number };

function writeDebts(db: Db, table: "finance_receivables" | "finance_payables", records: DebtRecord[], asOf: IsoDate): number {
    const partner = table === "finance_receivables" ? "customer_key" : "supplier_key";
    exec(db, `DELETE FROM ${table} WHERE as_of = :asOf`, { asOf });
    for (const r of records) {
        const a = ageParts(r.debt, r.receipts);
        exec(
            db,
            `INSERT INTO ${table} (${partner}, as_of, org_key, debt, advance, age_0, age_1, age_2, age_3)
             VALUES (:partner, :asOf, :org, :debt, :advance, :a0, :a1, :a2, :a3)`,
            {
                partner: r.customerKey,
                asOf,
                org: r.orgKey,
                debt: Math.max(r.debt, 0),
                advance: r.advance + Math.max(-r.debt, 0),
                a0: a[0],
                a1: a[1],
                a2: a[2],
                a3: a[3],
            },
        );
    }
    return records.length;
}

export async function runFinanceSync(db: Db, source: Source, asOf: IsoDate, rules: FinanceRules, signal?: AbortSignal): Promise<FinanceResult> {
    const cash = new Map<string, CashRow>();
    for (const r of await source.cash(asOf)) {
        const k = JSON.stringify([r.orgKey, r.accountKey, r.currency]);
        let row = cash.get(k);
        if (!row) {
            row = { orgKey: r.orgKey, accountKey: r.accountKey, currency: r.currency, account: r.account, kind: r.kind, amount: 0, amountCur: 0 };
            cash.set(k, row);
        }
        row.amount += r.amount;
        row.amountCur += r.amountCur;
    }
    const days = [...rules.ageDays];
    const receivables = await source.receivables(asOf, days);
    const payables = await source.payables(asOf, days);
    signal?.throwIfAborted();
    return transaction(db, () => {
        exec(db, "DELETE FROM finance_cash WHERE as_of = :asOf", { asOf });
        for (const c of cash.values()) {
            exec(
                db,
                `INSERT INTO finance_cash (as_of, org_key, account_key, currency, account, kind, amount, amount_cur)
                 VALUES (:asOf, :orgKey, :accountKey, :currency, :account, :kind, :amount, :amountCur)`,
                { asOf, ...c },
            );
        }
        return {
            cash_rows: cash.size,
            receivable_rows: writeDebts(db, "finance_receivables", receivables, asOf),
            payable_rows: writeDebts(db, "finance_payables", payables, asOf),
            pnl_rows: 0,
            pnl_months: 0,
            cashflow_rows: 0,
            purchase_rows: 0,
        };
    });
}

type MonthTable = {
    table: "finance_pnl" | "finance_cashflow" | "finance_purchases";
    columns: string[];
};

export function monthsToRead(db: Db, table: MonthTable["table"], asOf: IsoDate, rules: FinanceRules, full: boolean, since: IsoDate | null): MonthRange[] {
    const months = lastMonths(asOf, rules.pnlMonths, true);
    const have = new Set(rows<{ month: string }>(db, `SELECT DISTINCT month FROM ${table}`).map((r) => r.month));
    const n = rules.pnlRefreshMonths;
    const fresh = new Set(n > 0 ? months.slice(-n).map(([start]) => start) : []);
    if (since) {
        const from = monthStart(since);
        for (const [start] of months) if (start >= from) fresh.add(start);
    }
    return months.filter(([start]) => full || !have.has(start) || fresh.has(start));
}

export type MonthsWriter = () => [rows: number, read: number];

async function readMonths<R>(
    db: Db,
    spec: MonthTable,
    asOf: IsoDate,
    rules: FinanceRules,
    o: MonthsOptions,
    fetch: (start: IsoDate, end: IsoDate) => Promise<R[]>,
    build: (r: R) => unknown[],
    marker: unknown[],
): Promise<MonthsWriter> {
    const read: [IsoDate, R[]][] = [];
    for (const [start, end] of monthsToRead(db, spec.table, asOf, rules, o.full ?? false, o.since ?? null)) read.push([start, await fetch(start, end)]);
    const names = spec.columns.map((_, i) => `:c${i}`).join(", ");
    const insert = `INSERT INTO ${spec.table} (month, ${spec.columns.join(", ")}) VALUES (:month, ${names})`;
    const put = (month: IsoDate, values: unknown[]) => exec(db, insert, { month, ...Object.fromEntries(values.map((v, i) => [`c${i}`, v])) });
    return () => {
        let total = 0;
        for (const [month, records] of read) {
            exec(db, `DELETE FROM ${spec.table} WHERE month = :month`, { month });
            for (const r of records) put(month, build(r));
            if (!records.length) put(month, marker);
            total += records.length;
        }
        return [total, read.length];
    };
}

export type MonthsOptions = { full?: boolean; since?: IsoDate | null; signal?: AbortSignal };

export function readPnl(db: Db, source: Source, asOf: IsoDate, rules: FinanceRules, o: MonthsOptions = {}): Promise<MonthsWriter> {
    return readMonths<PnlRecord>(
        db,
        { table: "finance_pnl", columns: ["org_key", "account_key", "account", "kind", "amount"] },
        asOf, rules, o,
        (s, e) => source.incomeExpenses(s, e),
        (r) => [r.orgKey, r.accountKey, r.account, r.kind, r.amount],
        ["", "", "", "empty", 0],
    );
}

export function readCashflow(db: Db, source: Source, asOf: IsoDate, rules: FinanceRules, o: MonthsOptions = {}): Promise<MonthsWriter> {
    return readMonths<CashFlowRecord>(
        db,
        { table: "finance_cashflow", columns: ["org_key", "item_key", "item", "inflow", "outflow"] },
        asOf, rules, o,
        (s, e) => source.cashFlow(s, e),
        (r) => [r.orgKey, r.itemKey, r.item, r.inflow, r.outflow],
        ["", "", "", 0, 0],
    );
}

export function readPurchases(db: Db, source: Source, asOf: IsoDate, rules: FinanceRules, o: MonthsOptions = {}): Promise<MonthsWriter> {
    return readMonths<QtyRecord>(
        db,
        { table: "finance_purchases", columns: ["org_key", "product_key", "qty", "amount"] },
        asOf, rules, o,
        (s, e) => source.purchases(s, e),
        (r) => [r.orgKey, r.productKey, r.qty, r.amount],
        ["", "", 0, 0],
    );
}

async function runOne(db: Db, writer: Promise<MonthsWriter>, signal?: AbortSignal): Promise<[number, number]> {
    const write = await writer;
    signal?.throwIfAborted();
    return transaction(db, write);
}

export function runPnlSync(db: Db, source: Source, asOf: IsoDate, rules: FinanceRules, o: MonthsOptions = {}): Promise<[number, number]> {
    return runOne(db, readPnl(db, source, asOf, rules, o), o.signal);
}

export function runCashflowSync(db: Db, source: Source, asOf: IsoDate, rules: FinanceRules, o: MonthsOptions = {}): Promise<[number, number]> {
    return runOne(db, readCashflow(db, source, asOf, rules, o), o.signal);
}

export function runPurchasesSync(db: Db, source: Source, asOf: IsoDate, rules: FinanceRules, o: MonthsOptions = {}): Promise<[number, number]> {
    return runOne(db, readPurchases(db, source, asOf, rules, o), o.signal);
}

export function lastOkDay(db: Db, source: string): IsoDate | null {
    const last = one<string>(db, "SELECT MAX(started_at) FROM sync_log WHERE source = :source AND status = 'ok'", { source });
    return last ? last.slice(0, 10) : null;
}
