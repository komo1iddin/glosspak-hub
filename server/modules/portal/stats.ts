import "server-only";

import type { Db } from "@/server/core/db";
import { defaultOrgNames } from "@/server/core/settings";
import { orgFilter, rows, type Orgs } from "@/server/core/sql";
import { orgKeys } from "@/server/core/system";

import { resolvePeriod } from "./sales";
import { SALES_SOURCE } from "./salesSource";

export const STATS_MONTHS = 6;
export const TOP_N = 10;

export type StatsMonth = { month: string; amount: number; qty: number; customers: number };
export type StatsTop = { key: string; name: string | null; amount: number; share: number | null };
export type Totals = { amount: number; qty: number; customers: number; products: number };

export type PortalStats = {
    dan: string;
    gacha: string;
    prevDan: string;
    prevGacha: string;
    totals: Totals;
    prev: Totals;
    months: StatsMonth[];
    topCustomers: StatsTop[];
    topProducts: StatsTop[];
};

export function shiftMonth(ym: string, k: number): string {
    const n = Number(ym.slice(0, 4)) * 12 + (Number(ym.slice(5, 7)) - 1) + k;
    return `${Math.floor(n / 12)}-${String((n % 12) + 1).padStart(2, "0")}`;
}

export const monthsBetween = (dan: string, gacha: string): number => (Number(gacha.slice(0, 4)) - Number(dan.slice(0, 4))) * 12 + (Number(gacha.slice(5, 7)) - Number(dan.slice(5, 7))) + 1;

const EMPTY: Totals = { amount: 0, qty: 0, customers: 0, products: 0 };

export function portalStats(db: Db, scope: readonly string[], p: { dan?: string | null; gacha?: string | null } = {}, orgs: Orgs = orgKeys(db, defaultOrgNames())): PortalStats {
    const [dan, gacha] = resolvePeriod(p.dan, p.gacha, STATS_MONTHS);
    const n = monthsBetween(dan, gacha);
    const prevDan = shiftMonth(dan, -n);
    const prevGacha = shiftMonth(gacha, -n);
    const list = Array.from({ length: n }, (_, i) => shiftMonth(dan, i));
    const empty = (): PortalStats => ({ dan, gacha, prevDan, prevGacha, totals: EMPTY, prev: EMPTY, months: list.map((month) => ({ month, amount: 0, qty: 0, customers: 0 })), topCustomers: [], topProducts: [] });
    if (!scope.length) return empty();

    const [oc, op] = orgFilter(orgs, "f.org_key");
    const base = `FROM ${SALES_SOURCE} f JOIN products p ON p.key = f.product_key WHERE p.category IN :cats AND substr(f.month, 1, 7) >= :a AND substr(f.month, 1, 7) <= :b${oc}`;
    const args = (a: string, b: string) => ({ cats: [...scope], a, b, ...op });
    const totalsOf = (a: string, b: string): Totals => {
        const r = rows<{ amount: number | null; qty: number | null; customers: number; products: number }>(
            db,
            `SELECT SUM(f.amount) AS amount, SUM(f.qty) AS qty, COUNT(DISTINCT f.customer_key) AS customers, COUNT(DISTINCT f.product_key) AS products ${base}`,
            args(a, b),
        )[0];
        return { amount: r?.amount ?? 0, qty: r?.qty ?? 0, customers: r?.customers ?? 0, products: r?.products ?? 0 };
    };

    const byMonth = new Map(
        rows<{ month: string; amount: number; qty: number; customers: number }>(
            db,
            `SELECT substr(f.month, 1, 7) AS month, SUM(f.amount) AS amount, SUM(f.qty) AS qty, COUNT(DISTINCT f.customer_key) AS customers ${base} GROUP BY substr(f.month, 1, 7)`,
            args(dan, gacha),
        ).map((r) => [r.month, r]),
    );
    const totals = totalsOf(dan, gacha);
    const top = (sql: string): StatsTop[] =>
        rows<{ key: string; name: string | null; amount: number }>(db, `${sql} ORDER BY amount DESC LIMIT ${TOP_N}`, args(dan, gacha)).map((r) => ({
            key: r.key,
            name: r.name,
            amount: r.amount,
            share: totals.amount > 0 ? r.amount / totals.amount : null,
        }));

    return {
        dan,
        gacha,
        prevDan,
        prevGacha,
        totals,
        prev: totalsOf(prevDan, prevGacha),
        months: list.map((month) => byMonth.get(month) ?? { month, amount: 0, qty: 0, customers: 0 }),
        topCustomers: top(`SELECT f.customer_key AS key, c.name AS name, SUM(f.amount) AS amount FROM ${SALES_SOURCE} f JOIN products p ON p.key = f.product_key LEFT JOIN customers c ON c.key = f.customer_key WHERE p.category IN :cats AND substr(f.month, 1, 7) >= :a AND substr(f.month, 1, 7) <= :b${oc} GROUP BY f.customer_key HAVING SUM(f.amount) > 0`),
        topProducts: top(`SELECT p.key AS key, p.name AS name, SUM(f.amount) AS amount ${base} GROUP BY p.key HAVING SUM(f.amount) > 0`),
    };
}

export const deltaOf = (cur: number, prev: number): number | null => (prev > 0 ? cur / prev - 1 : null);
