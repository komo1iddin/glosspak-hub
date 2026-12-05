import "server-only";

import type { Db } from "@/server/core/db";
import { orgFilter, rows, type Orgs } from "@/server/core/sql";

import { financeContext, profitContext, type FinanceFilters } from "./access";
import { KINDS, priceChange, type Kind } from "./engine";
import { exportTable, isExportTable, type ExportOptions } from "./export";
import { ym } from "./pnl";

export type HistoryMonth = { oy: string; summa: number };
export type CashflowHistoryMonth = { oy: string; kirim: number; chiqim: number; sof: number };
export type PurchaseHistoryMonth = { oy: string; miqdor: number; summa: number; narx: number | null };

function monthsOf(db: Db, sql: string, params: Record<string, unknown>): string[] {
    return rows<{ month: string }>(db, sql, params).map((r) => ym(r.month)).filter((m, i, a) => a.indexOf(m) === i).sort();
}

export function pnlItemHistory(db: Db, orgs: Orgs, key: string): { key: string; tur: Kind; nomi: string | null; monthly: HistoryMonth[] } | null {
    const cut = key.indexOf("|");
    const kind = key.slice(0, cut) as Kind;
    if (cut < 0 || !KINDS.includes(kind)) return null;
    const account = key.slice(cut + 1);
    const [cond, params] = orgFilter(orgs);
    const got = rows<{ month: string; account: string; amount: number }>(
        db,
        `SELECT month, account, amount FROM finance_pnl WHERE kind = :kind AND account_key = :account${cond}`,
        { kind, account, ...params },
    );
    if (!got.length) return null;
    const by = new Map<string, number>();
    for (const r of got) by.set(ym(r.month), (by.get(ym(r.month)) ?? 0) + r.amount);
    const months = monthsOf(db, `SELECT DISTINCT month FROM finance_pnl WHERE kind IN :kinds${cond}`, { kinds: [...KINDS], ...params });
    return { key, tur: kind, nomi: got.find((r) => r.account)?.account || null, monthly: months.map((oy) => ({ oy, summa: by.get(oy) ?? 0 })) };
}

export function cashflowItemHistory(db: Db, orgs: Orgs, key: string): { key: string; nomi: string | null; monthly: CashflowHistoryMonth[] } | null {
    const [cond, params] = orgFilter(orgs);
    const got = rows<{ month: string; item: string; inflow: number; outflow: number }>(
        db,
        `SELECT month, item, inflow, outflow FROM finance_cashflow WHERE org_key != '' AND item_key = :item${cond}`,
        { item: key === "-" ? "" : key, ...params },
    );
    if (!got.length) return null;
    const by = new Map<string, [number, number]>();
    for (const r of got) {
        const m = by.get(ym(r.month)) ?? [0, 0];
        by.set(ym(r.month), [m[0] + r.inflow, m[1] + r.outflow]);
    }
    const months = monthsOf(db, `SELECT DISTINCT month FROM finance_cashflow WHERE org_key != ''${cond}`, params);
    return {
        key,
        nomi: got.find((r) => r.item)?.item || null,
        monthly: months.map((oy) => {
            const [i, o] = by.get(oy) ?? [0, 0];
            return { oy, kirim: i, chiqim: o, sof: i - o };
        }),
    };
}

export function purchaseHistory(db: Db, orgs: Orgs, key: string): { key: string; monthly: PurchaseHistoryMonth[] } | null {
    const [cond, params] = orgFilter(orgs);
    const got = rows<{ month: string; qty: number; amount: number }>(
        db,
        `SELECT month, qty, amount FROM finance_purchases WHERE org_key != '' AND product_key = :product${cond}`,
        { product: key, ...params },
    );
    if (!got.length) return null;
    const by = new Map<string, [number, number]>();
    for (const r of got) {
        const m = by.get(ym(r.month)) ?? [0, 0];
        by.set(ym(r.month), [m[0] + r.qty, m[1] + r.amount]);
    }
    const months = monthsOf(db, `SELECT DISTINCT month FROM finance_purchases WHERE org_key != ''${cond}`, params);
    return {
        key,
        monthly: months.map((oy) => {
            const [q, a] = by.get(oy) ?? [0, 0];
            return { oy, miqdor: q, summa: a, narx: priceChange(q, a, 0, 0).narx };
        }),
    };
}

export async function getProfitItemHistory(key: string, f?: FinanceFilters) {
    const c = await profitContext(f);
    return pnlItemHistory(c.db, c.orgs, key);
}

export async function getCashFlowItemHistory(key: string, f?: FinanceFilters) {
    const c = await financeContext(f);
    return cashflowItemHistory(c.db, c.orgs, key);
}

export async function getPurchaseHistory(key: string, f?: FinanceFilters) {
    const c = await financeContext(f);
    return purchaseHistory(c.db, c.orgs, key);
}

export async function exportFinanceView(table: string, f?: FinanceFilters, opts: ExportOptions = {}): Promise<Response | null> {
    const c = await financeContext(f);
    return isExportTable(table) ? exportTable(c, table, c.session.locale, { debtOnly: true, ...opts }) : null;
}
